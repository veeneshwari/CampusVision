"""Supervised training pipelines for Latecomer Risk, Complaint Triage, and Event Turnout."""

import math
from datetime import datetime, timezone
from typing import Any, Dict, List

from ml_testing.evaluator import (
    evaluate_complaint_model,
    evaluate_event_model,
    evaluate_latecomer_holdout,
)
from ml_training.datasets import (
    BASE_COMPLAINT_SAMPLES,
    BASE_EVENT_SAMPLES,
    build_historical_latecomer_data,
    sigmoid,
    tokenize,
)
from ml_training.model_state import get_model_summaries, ml_model_state


def train_latecomer_model(live_latecomers: List[Dict[str, Any]]) -> None:
    data = build_historical_latecomer_data(live_latecomers)
    ml_model_state.last_latecomer_dataset = data
    raw_x = [
        [
            float(s["priorLateCount"]),
            float(s["avgMinutesLate"]),
            float(s["morningFlag"]),
            float(s["commuteKm"]),
            float(s["attendancePct"]),
            float(s["idHoldCount"]),
        ]
        for s in data
    ]
    y = [int(s["isRepeatRisk"]) for s in data]

    num_features = 6
    split_idx = int(len(data) * 0.8)
    train_x, train_y = raw_x[:split_idx], y[:split_idx]
    val_x, val_y = raw_x[split_idx:], y[split_idx:]

    means = [0.0] * num_features
    stds = [1.0] * num_features
    for j in range(num_features):
        means[j] = sum(row[j] for row in train_x) / len(train_x)
        variance = sum((row[j] - means[j]) ** 2 for row in train_x) / len(train_x)
        stds[j] = math.sqrt(variance) or 1.0

    def norm(row: List[float]) -> List[float]:
        return [(row[j] - means[j]) / stds[j] for j in range(num_features)]

    x_train = [norm(r) for r in train_x]
    w = [0.0] * num_features
    b = 0.0
    lr = 0.12
    l2 = 0.01

    for _ in range(450):
        grad_w = [0.0] * num_features
        grad_b = 0.0
        for i, row in enumerate(x_train):
            z = b + sum(w[j] * row[j] for j in range(num_features))
            err = sigmoid(z) - train_y[i]
            grad_b += err
            for j in range(num_features):
                grad_w[j] += err * row[j]
        b -= (lr * grad_b) / len(x_train)
        for j in range(num_features):
            w[j] -= lr * (grad_w[j] / len(x_train) + l2 * w[j])

    ml_model_state.late_means = means
    ml_model_state.late_stds = stds
    ml_model_state.late_weights = w
    ml_model_state.late_bias = b
    ml_model_state.late_metrics = evaluate_latecomer_holdout(val_x, val_y, len(data))


def train_complaint_models(live_complaints: List[Dict[str, Any]]) -> None:
    samples = list(BASE_COMPLAINT_SAMPLES)
    for c in live_complaints:
        prio = str(c.get("priority") or "Medium")
        est_hrs = 2.5 if prio == "Critical" else 6.0 if prio == "High" else 14.0 if prio == "Medium" else 32.0
        samples.append(
            {
                "text": f"{c.get('title', '')} {c.get('description', '')}",
                "category": str(c.get("category") or "Electrical"),
                "room": str(c.get("location_room") or "Classroom"),
                "priority": prio,
                "resolutionHours": est_hrs,
            }
        )
    ml_model_state.last_complaint_dataset = samples

    vocab = set()
    doc_tokens_by_class: Dict[str, List[List[str]]] = {c: [] for c in ml_model_state.classes}

    for s in samples:
        room_tokens = [f"room_{t}" for t in tokenize(s["room"])]
        cat_tokens = [f"cat_{t}" for t in tokenize(s["category"])]
        tokens = tokenize(s["text"]) + cat_tokens + room_tokens
        vocab.update(tokens)
        if s["priority"] in doc_tokens_by_class:
            doc_tokens_by_class[s["priority"]].append(tokens)

    vocab_size = max(1, len(vocab))
    total_docs = len(samples)

    for cls in ml_model_state.classes:
        docs = doc_tokens_by_class[cls]
        ml_model_state.class_priors[cls] = math.log((len(docs) + 0.5) / (total_docs + 2.0))
        counts: Dict[str, int] = {}
        total_words = 0
        for doc in docs:
            for tok in doc:
                counts[tok] = counts.get(tok, 0) + 1
                total_words += 1
        denom = float(total_words + vocab_size)
        ml_model_state.token_log_probs[cls] = {
            word: math.log((counts.get(word, 0) + 1.0) / denom) for word in vocab
        }
        ml_model_state.class_default_log_prob[cls] = math.log(1.0 / denom)

    priority_map = {"Critical": 4.0, "High": 3.0, "Medium": 2.0, "Low": 1.0}
    rw = [36.0, -8.5, 2.5]
    lr = 0.015
    for _ in range(300):
        g0 = g1 = g2 = 0.0
        for s in samples:
            p_num = priority_map.get(s["priority"], 2.0)
            complex_flag = 1.0 if ("HVAC" in s["category"] or "Civil" in s["category"]) else 0.0
            pred = rw[0] + rw[1] * p_num + rw[2] * complex_flag
            err = pred - float(s["resolutionHours"])
            g0 += err
            g1 += err * p_num
            g2 += err * complex_flag
        rw[0] -= (lr * g0) / len(samples)
        rw[1] -= (lr * g1) / len(samples)
        rw[2] -= (lr * g2) / len(samples)

    ml_model_state.resolution_weights = rw
    ml_model_state.complaint_metrics = evaluate_complaint_model(samples)


def train_event_model(live_events: List[Dict[str, Any]]) -> None:
    samples = list(BASE_EVENT_SAMPLES)
    for ev in live_events:
        reg_count = int(ev.get("registered_count") or 0)
        if reg_count > 10:
            is_weekend = 0
            try:
                dt = datetime.strptime(str(ev.get("event_date", ""))[:10], "%Y-%m-%d")
                is_weekend = 1 if dt.weekday() >= 5 else 0
            except ValueError:
                is_weekend = 0
            samples.append(
                {
                    "category": str(ev.get("category") or "Technical"),
                    "maxParticipants": int(ev.get("max_participants") or 100),
                    "deptShare": 0.85,
                    "isWeekend": is_weekend,
                    "actualAttendance": round(reg_count * 0.88),
                }
            )
    ml_model_state.last_event_dataset = samples

    def cat_bonus(cat: str) -> float:
        return 28.0 if cat == "Cultural" else 16.0 if cat == "Technical" else 12.0 if cat == "Sports" else 4.0

    w = [0.82, 1.0, -16.0, 8.0]
    for _ in range(400):
        g0 = g1 = g2 = g3 = 0.0
        for s in samples:
            cb = cat_bonus(s["category"])
            pred = w[0] * s["maxParticipants"] + w[1] * cb + w[2] * s["isWeekend"] + w[3]
            err = pred - float(s["actualAttendance"])
            g0 += err * s["maxParticipants"]
            g1 += err * cb
            g2 += err * s["isWeekend"]
            g3 += err
        n = float(len(samples))
        w[0] -= (0.000004 * g0) / n
        w[1] -= (0.002 * g1) / n
        w[2] -= (0.05 * g2) / n
        w[3] -= (0.05 * g3) / n

    ml_model_state.event_weights = w
    ml_model_state.event_metrics = evaluate_event_model(samples)


def train_all_models(
    live_latecomers: List[Dict[str, Any]],
    live_complaints: List[Dict[str, Any]],
    live_events: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    train_latecomer_model(live_latecomers)
    train_complaint_models(live_complaints)
    train_event_model(live_events)
    ml_model_state.last_trained_at = datetime.now(timezone.utc).isoformat()
    return get_model_summaries()
