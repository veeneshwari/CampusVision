"""Visioncampus FastAPI Backend — JWT Auth, SQLite + Argon2, Python QR Generation, Geo-Fence & ML API."""

import base64
import io
import json
import math
import os
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import jwt
import qrcode
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from database.db import (
    get_connection,
    hash_password,
    initialize_database,
    retrain_ml_from_database,
    verify_password,
)
from ml_testing.evaluator import run_model_evaluation_suite
from ml_testing.predictor import (
    predict_complaint_triage,
    predict_event_turnout,
    predict_latecomer_risk,
)
from ml_training.model_state import get_model_summaries

JWT_SECRET = os.environ.get("JWT_SECRET") or secrets.token_hex(32)
JWT_ALGORITHM = "HS256"

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"

app = FastAPI(title="Visioncampus Campus Operations API", version="1.0.0")


@app.on_event("startup")
def on_startup() -> None:
    initialize_database()


def generate_qr_data_url(payload: Any) -> str:
    raw = payload if isinstance(payload, str) else json.dumps(payload)
    qr = qrcode.QRCode(version=1, box_size=6, border=1)
    qr.add_data(raw)
    qr.make(fit=True)
    img = qr.make_image(fill_color="black", back_color="white")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def haversine_distance_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> int:
    radius = 6371000.0
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = math.sin(d_lat / 2) ** 2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(d_lon / 2) ** 2
    return round(2 * radius * math.atan2(math.sqrt(a), math.sqrt(1 - a)))


def get_app_settings_map() -> Dict[str, Any]:
    with get_connection() as conn:
        rows = conn.execute("SELECT key, value FROM app_settings").fetchall()
    m = {r["key"]: r["value"] for r in rows}
    return {
        "campus_name": m.get("campus_name", "Visioncampus Institute of Technology"),
        "geofence_lat": float(m.get("geofence_lat", 12.9716)),
        "geofence_lng": float(m.get("geofence_lng", 80.2431)),
        "geofence_radius_m": float(m.get("geofence_radius_m", 350)),
        "latecomer_cutoff_time": m.get("latecomer_cutoff_time", "09:00"),
        "ml_auto_triage": m.get("ml_auto_triage", "true") != "false",
    }


def log_audit(actor: Optional[Dict[str, Any]], action: str, module: str, target_id: str, details: str) -> None:
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO audit_logs (actor_id, actor_name, actor_role, action, module, target_id, details, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                actor["id"] if actor else None,
                actor["name"] if actor else "System",
                actor["role"] if actor else "system",
                action,
                module,
                target_id,
                details,
                datetime.now(timezone.utc).isoformat(),
            ),
        )
        conn.commit()


def create_jwt_for_user(user_row: Dict[str, Any], hours: int = 24) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "id": user_row["id"],
        "email": user_row["email"],
        "role": user_row["role"],
        "name": user_row["name"],
        "department": user_row["department"],
        "iat": now,
        "exp": now + timedelta(hours=hours),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def get_current_user(authorization: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authentication required")
    token = authorization[7:].strip()
    try:
        decoded = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.PyJWTError as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired session token") from exc

    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT id, name, email, role, department, roll_or_emp_id, phone,
                   semester_or_designation, attendance_pct, gpa, status, created_at
            FROM users WHERE id = ? AND status = 'active'
            """,
            (decoded.get("id"),),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="Account inactive or unavailable")
    return dict(row)


def require_roles(allowed: List[str]):
    def checker(user: Dict[str, Any] = Depends(get_current_user)) -> Dict[str, Any]:
        if user["role"] not in allowed:
            raise HTTPException(status_code=403, detail="Insufficient role permissions")
        return user

    return checker


class LoginRequest(BaseModel):
    email: str
    password: str
    role: str


class SwitchRoleRequest(BaseModel):
    email: str


@app.post("/api/auth/login")
def login(body: LoginRequest):
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM users WHERE LOWER(email) = LOWER(?)", (body.email.strip(),)).fetchone()
    if not row or not verify_password(body.password, row["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid college credentials")
    if row["status"] != "active":
        raise HTTPException(status_code=403, detail="Account is deactivated")
    if row["role"] != body.role:
        raise HTTPException(status_code=403, detail="Your account does not match the selected role")

    user = {k: row[k] for k in row.keys() if k != "password_hash"}
    token = create_jwt_for_user(user, hours=24)
    log_audit(user, "USER_LOGIN", "Auth", str(user["id"]), f"Signed in as {user['role']}")
    return {"token": token, "user": user}


@app.post("/api/auth/refresh")
def refresh_session(user: Dict[str, Any] = Depends(get_current_user)):
    token = create_jwt_for_user(user, hours=24)
    return {"token": token, "user": user}


@app.post("/api/auth/switch-role")
def switch_role(body: SwitchRoleRequest, admin: Dict[str, Any] = Depends(require_roles(["super_admin"]))):
    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT id, name, email, role, department, roll_or_emp_id, phone,
                   semester_or_designation, attendance_pct, gpa, status, created_at
            FROM users WHERE LOWER(email) = LOWER(?) AND status = 'active'
            """,
            (body.email.strip(),),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Target active account not found")
    target = dict(row)
    token = create_jwt_for_user(target, hours=24)
    log_audit(admin, "ADMIN_SWITCH_ROLE", "Auth", str(target["id"]), f"Inspected {target['role']} ({target['email']})")
    return {"token": token, "user": target}


@app.get("/api/dashboard/bootstrap")
def bootstrap_dashboard(user: Dict[str, Any] = Depends(get_current_user)):
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    with get_connection() as conn:
        stats = {
            "totalStudents": conn.execute("SELECT COUNT(*) AS c FROM users WHERE role = 'student' AND status = 'active'").fetchone()["c"],
            "totalStaff": conn.execute("SELECT COUNT(*) AS c FROM users WHERE role != 'student' AND status = 'active'").fetchone()["c"],
            "totalDepts": conn.execute("SELECT COUNT(*) AS c FROM departments").fetchone()["c"],
            "activePasses": conn.execute("SELECT COUNT(*) AS c FROM gate_passes WHERE status IN ('Pending', 'Approved', 'Exited', 'Late Return')").fetchone()["c"],
            "openComplaints": conn.execute("SELECT COUNT(*) AS c FROM complaints WHERE status IN ('Open', 'Assigned', 'In Progress')").fetchone()["c"],
            "todayLatecomers": conn.execute("SELECT COUNT(*) AS c FROM latecomers WHERE date = ?", (today,)).fetchone()["c"],
            "upcomingEvents": conn.execute("SELECT COUNT(*) AS c FROM events WHERE status IN ('Approved', 'Pending HOD', 'Pending Admin')").fetchone()["c"],
            "pendingBookings": conn.execute("SELECT COUNT(*) AS c FROM hall_bookings WHERE status IN ('Pending', 'HOD Approved')").fetchone()["c"],
        }
        notifications = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM notifications WHERE target_user_id = ? OR target_role = ? OR target_role = 'all' ORDER BY id DESC LIMIT 18",
                (user["id"], user["role"]),
            ).fetchall()
        ]
    return {
        "stats": stats,
        "settings": get_app_settings_map(),
        "notifications": notifications,
        "mlSummaries": get_model_summaries(),
    }


@app.get("/api/users")
def list_users(_user: Dict[str, Any] = Depends(get_current_user)):
    with get_connection() as conn:
        rows = [
            dict(r)
            for r in conn.execute(
                "SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, created_at FROM users ORDER BY id ASC"
            ).fetchall()
        ]
    return {"users": rows}


@app.post("/api/users")
async def create_user(req: Request, admin: Dict[str, Any] = Depends(require_roles(["super_admin", "campus_admin"]))):
    body = await req.json()
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO users (name, email, password_hash, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 90, 8.2, 'active', ?)
            """,
            (
                body["name"],
                body["email"].strip().lower(),
                hash_password(body["password"]),
                body["role"],
                body.get("department", "CSE"),
                body.get("roll_or_emp_id", "VC-NEW"),
                body.get("phone", "+91 98400 00000"),
                body.get("semester_or_designation", "Member"),
                now,
            ),
        )
        conn.commit()
    log_audit(admin, "CREATE_USER", "Users", body["email"], f"Provisioned {body['role']}")
    return {"ok": True}


@app.get("/api/departments")
def list_departments(_user: Dict[str, Any] = Depends(get_current_user)):
    with get_connection() as conn:
        rows = [dict(r) for r in conn.execute("SELECT * FROM departments ORDER BY id ASC").fetchall()]
    return {"departments": rows}


@app.get("/api/latecomers")
def list_latecomers(user: Dict[str, Any] = Depends(get_current_user)):
    with get_connection() as conn:
        if user["role"] == "student":
            rows = conn.execute("SELECT * FROM latecomers WHERE user_id = ? ORDER BY date DESC, id DESC", (user["id"],)).fetchall()
        elif user["role"] == "hod":
            rows = conn.execute("SELECT * FROM latecomers WHERE department = ? ORDER BY date DESC, id DESC", (user["department"],)).fetchall()
        else:
            rows = conn.execute("SELECT * FROM latecomers ORDER BY date DESC, id DESC").fetchall()

    enriched = []
    for r in rows:
        item = dict(r)
        pred = predict_latecomer_risk(
            {
                "priorLateCount": item.get("repeat_count", 1),
                "avgMinutesLate": item.get("minutes_late", 15),
                "morningFlag": 1,
                "commuteKm": 11,
                "attendancePct": 82,
                "idHoldCount": item.get("id_card_collected", 0),
            }
        )
        item["ml_risk_score"] = pred["probability"]
        item["ml_risk_tier"] = pred["riskTier"]
        enriched.append(item)
    return {"latecomers": enriched}


@app.post("/api/latecomers")
async def create_latecomer(req: Request, actor: Dict[str, Any] = Depends(require_roles(["super_admin", "campus_admin", "hod", "security"]))):
    body = await req.json()
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO latecomers (user_id, person_name, role_type, department, arrival_time, minutes_late, id_card_collected, id_card_returned, reason, date, logged_by, repeat_count)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
            """,
            (
                body.get("user_id"),
                body["person_name"],
                body.get("role_type", "Student"),
                body.get("department", "CSE"),
                body.get("arrival_time", "09:20"),
                int(body.get("minutes_late", 20)),
                int(body.get("id_card_collected", 1)),
                body.get("reason", "Transit delay"),
                body.get("date", today),
                actor["name"],
                int(body.get("repeat_count", 1)),
            ),
        )
        conn.commit()
    retrain_ml_from_database()
    log_audit(actor, "LOG_LATECOMER", "Latecomers", body["person_name"], "Logged late arrival")
    return {"ok": True}


@app.get("/api/classrooms")
def list_classrooms(_user: Dict[str, Any] = Depends(get_current_user)):
    with get_connection() as conn:
        rows = [dict(r) for r in conn.execute("SELECT * FROM classrooms ORDER BY id ASC").fetchall()]
    return {"classrooms": rows}


@app.get("/api/bookings")
def list_bookings(_user: Dict[str, Any] = Depends(get_current_user)):
    with get_connection() as conn:
        rows = [dict(r) for r in conn.execute("SELECT * FROM hall_bookings ORDER BY id DESC").fetchall()]
    return {"bookings": rows}


@app.post("/api/bookings")
async def create_booking(req: Request, user: Dict[str, Any] = Depends(get_current_user)):
    body = await req.json()
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO hall_bookings (room_id, room_code, requested_by_id, requested_by_name, department, purpose, booking_date, start_time, end_time, expected_attendees, status, notes, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?)
            """,
            (
                int(body["room_id"]),
                body["room_code"],
                user["id"],
                user["name"],
                user["department"],
                body["purpose"],
                body["booking_date"],
                body["start_time"],
                body["end_time"],
                int(body.get("expected_attendees", 60)),
                body.get("notes", ""),
                now,
            ),
        )
        conn.commit()
    return {"ok": True}


@app.get("/api/gate-passes")
def list_gate_passes(user: Dict[str, Any] = Depends(get_current_user)):
    with get_connection() as conn:
        if user["role"] == "student":
            rows = conn.execute("SELECT * FROM gate_passes WHERE user_id = ? ORDER BY id DESC", (user["id"],)).fetchall()
        elif user["role"] == "hod":
            rows = conn.execute("SELECT * FROM gate_passes WHERE department = ? ORDER BY id DESC", (user["department"],)).fetchall()
        else:
            rows = conn.execute("SELECT * FROM gate_passes ORDER BY id DESC").fetchall()

    enriched = []
    for r in rows:
        item = dict(r)
        item["qr_data_url"] = generate_qr_data_url({"type": "VISIONCAMPUS_GATE_PASS", "id": item["id"], "token": item["qr_token"]})
        enriched.append(item)
    return {"gatePasses": enriched}


@app.post("/api/gate-passes")
async def create_gate_pass(req: Request, user: Dict[str, Any] = Depends(get_current_user)):
    body = await req.json()
    settings = get_app_settings_map()
    lat = body.get("lat")
    lng = body.get("lng")
    geo_ok = 0
    if lat is not None and lng is not None:
        dist = haversine_distance_meters(float(lat), float(lng), settings["geofence_lat"], settings["geofence_lng"])
        geo_ok = 1 if dist <= settings["geofence_radius_m"] else 0

    now = datetime.now(timezone.utc).isoformat()
    qr_token = f"VC-GP-{secrets.token_hex(4).upper()}"
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO gate_passes (user_id, student_name, department, pass_type, reason, departure_time, expected_return, qr_token, status, exit_lat, exit_lng, geofence_verified, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?, ?)
            """,
            (
                user["id"],
                user["name"],
                user["department"],
                body.get("pass_type", "Day Outpass"),
                body["reason"],
                body["departure_time"],
                body["expected_return"],
                qr_token,
                lat,
                lng,
                geo_ok,
                now,
            ),
        )
        conn.commit()
    return {"ok": True, "geofence_verified": bool(geo_ok)}


@app.post("/api/gate-passes/{pass_id}/scan")
async def scan_gate_pass(pass_id: int, req: Request, actor: Dict[str, Any] = Depends(require_roles(["super_admin", "campus_admin", "security"]))):
    body = await req.json()
    settings = get_app_settings_map()
    lat = body.get("lat")
    lng = body.get("lng")
    distance_m = None
    geo_verified = 1
    if lat is not None and lng is not None:
        distance_m = haversine_distance_meters(float(lat), float(lng), settings["geofence_lat"], settings["geofence_lng"])
        geo_verified = 1 if distance_m <= settings["geofence_radius_m"] else 0

    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM gate_passes WHERE id = ?", (pass_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Gate pass not found")
        next_status = "Exited" if row["status"] == "Approved" else "Returned"
        conn.execute(
            "UPDATE gate_passes SET status = ?, geofence_verified = ?, actual_exit_time = COALESCE(actual_exit_time, ?) WHERE id = ?",
            (next_status, geo_verified, now, pass_id),
        )
        conn.commit()
    log_audit(actor, "SCAN_GATE_PASS", "GatePass", str(pass_id), f"Transitioned to {next_status}")
    return {"ok": True, "status": next_status, "distanceMeters": distance_m, "geofenceVerified": bool(geo_verified)}


@app.get("/api/events")
def list_events(_user: Dict[str, Any] = Depends(get_current_user)):
    with get_connection() as conn:
        rows = conn.execute("SELECT * FROM events ORDER BY event_date ASC, id DESC").fetchall()
    enriched = []
    for r in rows:
        item = dict(r)
        forecast = predict_event_turnout(item["category"], int(item["max_participants"]), item["event_date"])
        item["ml_predicted_turnout"] = forecast["predictedAttendance"]
        item["attendance_qr_url"] = generate_qr_data_url({"type": "VISIONCAMPUS_EVENT", "eventId": item["id"], "secret": item["attendance_qr_secret"]})
        enriched.append(item)
    return {"events": enriched}


@app.get("/api/complaints")
def list_complaints(user: Dict[str, Any] = Depends(get_current_user)):
    with get_connection() as conn:
        if user["role"] == "student":
            rows = conn.execute("SELECT * FROM complaints WHERE reporter_id = ? ORDER BY id DESC", (user["id"],)).fetchall()
        elif user["role"] == "hod":
            rows = conn.execute("SELECT * FROM complaints WHERE department = ? ORDER BY id DESC", (user["department"],)).fetchall()
        else:
            rows = conn.execute("SELECT * FROM complaints ORDER BY id DESC").fetchall()

    enriched = []
    for r in rows:
        item = dict(r)
        triage = predict_complaint_triage(item["title"], item["description"], item["category"], item["location_room"])
        item["ml_est_hours"] = triage["estimatedHours"]
        enriched.append(item)
    return {"complaints": enriched}


@app.post("/api/complaints")
async def create_complaint(req: Request, user: Dict[str, Any] = Depends(get_current_user)):
    body = await req.json()
    triage = predict_complaint_triage(body["title"], body["description"], body["category"], body["location_room"])
    settings = get_app_settings_map()
    priority = body.get("priority") or (triage["predictedPriority"] if settings["ml_auto_triage"] else "Medium")
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO complaints (reporter_id, reporter_name, department, category, location_room, title, description, priority, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Open', ?)
            """,
            (user["id"], user["name"], user["department"], body["category"], body["location_room"], body["title"], body["description"], priority, now),
        )
        conn.commit()
    retrain_ml_from_database()
    return {"ok": True, "triage": triage}


@app.get("/api/ml/summary")
def ml_summary(_user: Dict[str, Any] = Depends(get_current_user)):
    return {"models": get_model_summaries()}


@app.get("/api/ml/evaluate")
def ml_evaluate(_user: Dict[str, Any] = Depends(get_current_user)):
    return run_model_evaluation_suite()


@app.post("/api/ml/retrain")
def ml_retrain(actor: Dict[str, Any] = Depends(require_roles(["super_admin", "campus_admin", "hod", "maintenance", "event_coordinator"]))):
    summaries = retrain_ml_from_database()
    log_audit(actor, "RETRAIN_ML_MODELS", "ML Engine", "ALL", "Retrained all 3 supervised models")
    return {"models": summaries}


@app.post("/api/ml/predict/latecomer")
async def ml_predict_latecomer(req: Request, _user: Dict[str, Any] = Depends(get_current_user)):
    return {"prediction": predict_latecomer_risk(await req.json())}


@app.post("/api/ml/predict/complaint")
async def ml_predict_complaint(req: Request, _user: Dict[str, Any] = Depends(get_current_user)):
    b = await req.json()
    return {"prediction": predict_complaint_triage(b.get("title", ""), b.get("description", ""), b.get("category", "Electrical"), b.get("room", "Classroom"))}


@app.post("/api/ml/predict/event")
async def ml_predict_event(req: Request, _user: Dict[str, Any] = Depends(get_current_user)):
    b = await req.json()
    return {"prediction": predict_event_turnout(b.get("category", "Technical"), int(b.get("maxParticipants", 150)), b.get("eventDate", ""))}


@app.get("/api/audit-logs")
def get_audit_logs(_actor: Dict[str, Any] = Depends(require_roles(["super_admin", "campus_admin", "hod"]))):
    with get_connection() as conn:
        rows = [dict(r) for r in conn.execute("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100").fetchall()]
    return {"logs": rows}


@app.get("/api/settings")
def get_settings(_user: Dict[str, Any] = Depends(get_current_user)):
    return {"settings": get_app_settings_map()}


if FRONTEND_DIR.exists():
    app.mount("/css", StaticFiles(directory=str(FRONTEND_DIR / "css")), name="css")
    app.mount("/js", StaticFiles(directory=str(FRONTEND_DIR / "js")), name="js")


@app.get("/")
def serve_index():
    return FileResponse(str(FRONTEND_DIR / "index.html"))


@app.exception_handler(404)
async def fallback_handler(request: Request, _exc: Any):
    if request.url.path.startswith("/api/"):
        return JSONResponse({"detail": "Not found"}, status_code=404)
    return FileResponse(str(FRONTEND_DIR / "index.html"))
