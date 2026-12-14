"""Real-time prediction helpers powered by trained model weights."""

import math
from datetime import datetime
from typing import Any, Dict

from ml_training.datasets import sigmoid, tokenize
from ml_training.model_state import ml_model_state


def predict_latecomer_risk(payload: Dict[str, Any]) -> Dict[str, Any]:
    raw = [
        float(payload.get("priorLateCount", 2)),
        float(payload.get("avgMinutesLate", 20)),
        float(payload.get("morningFlag", 1)),
        float(payload.get("commuteKm", 10)),
        float(payload.get("attendancePct", 82)),
        float(payload.get("idHoldCount", 1)),
    ]
    labels = [
        "Prior Late Frequency",
        "Minutes Late Severity",
        "Morning Arrival Window",
        "Commute Distance",
        "Attendance Standing",
        "ID Card Hold History",
    ]
    z = ml_model_state.late_bias
    contributions = []
    for j, val in enumerate(raw):
        mean = ml_model_state.late_means[j] if j < len(ml_model_state.late_means) else 0.0
        std = ml_model_state.late_stds[j] if j < len(ml_model_state.late_stds) else 1.0
        weight = ml_model_state.late_weights[j] if j < len(ml_model_state.late_weights) else 0.0
        contrib = weight * ((val - mean) / (std or 1.0))
        z += contrib
        contributions.append({"label": labels[j], "impact": round(contrib * 100) / 100.0})

    prob = round(sigmoid(z) * 1000) / 10.0
    risk_tier = "High" if prob >= 65 else "Moderate" if prob >= 35 else "Low"
    contributions.sort(key=lambda item: abs(item["impact"]), reverse=True)
    return {"probability": prob, "riskTier": risk_tier, "topFactors": contributions[:3]}


def predict_complaint_triage(title: str, description: str, category: str, room: str) -> Dict[str, Any]:
    raw_tokens = tokenize(f"{title} {description}")
    tokens = (
        raw_tokens
        + [f"cat_{t}" for t in tokenize(category)]
        + [f"room_{t}" for t in tokenize(room)]
    )

    log_scores: Dict[str, float] = {}
    for cls in ml_model_state.classes:
        score = ml_model_state.class_priors[cls]
        tok_map = ml_model_state.token_log_probs[cls]
        default_lp = ml_model_state.class_default_log_prob[cls]
        for tok in tokens:
            score += tok_map.get(tok, default_lp)
        log_scores[cls] = score

    max_log = max(log_scores.values())
    exps = {cls: math.exp(val - max_log) for cls, val in log_scores.items()}
    sum_exp = sum(exps.values()) or 1.0

    best_class = max(exps, key=lambda c: exps[c])
    best_prob = exps[best_class] / sum_exp

    priority_map = {"Critical": 4.0, "High": 3.0, "Medium": 2.0, "Low": 1.0}
    complex_flag = 1.0 if ("HVAC" in category or "Civil" in category) else 0.0
    rw = ml_model_state.resolution_weights
    est_hours = max(1.5, round((rw[0] + rw[1] * priority_map[best_class] + rw[2] * complex_flag) * 10) / 10.0)

    signal_words = {
        "spark", "smoke", "short", "circuit", "flood", "leak", "fire",
        "projector", "wifi", "ac", "broken", "overheating", "lock", "water", "outage",
    }
    matched_keywords = [t for t in raw_tokens if t in signal_words][:4]

    return {
        "predictedPriority": best_class,
        "confidence": round(best_prob * 1000) / 10.0,
        "estimatedHours": est_hours,
        "matchedKeywords": matched_keywords,
    }


def predict_event_turnout(category: str, max_participants: int, event_date: str) -> Dict[str, Any]:
    is_weekend = 0
    try:
        dt = datetime.strptime(str(event_date)[:10], "%Y-%m-%d")
        is_weekend = 1 if dt.weekday() >= 5 else 0
    except ValueError:
        is_weekend = 0

    cb = 28.0 if category == "Cultural" else 16.0 if category == "Technical" else 12.0 if category == "Sports" else 4.0
    w = ml_model_state.event_weights
    raw = w[0] * max_participants + w[1] * cb + w[2] * is_weekend + w[3]
    predicted_attendance = max(12, min(max_participants, round(raw)))
    utilization_pct = round((predicted_attendance / max(1, max_participants)) * 100)
    recommended_hall = (
        "Main Auditorium (500 cap)"
        if predicted_attendance > 280
        else "Seminar Hall A (180 cap)"
        if predicted_attendance > 110
        else "CSE Seminar Room 204 (90 cap)"
    )
    return {
        "predictedAttendance": predicted_attendance,
        "utilizationPct": utilization_pct,
        "recommendedHall": recommended_hall,
    }
