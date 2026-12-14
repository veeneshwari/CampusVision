"""Historical + live dataset preparation and feature utilities for Visioncampus ML models."""

import math
import re
from typing import Any, Dict, List


def sigmoid(z: float) -> float:
    if z > 35:
        return 1.0
    if z < -35:
        return 0.0
    return 1.0 / (1.0 + math.exp(-z))


def tokenize(text: str) -> List[str]:
    cleaned = re.sub(r"[^a-z0-9\s]", " ", text.lower())
    return [w for w in cleaned.split() if len(w) >= 2]


def seeded_rng(seed: int):
    state = seed % 2147483647
    if state <= 0:
        state += 2147483646

    def next_val() -> float:
        nonlocal state
        state = (state * 16807) % 2147483647
        return (state - 1) / 2147483646.0

    return next_val


def build_historical_latecomer_data(live_records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    rand = seeded_rng(202604)
    samples: List[Dict[str, Any]] = []
    for _ in range(180):
        prior_late_count = int(rand() * 8)
        avg_minutes_late = round(5 + rand() * 55)
        morning_flag = 1 if rand() > 0.25 else 0
        commute_km = round((1 + rand() * 26) * 10) / 10.0
        attendance_pct = round(58 + rand() * 40)
        id_hold_count = min(prior_late_count, int(rand() * 5))
        logit = (
            -2.35
            + 0.62 * prior_late_count
            + 0.032 * avg_minutes_late
            + 0.45 * morning_flag
            + 0.045 * commute_km
            - 0.035 * (attendance_pct - 75)
            + 0.55 * id_hold_count
        )
        prob = sigmoid(logit)
        samples.append(
            {
                "priorLateCount": prior_late_count,
                "avgMinutesLate": avg_minutes_late,
                "morningFlag": morning_flag,
                "commuteKm": commute_km,
                "attendancePct": attendance_pct,
                "idHoldCount": id_hold_count,
                "isRepeatRisk": 1 if prob > 0.5 else 0,
            }
        )

    for rec in live_records:
        prior = max(1, int(rec.get("repeat_count") or 1))
        att = float(rec.get("attendance_pct") if rec.get("attendance_pct") is not None else 82)
        mins = float(rec.get("minutes_late") or 15)
        is_risk = 1 if (prior >= 3 or (mins >= 25 and att < 78)) else 0
        samples.append(
            {
                "priorLateCount": prior,
                "avgMinutesLate": mins,
                "morningFlag": 1,
                "commuteKm": 10.0,
                "attendancePct": att,
                "idHoldCount": 1 if rec.get("id_card_collected") else 0,
                "isRepeatRisk": is_risk,
            }
        )
    return samples


BASE_COMPLAINT_SAMPLES: List[Dict[str, Any]] = [
    {"text": "short circuit sparks smoking main panel breaker tripped fire hazard", "category": "Electrical", "room": "CSE Lab 201", "priority": "Critical", "resolutionHours": 2.5},
    {"text": "server rack overheating burning smell power distribution trip", "category": "Electrical", "room": "Data Center Lab", "priority": "Critical", "resolutionHours": 2.0},
    {"text": "water pipe burst flooding corridor near electrical board", "category": "Plumbing", "room": "Block A Ground", "priority": "Critical", "resolutionHours": 3.0},
    {"text": "gas odor valve leak in chemistry laboratory workbench", "category": "Plumbing", "room": "Chemistry Lab 102", "priority": "Critical", "resolutionHours": 1.8},
    {"text": "elevator stuck between floors emergency alarm ringing", "category": "Civil / Infrastructure", "room": "Main Block Lift", "priority": "Critical", "resolutionHours": 2.2},
    {"text": "ac unit heavy water condensation leaking onto lab computers", "category": "HVAC / AC", "room": "AI Lab 304", "priority": "High", "resolutionHours": 6.5},
    {"text": "ceiling projector lamp error hdmi cable disconnected before lecture", "category": "IT & Network", "room": "Lecture Hall 104", "priority": "High", "resolutionHours": 4.0},
    {"text": "campus core wifi router down entire department offline exam prep", "category": "IT & Network", "room": "CSE Wing 2F", "priority": "High", "resolutionHours": 3.5},
    {"text": "main auditorium microphone and amplifier feedback distortion", "category": "Electrical", "room": "Main Auditorium", "priority": "High", "resolutionHours": 5.0},
    {"text": "restroom drainage blocked overflow on second floor", "category": "Plumbing", "room": "Block B 2F", "priority": "High", "resolutionHours": 6.0},
    {"text": "lab chiller cooling failure temperature rising above 30c", "category": "HVAC / AC", "room": "Robotics Lab", "priority": "High", "resolutionHours": 8.0},
    {"text": "broken door lock security latch damaged in seminar hall", "category": "Civil / Infrastructure", "room": "Seminar Hall B", "priority": "High", "resolutionHours": 5.5},
    {"text": "flickering tube light and loose wall switch socket", "category": "Electrical", "room": "Classroom 205", "priority": "Medium", "resolutionHours": 12.0},
    {"text": "ethernet port intermittent packet loss on podium desk", "category": "IT & Network", "room": "Classroom 108", "priority": "Medium", "resolutionHours": 10.0},
    {"text": "tap dripping continuously in drinking water fountain", "category": "Plumbing", "room": "Quad Corridor", "priority": "Medium", "resolutionHours": 14.0},
    {"text": "split ac remote missing cooling weak afternoon classes", "category": "HVAC / AC", "room": "MBA Room 401", "priority": "Medium", "resolutionHours": 16.0},
    {"text": "broken desk hinge and wobbly bench arm in row three", "category": "Furniture", "room": "Classroom 302", "priority": "Medium", "resolutionHours": 18.0},
    {"text": "whiteboard frame loose mounting screw on right edge", "category": "Furniture", "room": "ECE Room 209", "priority": "Medium", "resolutionHours": 15.0},
    {"text": "window blinds cord snapped glare on screen", "category": "Furniture", "room": "Classroom 112", "priority": "Low", "resolutionHours": 28.0},
    {"text": "minor wall paint peeling near entrance notice board", "category": "Civil / Infrastructure", "room": "Library Lobby", "priority": "Low", "resolutionHours": 42.0},
    {"text": "chair squeaking needs lubrication and foot cap", "category": "Furniture", "room": "Faculty Cabin 4", "priority": "Low", "resolutionHours": 32.0},
    {"text": "dusty air vent grille cleaning requested", "category": "HVAC / AC", "room": "Classroom 101", "priority": "Low", "resolutionHours": 36.0},
    {"text": "notice board glass latch stiff slight rattle", "category": "Civil / Infrastructure", "room": "MECH Corridor", "priority": "Low", "resolutionHours": 40.0},
    {"text": "spare power extension cord requested for workshop table", "category": "Electrical", "room": "Design Studio", "priority": "Low", "resolutionHours": 24.0},
]

BASE_EVENT_SAMPLES: List[Dict[str, Any]] = [
    {"category": "Technical", "maxParticipants": 300, "deptShare": 0.9, "isWeekend": 0, "actualAttendance": 268},
    {"category": "Technical", "maxParticipants": 180, "deptShare": 0.7, "isWeekend": 0, "actualAttendance": 154},
    {"category": "Technical", "maxParticipants": 120, "deptShare": 0.6, "isWeekend": 1, "actualAttendance": 88},
    {"category": "Cultural", "maxParticipants": 600, "deptShare": 1.0, "isWeekend": 1, "actualAttendance": 542},
    {"category": "Cultural", "maxParticipants": 400, "deptShare": 0.95, "isWeekend": 0, "actualAttendance": 356},
    {"category": "Workshop", "maxParticipants": 80, "deptShare": 0.65, "isWeekend": 0, "actualAttendance": 72},
    {"category": "Workshop", "maxParticipants": 100, "deptShare": 0.55, "isWeekend": 1, "actualAttendance": 69},
    {"category": "Seminar", "maxParticipants": 150, "deptShare": 0.75, "isWeekend": 0, "actualAttendance": 118},
    {"category": "Seminar", "maxParticipants": 200, "deptShare": 0.5, "isWeekend": 0, "actualAttendance": 132},
    {"category": "Sports", "maxParticipants": 250, "deptShare": 0.85, "isWeekend": 1, "actualAttendance": 214},
    {"category": "Sports", "maxParticipants": 160, "deptShare": 0.8, "isWeekend": 0, "actualAttendance": 134},
]
