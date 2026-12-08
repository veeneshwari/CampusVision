import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import JSZip from 'jszip';
import jwt from 'jsonwebtoken';
import QRCode from 'qrcode';
import { db, hashPassword, retrainMLFromDatabase, verifyPassword } from '../database/db.ts';
import { getModelSummaries, getTrainingDatasets } from '../ml-training/modelState.ts';
import { predictComplaintTriage, predictEventTurnout, predictLatecomerRisk } from '../ml-testing/predictor.ts';
import { runModelEvaluationSuite } from '../ml-testing/evaluator.ts';
import type { UserProfile, UserRole } from '../types/visioncampus.ts';

const JWT_SECRET =
  process.env.JWT_SECRET ||
  (process.env.VERCEL
    ? crypto
        .createHash('sha256')
        .update(process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || 'visioncampus-vercel')
        .digest('hex')
    : crypto.randomBytes(32).toString('hex'));

interface JwtPayload {
  id: number;
  email: string;
  role: UserRole;
  name: string;
  department: string;
}

interface AuthedRequest extends Request {
  user?: JwtPayload;
}

function logAudit(
  actor: JwtPayload | null,
  action: string,
  module: string,
  targetId: string,
  details: string
) {
  db.prepare(
    `INSERT INTO audit_logs (actor_id, actor_name, actor_role, action, module, target_id, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    actor?.id ?? null,
    actor?.name ?? 'System',
    actor?.role ?? 'system',
    action,
    module,
    targetId,
    details,
    new Date().toISOString()
  );
}

function pushNotification(
  targetRole: string,
  targetUserId: number | null,
  title: string,
  message: string,
  category: string
) {
  db.prepare(
    `INSERT INTO notifications (target_role, target_user_id, title, message, category, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?)`
  ).run(targetRole, targetUserId, title, message, category, new Date().toISOString());
}

function getAppSettingsMap() {
  const rows = db.prepare('SELECT key, value FROM app_settings').all() as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  return {
    campus_name: map.campus_name || 'Visioncampus Institute of Technology',
    geofence_lat: Number(map.geofence_lat || 12.9716),
    geofence_lng: Number(map.geofence_lng || 80.2431),
    geofence_radius_m: Number(map.geofence_radius_m || 350),
    latecomer_cutoff_time: map.latecomer_cutoff_time || '09:00',
    ml_auto_triage: map.ml_auto_triage !== 'false',
  };
}

function haversineDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = header.slice(7).trim();
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as JwtPayload;
    const dbUser = db
      .prepare('SELECT id, email, role, name, department, status FROM users WHERE id = ?')
      .get(decoded.id) as { id: number; email: string; role: UserRole; name: string; department: string; status: string } | undefined;
    if (!dbUser || dbUser.status !== 'active') {
      res.status(401).json({ error: 'Account inactive or unavailable' });
      return;
    }
    req.user = {
      id: dbUser.id,
      email: dbUser.email,
      role: dbUser.role,
      name: dbUser.name,
      department: dbUser.department,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session token' });
  }
}

function requireRoles(roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient role permissions for this operation' });
      return;
    }
    next();
  };
}

export function createApiRouter() {
  const router = express.Router();

  // Public: Login with role, email & password (returns JWT)
  router.post('/auth/login', (req, res) => {
    const { email, password, role } = req.body as { email?: string; password?: string; role?: UserRole };
    if (!email || !password || !role) {
      res.status(400).json({ error: 'Role, college email, and password are required' });
      return;
    }
    const row = db
      .prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)')
      .get(String(email).trim()) as (UserProfile & { password_hash: string }) | undefined;

    if (!row || !verifyPassword(String(password), row.password_hash)) {
      res.status(401).json({ error: 'Invalid college credentials' });
      return;
    }
    if (row.status !== 'active') {
      res.status(403).json({ error: 'Account is deactivated. Contact University Administration.' });
      return;
    }
    if (row.role !== role) {
      res.status(403).json({ error: 'Your account does not have access to the selected role.' });
      return;
    }

    const payload: JwtPayload = {
      id: row.id,
      email: row.email,
      role: row.role,
      name: row.name,
      department: row.department,
    };
    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: '24h' });
    const { password_hash: _omit, ...safeUser } = row;
    logAudit(payload, 'USER_LOGIN', 'Auth', String(row.id), `Signed in as ${row.role}`);
    res.json({ token, user: safeUser });
  });

  // Super Admin only: inspect another active role workspace
  router.post('/auth/switch-role', requireAuth, requireRoles(['super_admin']), (req: AuthedRequest, res) => {
    const { email } = req.body as { email?: string };
    if (!email) {
      res.status(400).json({ error: 'Target account email is required' });
      return;
    }
    const row = db
      .prepare("SELECT * FROM users WHERE LOWER(email) = LOWER(?) AND status = 'active'")
      .get(String(email).trim()) as (UserProfile & { password_hash: string }) | undefined;
    if (!row) {
      res.status(404).json({ error: 'Target active account not found' });
      return;
    }
    const payload: JwtPayload = {
      id: row.id,
      email: row.email,
      role: row.role,
      name: row.name,
      department: row.department,
    };
    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: '24h' });
    const { password_hash: _omit, ...safeUser } = row;
    logAudit(req.user!, 'ADMIN_SWITCH_ROLE', 'Auth', String(row.id), `Inspected ${row.role} dashboard (${row.email})`);
    res.json({ token, user: safeUser });
  });

  // Authenticated session refresh (issues a fresh 24h JWT for an active session)
  router.post('/auth/refresh', requireAuth, (req: AuthedRequest, res) => {
    const row = db
      .prepare(
        `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, created_at
         FROM users WHERE id = ? AND status = 'active'`
      )
      .get(req.user!.id) as UserProfile | undefined;

    if (!row) {
      res.status(401).json({ error: 'Account inactive or unavailable' });
      return;
    }

    const payload: JwtPayload = {
      id: row.id,
      email: row.email,
      role: row.role,
      name: row.name,
      department: row.department,
    };
    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: '24h' });
    res.json({ token, user: row });
  });

  // Authenticated profile
  router.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const row = db
      .prepare(
        `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, created_at
         FROM users WHERE id = ?`
      )
      .get(req.user!.id);
    res.json({ user: row });
  });

  // Overview stats + settings + notifications
  router.get('/dashboard/bootstrap', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    const settings = getAppSettingsMap();

    const totalStudents = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'student' AND status = 'active'").get() as { c: number }).c;
    const totalStaff = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role != 'student' AND status = 'active'").get() as { c: number }).c;
    const totalDepts = (db.prepare('SELECT COUNT(*) as c FROM departments').get() as { c: number }).c;
    const activePasses = (db.prepare("SELECT COUNT(*) as c FROM gate_passes WHERE status IN ('Pending', 'Approved', 'Exited', 'Late Return')").get() as { c: number }).c;
    const openComplaints = (db.prepare("SELECT COUNT(*) as c FROM complaints WHERE status IN ('Open', 'Assigned', 'In Progress')").get() as { c: number }).c;
    const todayDate = new Date().toISOString().slice(0, 10);
    const todayLatecomers = (db.prepare('SELECT COUNT(*) as c FROM latecomers WHERE date = ?').get(todayDate) as { c: number }).c;
    const upcomingEvents = (db.prepare("SELECT COUNT(*) as c FROM events WHERE status IN ('Approved', 'Pending HOD', 'Pending Admin')").get() as { c: number }).c;
    const pendingBookings = (db.prepare("SELECT COUNT(*) as c FROM hall_bookings WHERE status IN ('Pending', 'HOD Approved')").get() as { c: number }).c;

    const notifications = db
      .prepare(
        `SELECT * FROM notifications
         WHERE target_user_id = ? OR target_role = ? OR target_role = 'all'
         ORDER BY id DESC LIMIT 18`
      )
      .all(user.id, user.role);

    const mlSummaries = getModelSummaries();

    res.json({
      stats: {
        totalStudents,
        totalStaff,
        totalDepts,
        activePasses,
        openComplaints,
        todayLatecomers,
        upcomingEvents,
        pendingBookings,
      },
      settings,
      notifications,
      mlSummaries,
    });
  });

  router.post('/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  // ==================== USERS & DEPARTMENTS ====================
  router.get('/users', requireAuth, (req: AuthedRequest, res) => {
    const role = req.user!.role;
    const dept = req.user!.department;
    let rows;
    if (role === 'hod' || role === 'faculty') {
      rows = db
        .prepare(
          `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, created_at
           FROM users WHERE department = ? OR role IN ('campus_admin', 'super_admin') ORDER BY id ASC`
        )
        .all(dept);
    } else if (role === 'student') {
      rows = db
        .prepare(
          `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, created_at
           FROM users WHERE id = ?`
        )
        .all(req.user!.id);
    } else {
      rows = db
        .prepare(
          `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, created_at
           FROM users ORDER BY id ASC`
        )
        .all();
    }
    res.json({ users: rows });
  });

  router.post('/users', requireAuth, requireRoles(['super_admin', 'campus_admin']), (req: AuthedRequest, res) => {
    const {
      name,
      email,
      password,
      role,
      department,
      roll_or_emp_id,
      phone,
      semester_or_designation,
      attendance_pct,
      gpa,
    } = req.body as Record<string, string | number>;

    if (!name || !email || !role || !department) {
      res.status(400).json({ error: 'Name, email, role, and department are required' });
      return;
    }
    const passHash = hashPassword(String(password || 'Vision@2026'));
    try {
      const result = db
        .prepare(
          `INSERT INTO users (name, email, password_hash, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`
        )
        .run(
          String(name).trim(),
          String(email).trim().toLowerCase(),
          passHash,
          String(role),
          String(department),
          String(roll_or_emp_id || `VC-${Date.now().toString().slice(-4)}`),
          String(phone || '+91 98400 00000'),
          String(semester_or_designation || 'Member'),
          Number(attendance_pct ?? 90),
          Number(gpa ?? 8.2),
          new Date().toISOString()
        );
      logAudit(req.user!, 'CREATE_USER', 'Users', String(result.lastInsertRowid), `Created ${role} account for ${email}`);
      res.status(201).json({ id: Number(result.lastInsertRowid) });
    } catch {
      res.status(409).json({ error: 'An account with this email already exists' });
    }
  });

  router.patch('/users/:id', requireAuth, requireRoles(['super_admin', 'campus_admin']), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { role, department, status, semester_or_designation } = req.body as Record<string, string>;
    const existing = db.prepare('SELECT id, role, department, status, semester_or_designation FROM users WHERE id = ?').get(id) as
      | { id: number; role: string; department: string; status: string; semester_or_designation: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    db.prepare(
      `UPDATE users SET role = ?, department = ?, status = ?, semester_or_designation = ? WHERE id = ?`
    ).run(
      role || existing.role,
      department || existing.department,
      status || existing.status,
      semester_or_designation || existing.semester_or_designation,
      id
    );
    logAudit(req.user!, 'UPDATE_USER', 'Users', String(id), `Updated role=${role || existing.role}, status=${status || existing.status}`);
    res.json({ ok: true });
  });

  router.get('/departments', requireAuth, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT d.*, u.name as hod_name
         FROM departments d
         LEFT JOIN users u ON d.hod_user_id = u.id
         ORDER BY d.code ASC`
      )
      .all();
    res.json({ departments: rows });
  });

  router.post('/departments', requireAuth, requireRoles(['super_admin']), (req: AuthedRequest, res) => {
    const { code, name, hod_user_id, building, student_count, faculty_count } = req.body as Record<string, string | number | null>;
    if (!code || !name || !building) {
      res.status(400).json({ error: 'Code, name, and building are required' });
      return;
    }
    try {
      const result = db
        .prepare(
          `INSERT INTO departments (code, name, hod_user_id, building, student_count, faculty_count)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          String(code).toUpperCase().trim(),
          String(name).trim(),
          hod_user_id ? Number(hod_user_id) : null,
          String(building).trim(),
          Number(student_count || 120),
          Number(faculty_count || 10)
        );
      logAudit(req.user!, 'CREATE_DEPARTMENT', 'Departments', String(result.lastInsertRowid), `Added department ${code}`);
      res.status(201).json({ id: Number(result.lastInsertRowid) });
    } catch {
      res.status(409).json({ error: 'Department code already exists' });
    }
  });

  router.patch('/departments/:id/hod', requireAuth, requireRoles(['super_admin']), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { hod_user_id } = req.body as { hod_user_id: number | null };
    db.prepare('UPDATE departments SET hod_user_id = ? WHERE id = ?').run(hod_user_id ?? null, id);
    logAudit(req.user!, 'ASSIGN_HOD', 'Departments', String(id), `Assigned HOD user_id=${hod_user_id ?? 'None'}`);
    res.json({ ok: true });
  });

  // ==================== MODULE 1: LATECOMER MANAGEMENT ====================
  router.get('/latecomers', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    let rows;
    if (user.role === 'hod') {
      rows = db
        .prepare(
          `SELECT l.*, COALESCE(u.attendance_pct, 82) as attendance_pct
           FROM latecomers l LEFT JOIN users u ON l.user_id = u.id
           WHERE l.department = ? ORDER BY l.date DESC, l.id DESC`
        )
        .all(user.department);
    } else if (user.role === 'student') {
      rows = db
        .prepare(
          `SELECT l.*, COALESCE(u.attendance_pct, 85) as attendance_pct
           FROM latecomers l LEFT JOIN users u ON l.user_id = u.id
           WHERE l.user_id = ? ORDER BY l.date DESC, l.id DESC`
        )
        .all(user.id);
    } else {
      rows = db
        .prepare(
          `SELECT l.*, COALESCE(u.attendance_pct, 82) as attendance_pct
           FROM latecomers l LEFT JOIN users u ON l.user_id = u.id
           ORDER BY l.date DESC, l.id DESC`
        )
        .all();
    }

    const enriched = (rows as Array<Record<string, unknown>>).map((r) => {
      const pred = predictLatecomerRisk({
        priorLateCount: Number(r.repeat_count || 1),
        avgMinutesLate: Number(r.minutes_late || 15),
        morningFlag: 1,
        commuteKm: 11,
        attendancePct: Number(r.attendance_pct || 82),
        idHoldCount: Number(r.id_card_collected || 0),
      });
      return {
        ...r,
        ml_risk_score: pred.probability,
        ml_risk_tier: pred.riskTier,
      };
    });

    res.json({ latecomers: enriched });
  });

  router.post(
    '/latecomers',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'security', 'hod']),
    (req: AuthedRequest, res) => {
      const { user_id, person_name, role_type, department, arrival_time, minutes_late, id_card_collected, reason, date } =
        req.body as Record<string, unknown>;
      if (!person_name || !department || !arrival_time) {
        res.status(400).json({ error: 'Person name, department, and arrival time are required' });
        return;
      }
      const existingCountRow = db
        .prepare('SELECT COUNT(*) as c FROM latecomers WHERE LOWER(person_name) = LOWER(?)')
        .get(String(person_name).trim()) as { c: number };
      const repeatCount = existingCountRow.c + 1;

      const result = db
        .prepare(
          `INSERT INTO latecomers (user_id, person_name, role_type, department, arrival_time, minutes_late, id_card_collected, id_card_returned, reason, date, logged_by, repeat_count)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
        )
        .run(
          user_id ? Number(user_id) : null,
          String(person_name).trim(),
          role_type === 'staff' ? 'staff' : 'student',
          String(department),
          String(arrival_time),
          Math.max(1, Number(minutes_late || 15)),
          id_card_collected ? 1 : 0,
          String(reason || 'Late arrival at main gate'),
          String(date || new Date().toISOString().slice(0, 10)),
          req.user!.name,
          repeatCount
        );

      if (repeatCount >= 3) {
        pushNotification(
          'hod',
          null,
          `Repeat Latecomer Alert (${String(department)})`,
          `${String(person_name)} has recorded ${repeatCount} late arrivals.`,
          'Latecomer'
        );
      }
      logAudit(req.user!, 'LOG_LATECOMER', 'Latecomer', String(result.lastInsertRowid), `Logged ${person_name} (${minutes_late}m late)`);
      retrainMLFromDatabase();
      res.status(201).json({ id: Number(result.lastInsertRowid), repeat_count: repeatCount });
    }
  );

  router.patch(
    '/latecomers/:id/return-id',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'security', 'hod']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      db.prepare('UPDATE latecomers SET id_card_returned = 1 WHERE id = ?').run(id);
      logAudit(req.user!, 'RETURN_ID_CARD', 'Latecomer', String(id), 'Returned confiscated campus ID card');
      res.json({ ok: true });
    }
  );

  // ==================== MODULE 2: CLASSROOM INFORMATION ====================
  router.get('/classrooms', requireAuth, (_req, res) => {
    const rows = db.prepare('SELECT * FROM classrooms ORDER BY building ASC, room_code ASC').all();
    res.json({ classrooms: rows });
  });

  router.post(
    '/classrooms',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin']),
    (req: AuthedRequest, res) => {
      const { room_code, building, floor, room_type, capacity, facilities, department, status, current_schedule } =
        req.body as Record<string, unknown>;
      if (!room_code || !building || !room_type) {
        res.status(400).json({ error: 'Room code, building, and room type are required' });
        return;
      }
      try {
        const result = db
          .prepare(
            `INSERT INTO classrooms (room_code, building, floor, room_type, capacity, facilities, department, status, current_schedule)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            String(room_code).toUpperCase().trim(),
            String(building).trim(),
            String(floor || '1st Floor'),
            String(room_type),
            Math.max(10, Number(capacity || 60)),
            String(facilities || 'Projector, Whiteboard, WiFi'),
            String(department || 'CSE'),
            String(status || 'Available'),
            String(current_schedule || 'Open for scheduling')
          );
        logAudit(req.user!, 'CREATE_CLASSROOM', 'Classroom', String(result.lastInsertRowid), `Added ${room_code}`);
        res.status(201).json({ id: Number(result.lastInsertRowid) });
      } catch {
        res.status(409).json({ error: 'Room code already exists' });
      }
    }
  );

  router.patch(
    '/classrooms/:id',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const { status, current_schedule, facilities } = req.body as Record<string, string>;
      const existing = db.prepare('SELECT * FROM classrooms WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Classroom not found' });
        return;
      }
      db.prepare('UPDATE classrooms SET status = ?, current_schedule = ?, facilities = ? WHERE id = ?').run(
        status || String(existing.status),
        current_schedule ?? String(existing.current_schedule),
        facilities ?? String(existing.facilities),
        id
      );
      logAudit(req.user!, 'UPDATE_CLASSROOM', 'Classroom', String(id), `Updated room status to ${status || existing.status}`);
      res.json({ ok: true });
    }
  );

  // ==================== MODULE 3: HALL BOOKING ====================
  router.get('/bookings', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    let rows;
    if (user.role === 'faculty' || user.role === 'event_coordinator') {
      rows = db
        .prepare('SELECT * FROM hall_bookings WHERE requested_by_id = ? OR department = ? ORDER BY id DESC')
        .all(user.id, user.department);
    } else if (user.role === 'hod') {
      rows = db.prepare('SELECT * FROM hall_bookings WHERE department = ? ORDER BY id DESC').all(user.department);
    } else {
      rows = db.prepare('SELECT * FROM hall_bookings ORDER BY id DESC').all();
    }
    res.json({ bookings: rows });
  });

  router.post(
    '/bookings',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty', 'event_coordinator']),
    (req: AuthedRequest, res) => {
      const { room_id, purpose, booking_date, start_time, end_time, expected_attendees, notes } =
        req.body as Record<string, unknown>;
      const room = db.prepare('SELECT id, room_code, capacity FROM classrooms WHERE id = ?').get(Number(room_id)) as
        | { id: number; room_code: string; capacity: number }
        | undefined;
      if (!room) {
        res.status(404).json({ error: 'Selected hall or classroom not found' });
        return;
      }
      if (!purpose || !booking_date || !start_time || !end_time) {
        res.status(400).json({ error: 'Purpose, date, start time, and end time are required' });
        return;
      }
      // Conflict check against approved bookings on same date & overlapping time
      const conflict = db
        .prepare(
          `SELECT id FROM hall_bookings
           WHERE room_id = ? AND booking_date = ? AND status IN ('Approved', 'HOD Approved')
           AND NOT (end_time <= ? OR start_time >= ?)`
        )
        .get(room.id, String(booking_date), String(start_time), String(end_time));
      if (conflict) {
        res.status(409).json({ error: `Time slot conflict detected for ${room.room_code} on ${booking_date}` });
        return;
      }

      const initialStatus = req.user!.role === 'campus_admin' || req.user!.role === 'super_admin' ? 'Approved' : 'Pending';
      const result = db
        .prepare(
          `INSERT INTO hall_bookings (room_id, room_code, requested_by_id, requested_by_name, department, purpose, booking_date, start_time, end_time, expected_attendees, status, reviewed_by, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          room.id,
          room.room_code,
          req.user!.id,
          req.user!.name,
          req.user!.department,
          String(purpose).trim(),
          String(booking_date),
          String(start_time),
          String(end_time),
          Math.max(5, Number(expected_attendees || 40)),
          initialStatus,
          initialStatus === 'Approved' ? req.user!.name : null,
          String(notes || ''),
          new Date().toISOString()
        );

      pushNotification(
        'campus_admin',
        null,
        `Hall Booking Request: ${room.room_code}`,
        `${req.user!.name} requested ${room.room_code} on ${String(booking_date)} (${String(start_time)}–${String(end_time)}).`,
        'Hall Booking'
      );
      logAudit(req.user!, 'REQUEST_HALL_BOOKING', 'Hall Booking', String(result.lastInsertRowid), `Requested ${room.room_code}`);
      res.status(201).json({ id: Number(result.lastInsertRowid), status: initialStatus });
    }
  );

  router.patch('/bookings/:id/status', requireAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { status } = req.body as { status: string };
    const existing = db.prepare('SELECT * FROM hall_bookings WHERE id = ?').get(id) as
      | { id: number; requested_by_id: number; room_code: string; status: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }

    const allowedRoles = ['super_admin', 'campus_admin', 'hod'];
    if (status === 'Cancelled' && existing.requested_by_id === req.user!.id) {
      // Requester can cancel their own booking
    } else if (!allowedRoles.includes(req.user!.role)) {
      res.status(403).json({ error: 'Only HOD or Campus Admin can approve/reject bookings' });
      return;
    }

    db.prepare('UPDATE hall_bookings SET status = ?, reviewed_by = ? WHERE id = ?').run(status, req.user!.name, id);
    pushNotification(
      'faculty',
      existing.requested_by_id,
      `Booking ${status}: ${existing.room_code}`,
      `Your hall booking #${id} was marked ${status} by ${req.user!.name}.`,
      'Hall Booking'
    );
    logAudit(req.user!, 'UPDATE_BOOKING_STATUS', 'Hall Booking', String(id), `Set status=${status}`);
    res.json({ ok: true });
  });

  // ==================== MODULE 4: GATE PASS WITH GEO-FENCING ====================
  router.get('/gate-passes', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    let rows;
    if (user.role === 'student') {
      rows = db
        .prepare(
          `SELECT g.*, u.roll_or_emp_id FROM gate_passes g
           LEFT JOIN users u ON g.user_id = u.id
           WHERE g.user_id = ? ORDER BY g.id DESC`
        )
        .all(user.id);
    } else if (user.role === 'hod') {
      rows = db
        .prepare(
          `SELECT g.*, u.roll_or_emp_id FROM gate_passes g
           LEFT JOIN users u ON g.user_id = u.id
           WHERE g.department = ? ORDER BY g.id DESC`
        )
        .all(user.department);
    } else {
      rows = db
        .prepare(
          `SELECT g.*, u.roll_or_emp_id FROM gate_passes g
           LEFT JOIN users u ON g.user_id = u.id
           ORDER BY g.id DESC`
        )
        .all();
    }

    const enriched = await Promise.all(
      (rows as Array<Record<string, unknown>>).map(async (r) => {
        const qrDataUrl = await QRCode.toDataURL(
          JSON.stringify({
            type: 'VISIONCAMPUS_GATE_PASS',
            token: r.qr_token,
            student: r.student_name,
            dept: r.department,
          }),
          { width: 180, margin: 1 }
        );
        return { ...r, qr_data_url: qrDataUrl };
      })
    );
    res.json({ gatePasses: enriched });
  });

  router.post('/gate-passes', requireAuth, (req: AuthedRequest, res) => {
    const { pass_type, reason, departure_time, expected_return } = req.body as Record<string, string>;
    if (!pass_type || !reason || !departure_time || !expected_return) {
      res.status(400).json({ error: 'All gate pass fields are required' });
      return;
    }
    const token = `VC-GP-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const result = db
      .prepare(
        `INSERT INTO gate_passes (user_id, student_name, department, pass_type, reason, departure_time, expected_return, qr_token, status, geofence_verified, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending', 0, ?)`
      )
      .run(
        req.user!.id,
        req.user!.name,
        req.user!.department,
        pass_type,
        reason.trim(),
        departure_time,
        expected_return,
        token,
        new Date().toISOString()
      );
    pushNotification(
      'campus_admin',
      null,
      `New Gate Pass Request: ${req.user!.name}`,
      `${pass_type} pass requested (${departure_time}–${expected_return}).`,
      'Gate Pass'
    );
    logAudit(req.user!, 'APPLY_GATE_PASS', 'Gate Pass', token, `${pass_type}: ${reason}`);
    res.status(201).json({ id: Number(result.lastInsertRowid), qr_token: token });
  });

  router.patch(
    '/gate-passes/:id/decision',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const { status } = req.body as { status: 'Approved' | 'Rejected' };
      const pass = db.prepare('SELECT * FROM gate_passes WHERE id = ?').get(id) as
        | { id: number; user_id: number; qr_token: string }
        | undefined;
      if (!pass) {
        res.status(404).json({ error: 'Gate pass not found' });
        return;
      }
      db.prepare('UPDATE gate_passes SET status = ?, verified_by = ? WHERE id = ?').run(status, req.user!.name, id);
      pushNotification(
        'student',
        pass.user_id,
        `Gate Pass ${status}`,
        `Pass ${pass.qr_token} has been ${status} by ${req.user!.name}.`,
        'Gate Pass'
      );
      logAudit(req.user!, 'DECIDE_GATE_PASS', 'Gate Pass', pass.qr_token, `Marked ${status}`);
      res.json({ ok: true });
    }
  );

  // Security QR + Geo-fencing scan endpoint
  router.post(
    '/gate-passes/scan',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'security']),
    (req: AuthedRequest, res) => {
      const { qr_input, action, lat, lng } = req.body as {
        qr_input: string;
        action: 'verify' | 'exit' | 'return';
        lat?: number;
        lng?: number;
      };
      if (!qr_input) {
        res.status(400).json({ error: 'QR token or payload is required' });
        return;
      }
      let token = qr_input.trim();
      if (token.startsWith('{')) {
        try {
          const parsed = JSON.parse(token) as { token?: string };
          if (parsed.token) token = parsed.token;
        } catch {
          // keep raw token
        }
      }

      const pass = db.prepare('SELECT * FROM gate_passes WHERE qr_token = ?').get(token) as
        | {
            id: number;
            user_id: number;
            student_name: string;
            expected_return: string;
            status: string;
            qr_token: string;
          }
        | undefined;
      if (!pass) {
        res.status(404).json({ error: `No gate pass matched QR token "${token}"` });
        return;
      }

      const settings = getAppSettingsMap();
      const useLat = typeof lat === 'number' && !isNaN(lat) ? lat : settings.geofence_lat;
      const useLng = typeof lng === 'number' && !isNaN(lng) ? lng : settings.geofence_lng;
      const distanceMeters = haversineDistanceMeters(useLat, useLng, settings.geofence_lat, settings.geofence_lng);
      const withinGeofence = distanceMeters <= settings.geofence_radius_m;

      if (action === 'verify') {
        res.json({
          pass,
          distanceMeters,
          withinGeofence,
          radiusMeters: settings.geofence_radius_m,
          validForExit: pass.status === 'Approved',
          validForReturn: pass.status === 'Exited',
        });
        return;
      }

      const timeStr = new Date().toTimeString().slice(0, 5);
      if (action === 'exit') {
        if (pass.status !== 'Approved') {
          res.status(400).json({ error: `Pass must be Approved before recording exit (current: ${pass.status})` });
          return;
        }
        if (!withinGeofence) {
          res.status(400).json({
            error: `Geo-fence check failed: device is ${distanceMeters}m from Main Gate (max ${settings.geofence_radius_m}m).`,
          });
          return;
        }
        db.prepare(
          `UPDATE gate_passes SET status = 'Exited', actual_exit_time = ?, exit_lat = ?, exit_lng = ?, geofence_verified = 1, verified_by = ? WHERE id = ?`
        ).run(timeStr, useLat, useLng, req.user!.name, pass.id);
        logAudit(req.user!, 'GATE_EXIT_SCANNED', 'Gate Pass', pass.qr_token, `Exit logged at ${timeStr} (${distanceMeters}m)`);
        res.json({ ok: true, newStatus: 'Exited', distanceMeters, timeStr });
        return;
      }

      if (action === 'return') {
        if (pass.status !== 'Exited') {
          res.status(400).json({ error: `Pass must be in Exited state to record return (current: ${pass.status})` });
          return;
        }
        const isLate = timeStr > pass.expected_return;
        const newStatus = isLate ? 'Late Return' : 'Returned';
        db.prepare(
          `UPDATE gate_passes SET status = ?, actual_return_time = ?, return_lat = ?, return_lng = ?, geofence_verified = ?, verified_by = ? WHERE id = ?`
        ).run(newStatus, timeStr, useLat, useLng, withinGeofence ? 1 : 0, req.user!.name, pass.id);

        if (isLate) {
          pushNotification(
            'security',
            null,
            `Late Return: ${pass.student_name}`,
            `Returned at ${timeStr} (expected ${pass.expected_return}) on pass ${pass.qr_token}.`,
            'Gate Pass'
          );
        }
        logAudit(req.user!, 'GATE_RETURN_SCANNED', 'Gate Pass', pass.qr_token, `Return logged at ${timeStr} -> ${newStatus}`);
        res.json({ ok: true, newStatus, distanceMeters, timeStr });
      }
    }
  );

  // ==================== MODULE 5: COLLEGE EVENT MANAGEMENT ====================
  router.get('/events', requireAuth, async (_req, res) => {
    const events = db
      .prepare(
        `SELECT e.*,
          (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id) as registered_count,
          (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id AND r.checked_in = 1) as checked_in_count
         FROM events e ORDER BY e.event_date ASC, e.id DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const enriched = await Promise.all(
      events.map(async (ev) => {
        const forecast = predictEventTurnout(
          String(ev.category),
          Number(ev.max_participants),
          String(ev.event_date)
        );
        const attendanceQrUrl = await QRCode.toDataURL(
          JSON.stringify({ type: 'VISIONCAMPUS_EVENT_CHECKIN', eventId: ev.id, secret: ev.attendance_qr_secret }),
          { width: 170, margin: 1 }
        );
        return {
          ...ev,
          ml_predicted_turnout: forecast.predictedAttendance,
          attendance_qr_url: attendanceQrUrl,
        };
      })
    );
    res.json({ events: enriched });
  });

  router.post(
    '/events',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'event_coordinator', 'faculty']),
    (req: AuthedRequest, res) => {
      const {
        title,
        category,
        department,
        description,
        event_date,
        start_time,
        end_time,
        venue_room,
        max_participants,
        registration_type,
      } = req.body as Record<string, unknown>;
      if (!title || !category || !event_date || !venue_room) {
        res.status(400).json({ error: 'Title, category, date, and venue are required' });
        return;
      }
      const bannerMap: Record<string, string> = {
        Technical: '/src/assets/images/event_tech_symposium_1796705170441.jpg',
        Cultural: '/src/assets/images/event_cultural_fest_1796705169056.jpg',
      };
      const bannerUrl = bannerMap[String(category)] || '/src/assets/images/campus_quad_banner_1796705168903.jpg';
      const secret = `VC-EVT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const status = req.user!.role === 'super_admin' || req.user!.role === 'campus_admin' ? 'Approved' : 'Pending HOD';

      const result = db
        .prepare(
          `INSERT INTO events (title, category, department, description, event_date, start_time, end_time, venue_room, coordinator_id, coordinator_name, max_participants, registration_type, status, attendance_qr_secret, banner_url, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          String(title).trim(),
          String(category),
          String(department || req.user!.department),
          String(description || 'Official campus event.'),
          String(event_date),
          String(start_time || '10:00'),
          String(end_time || '16:00'),
          String(venue_room),
          req.user!.id,
          req.user!.name,
          Math.max(20, Number(max_participants || 150)),
          String(registration_type || 'Both'),
          status,
          secret,
          bannerUrl,
          new Date().toISOString()
        );
      pushNotification('hod', null, `Event Approval Needed: ${String(title)}`, `Submitted by ${req.user!.name}.`, 'Events');
      logAudit(req.user!, 'CREATE_EVENT', 'Events', String(result.lastInsertRowid), `Created event "${title}"`);
      retrainMLFromDatabase();
      res.status(201).json({ id: Number(result.lastInsertRowid), status });
    }
  );

  router.patch(
    '/events/:id/status',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'event_coordinator']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const { status } = req.body as { status: string };
      db.prepare('UPDATE events SET status = ? WHERE id = ?').run(status, id);
      logAudit(req.user!, 'UPDATE_EVENT_STATUS', 'Events', String(id), `Set event status=${status}`);
      res.json({ ok: true });
    }
  );

  router.get('/event-registrations', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    let rows;
    if (user.role === 'student') {
      rows = db
        .prepare(
          `SELECT r.*, e.title as event_title, e.event_date, e.venue_room
           FROM event_registrations r
           JOIN events e ON r.event_id = e.id
           WHERE r.user_id = ? ORDER BY r.id DESC`
        )
        .all(user.id);
    } else {
      rows = db
        .prepare(
          `SELECT r.*, e.title as event_title, e.event_date, e.venue_room
           FROM event_registrations r
           JOIN events e ON r.event_id = e.id
           ORDER BY r.id DESC`
        )
        .all();
    }

    const enriched = await Promise.all(
      (rows as Array<Record<string, unknown>>).map(async (r) => {
        const qrDataUrl = await QRCode.toDataURL(
          JSON.stringify({
            type: 'VISIONCAMPUS_EVENT_PASS',
            regCode: r.registration_qr,
            participant: r.participant_name,
            eventId: r.event_id,
          }),
          { width: 160, margin: 1 }
        );
        return { ...r, qr_data_url: qrDataUrl };
      })
    );
    res.json({ registrations: enriched });
  });

  router.post('/events/:id/register', requireAuth, (req: AuthedRequest, res) => {
    const eventId = Number(req.params.id);
    const { participant_name, team_name, department, user_id } = req.body as Record<string, unknown>;
    const ev = db.prepare('SELECT id, title FROM events WHERE id = ?').get(eventId) as { id: number; title: string } | undefined;
    if (!ev) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    const targetUserId = user_id ? Number(user_id) : req.user!.id;
    const pName = String(participant_name || req.user!.name);
    const pDept = String(department || req.user!.department);

    const existing = db
      .prepare('SELECT id FROM event_registrations WHERE event_id = ? AND user_id = ? AND LOWER(participant_name) = LOWER(?)')
      .get(eventId, targetUserId, pName);
    if (existing) {
      res.status(409).json({ error: 'Participant is already registered for this event' });
      return;
    }

    const qrCode = `VC-REG-${eventId}-${targetUserId}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const result = db
      .prepare(
        `INSERT INTO event_registrations (event_id, user_id, participant_name, team_name, department, registration_qr, checked_in, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(eventId, targetUserId, pName, String(team_name || ''), pDept, qrCode, new Date().toISOString());

    logAudit(req.user!, 'EVENT_REGISTER', 'Events', qrCode, `Registered ${pName} for ${ev.title}`);
    res.status(201).json({ id: Number(result.lastInsertRowid), registration_qr: qrCode });
  });

  router.post(
    '/event-registrations/checkin',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'event_coordinator']),
    (req: AuthedRequest, res) => {
      const { registration_qr } = req.body as { registration_qr: string };
      let code = (registration_qr || '').trim();
      if (code.startsWith('{')) {
        try {
          const parsed = JSON.parse(code) as { regCode?: string };
          if (parsed.regCode) code = parsed.regCode;
        } catch {
          // keep raw
        }
      }
      const reg = db.prepare('SELECT * FROM event_registrations WHERE registration_qr = ?').get(code) as
        | { id: number; participant_name: string; certificate_code: string | null }
        | undefined;
      if (!reg) {
        res.status(404).json({ error: `Registration QR "${code}" not found` });
        return;
      }
      const certCode = reg.certificate_code || `CERT-VC-${new Date().getFullYear()}-${String(reg.id).padStart(4, '0')}`;
      db.prepare('UPDATE event_registrations SET checked_in = 1, checked_in_at = ?, certificate_code = ? WHERE id = ?').run(
        new Date().toISOString(),
        certCode,
        reg.id
      );
      logAudit(req.user!, 'EVENT_CHECKIN', 'Events', code, `Checked in ${reg.participant_name} & issued ${certCode}`);
      res.json({ ok: true, certificate_code: certCode, participant_name: reg.participant_name });
    }
  );

  router.post('/event-registrations/:id/feedback', requireAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { rating, comment } = req.body as { rating: number; comment: string };
    const reg = db.prepare('SELECT id, certificate_code FROM event_registrations WHERE id = ?').get(id) as
      | { id: number; certificate_code: string | null }
      | undefined;
    if (!reg) {
      res.status(404).json({ error: 'Registration not found' });
      return;
    }
    const certCode = reg.certificate_code || `CERT-VC-${new Date().getFullYear()}-${String(reg.id).padStart(4, '0')}`;
    db.prepare('UPDATE event_registrations SET feedback_rating = ?, feedback_comment = ?, certificate_code = ? WHERE id = ?').run(
      Math.min(5, Math.max(1, Number(rating || 5))),
      String(comment || ''),
      certCode,
      id
    );
    res.json({ ok: true, certificate_code: certCode });
  });

  // ==================== MODULE 6: COMPLAINT MANAGEMENT (WITH ML TRIAGE) ====================
  router.get('/complaints', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    let rows;
    if (user.role === 'maintenance') {
      rows = db
        .prepare('SELECT * FROM complaints WHERE assigned_to_id = ? OR status = ? ORDER BY id DESC')
        .all(user.id, 'Open');
    } else if (user.role === 'student') {
      rows = db.prepare('SELECT * FROM complaints WHERE reporter_id = ? ORDER BY id DESC').all(user.id);
    } else if (user.role === 'hod') {
      rows = db.prepare('SELECT * FROM complaints WHERE department = ? ORDER BY id DESC').all(user.department);
    } else {
      rows = db.prepare('SELECT * FROM complaints ORDER BY id DESC').all();
    }

    const enriched = (rows as Array<Record<string, unknown>>).map((c) => {
      const triage = predictComplaintTriage(
        String(c.title),
        String(c.description),
        String(c.category),
        String(c.location_room)
      );
      return {
        ...c,
        ml_est_hours: triage.estimatedHours,
      };
    });
    res.json({ complaints: enriched });
  });

  router.post('/complaints', requireAuth, (req: AuthedRequest, res) => {
    const { category, location_room, title, description, priority, photo_url } = req.body as Record<string, string>;
    if (!category || !location_room || !title || !description) {
      res.status(400).json({ error: 'Category, room/location, title, and description are required' });
      return;
    }

    const triage = predictComplaintTriage(title, description, category, location_room);
    const settings = getAppSettingsMap();
    const finalPriority = priority || (settings.ml_auto_triage ? triage.predictedPriority : 'Medium');

    // Validate photo_url safely (allow relative /src/assets or data:image/jpeg;base64 / png)
    let safePhoto: string | null = null;
    if (photo_url && (photo_url.startsWith('/src/assets/') || /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(photo_url))) {
      safePhoto = photo_url;
    }

    const result = db
      .prepare(
        `INSERT INTO complaints (reporter_id, reporter_name, department, category, location_room, title, description, priority, ml_predicted_priority, ml_confidence, photo_url, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Open', ?)`
      )
      .run(
        req.user!.id,
        req.user!.name,
        req.user!.department,
        category,
        location_room.trim(),
        title.trim(),
        description.trim(),
        finalPriority,
        triage.predictedPriority,
        triage.confidence,
        safePhoto,
        new Date().toISOString()
      );

    pushNotification(
      'campus_admin',
      null,
      `New ${finalPriority} Complaint: ${location_room}`,
      `${title} (ML confidence: ${triage.confidence}%)`,
      'Complaints'
    );
    logAudit(req.user!, 'SUBMIT_COMPLAINT', 'Complaints', String(result.lastInsertRowid), `Priority=${finalPriority}, ML=${triage.predictedPriority}`);
    retrainMLFromDatabase();
    res.status(201).json({
      id: Number(result.lastInsertRowid),
      ml_predicted_priority: triage.predictedPriority,
      ml_confidence: triage.confidence,
      ml_est_hours: triage.estimatedHours,
    });
  });

  router.patch(
    '/complaints/:id',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'maintenance']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const { status, priority, assigned_to_id, resolution_remarks, completion_photo_url } = req.body as Record<string, unknown>;
      const existing = db.prepare('SELECT * FROM complaints WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Complaint not found' });
        return;
      }

      let assignedName = existing.assigned_to_name as string | null;
      let assignedId = existing.assigned_to_id as number | null;
      if (assigned_to_id) {
        const tech = db.prepare('SELECT id, name FROM users WHERE id = ?').get(Number(assigned_to_id)) as
          | { id: number; name: string }
          | undefined;
        if (tech) {
          assignedId = tech.id;
          assignedName = tech.name;
        }
      }

      let safeCompletionPhoto = existing.completion_photo_url as string | null;
      if (
        typeof completion_photo_url === 'string' &&
        (completion_photo_url.startsWith('/src/assets/') || /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(completion_photo_url))
      ) {
        safeCompletionPhoto = completion_photo_url;
      }

      const nextStatus = String(status || (assigned_to_id && existing.status === 'Open' ? 'Assigned' : existing.status));
      const resolvedAt =
        nextStatus === 'Resolved' || nextStatus === 'Closed' ? String(existing.resolved_at || new Date().toISOString()) : null;

      db.prepare(
        `UPDATE complaints
         SET status = ?, priority = ?, assigned_to_id = ?, assigned_to_name = ?, resolution_remarks = ?, completion_photo_url = ?, resolved_at = ?
         WHERE id = ?`
      ).run(
        nextStatus,
        String(priority || existing.priority),
        assignedId,
        assignedName,
        resolution_remarks !== undefined ? String(resolution_remarks) : (existing.resolution_remarks as string | null),
        safeCompletionPhoto,
        resolvedAt,
        id
      );

      pushNotification(
        'student',
        Number(existing.reporter_id),
        `Complaint #${id} Updated: ${nextStatus}`,
        `${String(existing.title)} is now ${nextStatus}.`,
        'Complaints'
      );
      logAudit(req.user!, 'UPDATE_COMPLAINT', 'Complaints', String(id), `Status=${nextStatus}, Assignee=${assignedName || 'Unassigned'}`);
      res.json({ ok: true });
    }
  );

  // ==================== ML TRAINING & TESTING ENDPOINTS ====================
  router.get('/ml/summary', requireAuth, (_req, res) => {
    res.json({ models: getModelSummaries() });
  });

  router.get('/ml/evaluate', requireAuth, (_req, res) => {
    res.json(runModelEvaluationSuite());
  });

  router.post(
    '/ml/retrain',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'maintenance', 'event_coordinator']),
    (req: AuthedRequest, res) => {
      const summaries = retrainMLFromDatabase();
      logAudit(req.user!, 'RETRAIN_ML_MODELS', 'ML Engine', 'ALL', 'Retrained all 3 supervised models on live SQLite records');
      res.json({ models: summaries });
    }
  );

  router.post('/ml/predict/latecomer', requireAuth, (req, res) => {
    const body = req.body as Record<string, number>;
    const prediction = predictLatecomerRisk({
      priorLateCount: Number(body.priorLateCount ?? 2),
      avgMinutesLate: Number(body.avgMinutesLate ?? 20),
      morningFlag: Number(body.morningFlag ?? 1),
      commuteKm: Number(body.commuteKm ?? 10),
      attendancePct: Number(body.attendancePct ?? 82),
      idHoldCount: Number(body.idHoldCount ?? 1),
    });
    res.json({ prediction });
  });

  router.post('/ml/predict/complaint', requireAuth, (req, res) => {
    const { title, description, category, room } = req.body as Record<string, string>;
    const prediction = predictComplaintTriage(
      title || '',
      description || '',
      category || 'Electrical',
      room || 'Classroom'
    );
    res.json({ prediction });
  });

  router.post('/ml/predict/event', requireAuth, (req, res) => {
    const { category, maxParticipants, eventDate } = req.body as {
      category: string;
      maxParticipants: number;
      eventDate: string;
    };
    const prediction = predictEventTurnout(
      category || 'Technical',
      Number(maxParticipants || 150),
      eventDate || new Date().toISOString().slice(0, 10)
    );
    res.json({ prediction });
  });

  // ==================== AUDIT LOGS, REPORTS & SETTINGS ====================
  router.get('/audit-logs', requireAuth, requireRoles(['super_admin', 'campus_admin', 'hod']), (_req, res) => {
    const rows = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100').all();
    res.json({ logs: rows });
  });

  router.get('/settings', requireAuth, (_req, res) => {
    res.json({ settings: getAppSettingsMap() });
  });

  router.put('/settings', requireAuth, requireRoles(['super_admin']), (req: AuthedRequest, res) => {
    const body = req.body as Record<string, string | number | boolean>;
    const now = new Date().toISOString();
    const upsert = db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );
    const allowedKeys = ['campus_name', 'geofence_lat', 'geofence_lng', 'geofence_radius_m', 'latecomer_cutoff_time', 'ml_auto_triage'];
    for (const k of allowedKeys) {
      if (body[k] !== undefined) upsert.run(k, String(body[k]), now);
    }
    logAudit(req.user!, 'UPDATE_SETTINGS', 'Settings', 'GLOBAL', 'Updated Visioncampus settings & geo-fence bounds');
    res.json({ settings: getAppSettingsMap() });
  });

  // Super Admin only: Export organized codebase (frontend, backend, ml_training, ml_testing, database) + trained datasets as ZIP
  router.get(
    '/export/bundle.zip',
    requireAuth,
    requireRoles(['super_admin']),
    async (req: AuthedRequest, res) => {
      try {
        const rootDir = path.resolve(process.cwd());
        const pyProjectRoot = path.resolve(rootDir, 'visioncampus_fastapi');
        const zip = new JSZip();
        const bundleRoot = zip.folder('visioncampus-project');

        const toCsv = (headers: string[], rows: Array<Array<string | number | boolean | null | undefined>>) => {
          const esc = (v: string | number | boolean | null | undefined) => {
            const s = String(v ?? '');
            return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
          };
          return [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
        };

        // 1. Add all clean files from visioncampus_fastapi (frontend/, backend/, ml_training/, ml_testing/, database/, deployment files)
        const walkDir = (dir: string) => {
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const entry of entries) {
            if (entry.name === '__pycache__' || entry.name.endsWith('.pyc') || entry.name.endsWith('.db')) continue;
            const abs = path.resolve(dir, entry.name);
            if (!abs.startsWith(pyProjectRoot + path.sep)) continue;
            if (entry.isDirectory()) {
              walkDir(abs);
            } else if (entry.isFile()) {
              const rel = path.relative(pyProjectRoot, abs).replace(/\\/g, '/');
              bundleRoot?.file(rel, fs.readFileSync(abs));
            }
          }
        };
        if (fs.existsSync(pyProjectRoot)) {
          walkDir(pyProjectRoot);
        }

        // 2. Add exact trained model datasets into ml_training/datasets/ & weights/metrics into ml_testing/
        const bundle = getTrainingDatasets();
        bundleRoot?.file(
          'ml_training/datasets/latecomer_training_dataset.csv',
          toCsv(
            ['priorLateCount', 'avgMinutesLate', 'morningFlag', 'commuteKm', 'attendancePct', 'idHoldCount', 'isRepeatRisk'],
            bundle.latecomerDataset.map((r) => [
              r.priorLateCount,
              r.avgMinutesLate,
              r.morningFlag,
              r.commuteKm,
              r.attendancePct,
              r.idHoldCount,
              r.isRepeatRisk,
            ])
          )
        );
        bundleRoot?.file(
          'ml_training/datasets/complaint_triage_training_dataset.csv',
          toCsv(
            ['category', 'room', 'priority', 'resolutionHours', 'text'],
            bundle.complaintDataset.map((r) => [r.category, r.room, r.priority, r.resolutionHours, r.text])
          )
        );
        bundleRoot?.file(
          'ml_training/datasets/event_turnout_training_dataset.csv',
          toCsv(
            ['category', 'maxParticipants', 'deptShare', 'isWeekend', 'actualAttendance'],
            bundle.eventDataset.map((r) => [
              r.category,
              r.maxParticipants,
              r.deptShare,
              r.isWeekend,
              r.actualAttendance,
            ])
          )
        );
        bundleRoot?.file(
          'ml_testing/trained_model_weights_and_metrics.json',
          JSON.stringify(
            {
              generatedAt: bundle.generatedAt,
              modelParameters: bundle.modelParameters,
              summaries: bundle.summaries,
            },
            null,
            2
          )
        );

        const archiveBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
        logAudit(req.user!, 'EXPORT_BUNDLE', 'Export', 'ZIP', 'Downloaded organized 5-module codebase & training datasets ZIP');
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', 'attachment; filename="visioncampus_code_and_datasets.zip"');
        res.send(archiveBuffer);
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate ZIP bundle' });
      }
    }
  );

  return router;
}
