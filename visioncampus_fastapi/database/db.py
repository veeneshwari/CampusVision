"""SQLite connection, schema initialization, Argon2 password hashing, and seed records."""

import os
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError

from ml_training.trainer import train_all_models

DB_PATH = os.environ.get("DATABASE_PATH", os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "visioncampus.db")))
_ph = PasswordHasher()


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        return _ph.verify(stored_hash, password)
    except VerifyMismatchError:
        return False


def retrain_ml_from_database() -> List[Dict[str, Any]]:
    with get_connection() as conn:
        late_rows = [
            dict(r)
            for r in conn.execute(
                """
                SELECT l.minutes_late, l.repeat_count, l.id_card_collected, COALESCE(u.attendance_pct, 82) AS attendance_pct
                FROM latecomers l LEFT JOIN users u ON l.user_id = u.id
                """
            ).fetchall()
        ]
        complaint_rows = [
            dict(r)
            for r in conn.execute(
                "SELECT title, description, category, location_room, priority, created_at, resolved_at FROM complaints"
            ).fetchall()
        ]
        event_rows = [
            dict(r)
            for r in conn.execute(
                """
                SELECT e.category, e.max_participants, e.event_date, COUNT(r.id) AS registered_count
                FROM events e LEFT JOIN event_registrations r ON e.id = r.event_id
                GROUP BY e.id
                """
            ).fetchall()
        ]
    return train_all_models(late_rows, complaint_rows, event_rows)


def initialize_database() -> None:
    with get_connection() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              name TEXT NOT NULL,
              email TEXT NOT NULL UNIQUE,
              password_hash TEXT NOT NULL,
              role TEXT NOT NULL,
              department TEXT NOT NULL,
              roll_or_emp_id TEXT NOT NULL,
              phone TEXT NOT NULL,
              semester_or_designation TEXT NOT NULL,
              attendance_pct REAL DEFAULT 90,
              gpa REAL DEFAULT 8.4,
              status TEXT NOT NULL DEFAULT 'active',
              created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS departments (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              code TEXT NOT NULL UNIQUE,
              name TEXT NOT NULL,
              hod_user_id INTEGER,
              building TEXT NOT NULL,
              student_count INTEGER NOT NULL DEFAULT 0,
              faculty_count INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS latecomers (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              user_id INTEGER,
              person_name TEXT NOT NULL,
              role_type TEXT NOT NULL,
              department TEXT NOT NULL,
              arrival_time TEXT NOT NULL,
              minutes_late INTEGER NOT NULL,
              id_card_collected INTEGER NOT NULL DEFAULT 1,
              id_card_returned INTEGER NOT NULL DEFAULT 0,
              reason TEXT NOT NULL,
              date TEXT NOT NULL,
              logged_by TEXT NOT NULL,
              repeat_count INTEGER NOT NULL DEFAULT 1
            );

            CREATE TABLE IF NOT EXISTS classrooms (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              room_code TEXT NOT NULL UNIQUE,
              building TEXT NOT NULL,
              floor TEXT NOT NULL,
              room_type TEXT NOT NULL,
              capacity INTEGER NOT NULL,
              facilities TEXT NOT NULL,
              department TEXT NOT NULL,
              status TEXT NOT NULL DEFAULT 'Available',
              current_schedule TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS hall_bookings (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              room_id INTEGER NOT NULL,
              room_code TEXT NOT NULL,
              requested_by_id INTEGER NOT NULL,
              requested_by_name TEXT NOT NULL,
              department TEXT NOT NULL,
              purpose TEXT NOT NULL,
              booking_date TEXT NOT NULL,
              start_time TEXT NOT NULL,
              end_time TEXT NOT NULL,
              expected_attendees INTEGER NOT NULL,
              status TEXT NOT NULL DEFAULT 'Pending',
              reviewed_by TEXT,
              notes TEXT DEFAULT '',
              created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS gate_passes (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              user_id INTEGER NOT NULL,
              student_name TEXT NOT NULL,
              department TEXT NOT NULL,
              pass_type TEXT NOT NULL,
              reason TEXT NOT NULL,
              departure_time TEXT NOT NULL,
              expected_return TEXT NOT NULL,
              actual_exit_time TEXT,
              actual_return_time TEXT,
              qr_token TEXT NOT NULL UNIQUE,
              status TEXT NOT NULL DEFAULT 'Pending',
              exit_lat REAL,
              exit_lng REAL,
              return_lat REAL,
              return_lng REAL,
              geofence_verified INTEGER NOT NULL DEFAULT 0,
              approved_by TEXT,
              created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS events (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              title TEXT NOT NULL,
              organizer_id INTEGER NOT NULL,
              organizer_name TEXT NOT NULL,
              department TEXT NOT NULL,
              category TEXT NOT NULL,
              venue TEXT NOT NULL,
              event_date TEXT NOT NULL,
              start_time TEXT NOT NULL,
              end_time TEXT NOT NULL,
              max_participants INTEGER NOT NULL,
              description TEXT NOT NULL,
              status TEXT NOT NULL DEFAULT 'Pending HOD',
              attendance_qr_secret TEXT NOT NULL,
              created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS event_registrations (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              event_id INTEGER NOT NULL,
              user_id INTEGER NOT NULL,
              student_name TEXT NOT NULL,
              department TEXT NOT NULL,
              qr_token TEXT NOT NULL UNIQUE,
              checked_in INTEGER NOT NULL DEFAULT 0,
              checked_in_at TEXT,
              certificate_issued INTEGER NOT NULL DEFAULT 0,
              UNIQUE(event_id, user_id)
            );

            CREATE TABLE IF NOT EXISTS complaints (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              reporter_id INTEGER NOT NULL,
              reporter_name TEXT NOT NULL,
              department TEXT NOT NULL,
              category TEXT NOT NULL,
              location_room TEXT NOT NULL,
              title TEXT NOT NULL,
              description TEXT NOT NULL,
              priority TEXT NOT NULL DEFAULT 'Medium',
              status TEXT NOT NULL DEFAULT 'Open',
              photo_url TEXT,
              assigned_to_id INTEGER,
              assigned_to_name TEXT,
              resolution_remarks TEXT,
              completion_photo_url TEXT,
              created_at TEXT NOT NULL,
              resolved_at TEXT
            );

            CREATE TABLE IF NOT EXISTS notifications (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              target_role TEXT NOT NULL,
              target_user_id INTEGER,
              title TEXT NOT NULL,
              message TEXT NOT NULL,
              category TEXT NOT NULL,
              is_read INTEGER NOT NULL DEFAULT 0,
              created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS audit_logs (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              actor_id INTEGER,
              actor_name TEXT NOT NULL,
              actor_role TEXT NOT NULL,
              action TEXT NOT NULL,
              module TEXT NOT NULL,
              target_id TEXT NOT NULL,
              details TEXT NOT NULL,
              created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_settings (
              key TEXT PRIMARY KEY,
              value TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );
            """
        )

        count = conn.execute("SELECT COUNT(*) AS c FROM users").fetchone()["c"]
        if count == 0:
            _seed_initial_data(conn)
        conn.commit()
    retrain_ml_from_database()


def _seed_initial_data(conn: sqlite3.Connection) -> None:
    now = datetime.now(timezone.utc).isoformat()
    today = now[:10]
    tomorrow = (datetime.now(timezone.utc) + timedelta(days=1)).strftime("%Y-%m-%d")
    next_week = (datetime.now(timezone.utc) + timedelta(days=5)).strftime("%Y-%m-%d")

    seed_users = [
        ("Dr. Vikramaditya Rao", "superadmin@visioncampus.edu", "Vision@2026", "super_admin", "Administration", "EMP-SA-001", "+91 98400 11001", "Director & System Chancellor", 99.0, 0.0),
        ("Meenakshi Sundaram", "campusadmin001@gmail.com", "Campusadmin001@2026", "campus_admin", "Administration", "EMP-CA-010", "+91 98400 11002", "Chief Campus Operations Officer", 97.0, 0.0),
        ("Dr. Ananya Krishnan", "hod001@gmail.com", "Hod001@2026", "hod", "CSE", "EMP-HOD-101", "+91 98400 11003", "Head of Department (CSE)", 96.0, 0.0),
        ("Prof. Rajeshwar Iyer", "faculty001@gmail.com", "Faculty001@2026", "faculty", "CSE", "EMP-FAC-204", "+91 98400 11005", "Associate Professor", 94.0, 0.0),
        ("Aaravindhan Menon", "student001@gmail.com", "Student001@2026", "student", "CSE", "23CSE1042", "+91 98400 11006", "Semester 6", 74.0, 8.6),
        ("Commandant S. Balaji", "security001@gmail.com", "Security001@2026", "security", "Campus Security", "EMP-SEC-012", "+91 98400 11009", "Chief Gate Warden", 99.0, 0.0),
        ("Karthikeyan Velu", "maintainancestaff001@gmail.com", "Maintainancestaff001@2026", "maintenance", "Facilities & Maintenance", "EMP-MNT-044", "+91 98400 11010", "Senior Electrical & HVAC Engineer", 96.0, 0.0),
        ("Nivedita Sharma", "eventcoordinator001@gmail.com", "Eventcoordinator@2026", "event_coordinator", "Student Affairs", "EMP-EVT-018", "+91 98400 11011", "Lead Campus Event Coordinator", 97.0, 0.0),
    ]
    for name, email, pw, role, dept, emp_id, phone, desig, att, gpa in seed_users:
        conn.execute(
            """
            INSERT INTO users (name, email, password_hash, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
            """,
            (name, email, hash_password(pw), role, dept, emp_id, phone, desig, att, gpa, now),
        )

    for code, name, building, students, faculty in [
        ("CSE", "Computer Science & Engineering", "Block A — Turing Wing", 540, 34),
        ("ECE", "Electronics & Communication", "Block B — Maxwell Wing", 420, 28),
        ("MECH", "Mechanical Engineering", "Block C — Workshop Complex", 380, 25),
        ("MBA", "School of Management", "Executive Tower", 240, 18),
    ]:
        conn.execute(
            "INSERT INTO departments (code, name, hod_user_id, building, student_count, faculty_count) VALUES (?, ?, 3, ?, ?, ?)",
            (code, name, building, students, faculty),
        )

    for room_code, bldg, floor, rtype, cap, fac, dept, status, sched in [
        ("A-101", "Block A", "1st Floor", "Smart Classroom", 72, "4K Projector, Dual Whiteboards, AC", "CSE", "Available", "Free 11:00–13:00"),
        ("CSE-LAB-201", "Block A", "2nd Floor", "Computing Lab", 60, "60 Workstations, GPU Rack, Gigabit LAN", "CSE", "Occupied", "Operating Systems Lab (09:00–12:00)"),
        ("AUD-MAIN", "Central Block", "Ground", "Main Auditorium", 500, "Line Array Audio, Stage Lighting, 4K LED Wall", "Administration", "Available", "Reserved tomorrow 10:00–16:00"),
        ("SEM-A", "Block B", "2nd Floor", "Seminar Hall", 180, "Podium Mic, Dual Screens, AC", "ECE", "Available", "Open for HOD/Admin approval"),
    ]:
        conn.execute(
            """
            INSERT INTO classrooms (room_code, building, floor, room_type, capacity, facilities, department, status, current_schedule)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (room_code, bldg, floor, rtype, cap, fac, dept, status, sched),
        )

    conn.execute(
        """
        INSERT INTO latecomers (user_id, person_name, role_type, department, arrival_time, minutes_late, id_card_collected, id_card_returned, reason, date, logged_by, repeat_count)
        VALUES (5, 'Aaravindhan Menon', 'Student', 'CSE', '09:32', 32, 1, 0, 'Metro line signal delay', ?, 'Commandant S. Balaji', 4)
        """,
        (today,),
    )

    conn.execute(
        """
        INSERT INTO gate_passes (user_id, student_name, department, pass_type, reason, departure_time, expected_return, qr_token, status, exit_lat, exit_lng, geofence_verified, approved_by, created_at)
        VALUES (5, 'Aaravindhan Menon', 'CSE', 'Day Outpass', 'Passport office biometrics appointment', '11:30', '16:30', 'VC-GP-SEED-001', 'Approved', 12.9716, 80.2431, 1, 'Dr. Ananya Krishnan', ?)
        """,
        (now,),
    )

    conn.execute(
        """
        INSERT INTO hall_bookings (room_id, room_code, requested_by_id, requested_by_name, department, purpose, booking_date, start_time, end_time, expected_attendees, status, reviewed_by, notes, created_at)
        VALUES (4, 'SEM-A', 4, 'Prof. Rajeshwar Iyer', 'CSE', 'Department Cloud Architecture Workshop', ?, '14:00', '17:00', 140, 'Pending', NULL, 'Requires dual wireless microphones', ?)
        """,
        (tomorrow, now),
    )

    conn.execute(
        """
        INSERT INTO events (title, organizer_id, organizer_name, department, category, venue, event_date, start_time, end_time, max_participants, description, status, attendance_qr_secret, created_at)
        VALUES ('VisionHack Campus Innovation Summit', 8, 'Nivedita Sharma', 'CSE', 'Technical', 'AUD-MAIN', ?, '09:30', '17:30', 300, 'Annual 8-hour university engineering & systems showcase.', 'Approved', 'VC-EVT-SECRET-101', ?)
        """,
        (next_week, now),
    )

    conn.execute(
        """
        INSERT INTO complaints (reporter_id, reporter_name, department, category, location_room, title, description, priority, status, assigned_to_id, assigned_to_name, created_at)
        VALUES (4, 'Prof. Rajeshwar Iyer', 'CSE', 'Electrical', 'CSE-LAB-201', 'Lab breaker tripping near row B racks', 'Breaker tripped twice during morning lab session.', 'High', 'Assigned', 7, 'Karthikeyan Velu', ?)
        """,
        (now,),
    )

    for key, val in [
        ("campus_name", "Visioncampus Institute of Technology"),
        ("geofence_lat", "12.9716"),
        ("geofence_lng", "80.2431"),
        ("geofence_radius_m", "350"),
        ("latecomer_cutoff_time", "09:00"),
        ("ml_auto_triage", "true"),
    ]:
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)",
            (key, val, now),
        )
