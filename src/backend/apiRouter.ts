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

const qrDataUrlCache = new Map<string, string>();
async function getCachedQrDataUrl(text: string, width = 160): Promise<string> {
  const key = `${width}:${text}`;
  const cached = qrDataUrlCache.get(key);
  if (cached) return cached;
  const url = await QRCode.toDataURL(text, { width, margin: 1 });
  if (qrDataUrlCache.size > 400) {
    qrDataUrlCache.clear();
  }
  qrDataUrlCache.set(key, url);
  return url;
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

  // Single batched workspace synchronization endpoint (eliminates 22 parallel round-trips on Vercel & local)
  router.get('/workspace/bootstrap', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    const role = user.role;
    const dept = user.department;
    const todayDate = new Date().toISOString().slice(0, 10);
    const settings = getAppSettingsMap();

    const totalStudents = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'student' AND status = 'active'").get() as { c: number }).c;
    const totalStaff = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role != 'student' AND status = 'active'").get() as { c: number }).c;
    const totalDepts = (db.prepare('SELECT COUNT(*) as c FROM departments').get() as { c: number }).c;
    const activePasses = (db.prepare("SELECT COUNT(*) as c FROM gate_passes WHERE status IN ('Pending', 'Approved', 'Exited', 'Late Return')").get() as { c: number }).c;
    const openComplaints = (db.prepare("SELECT COUNT(*) as c FROM complaints WHERE status IN ('Open', 'Assigned', 'In Progress')").get() as { c: number }).c;
    const todayLatecomers = (db.prepare('SELECT COUNT(*) as c FROM latecomers WHERE date = ?').get(todayDate) as { c: number }).c;
    const upcomingEvents = (db.prepare("SELECT COUNT(*) as c FROM events WHERE status IN ('Approved', 'Pending HOD', 'Pending Admin')").get() as { c: number }).c;
    const pendingBookings = (db.prepare("SELECT COUNT(*) as c FROM hall_bookings WHERE status IN ('Pending', 'HOD Approved')").get() as { c: number }).c;

    const notifications = db
      .prepare(
        `SELECT * FROM notifications
         WHERE target_user_id = ? OR target_role = ? OR target_role = 'all'
         ORDER BY id DESC LIMIT 18`
      )
      .all(user.id, role);

    const users =
      role === 'hod' || role === 'faculty'
        ? db
            .prepare(
              `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, created_at
               FROM users WHERE department = ? OR role IN ('campus_admin', 'super_admin') ORDER BY id ASC`
            )
            .all(dept)
        : role === 'student'
        ? db
            .prepare(
              `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, created_at
               FROM users WHERE id = ?`
            )
            .all(user.id)
        : db
            .prepare(
              `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, created_at
               FROM users ORDER BY id ASC`
            )
            .all();

    const departments = db
      .prepare(
        `SELECT d.*, u.name as hod_name
         FROM departments d
         LEFT JOIN users u ON d.hod_user_id = u.id
         ORDER BY d.code ASC`
      )
      .all();

    const lateRows =
      role === 'hod'
        ? db
            .prepare(
              `SELECT l.*, COALESCE(u.attendance_pct, 82) as attendance_pct
               FROM latecomers l LEFT JOIN users u ON l.user_id = u.id
               WHERE l.department = ? ORDER BY l.date DESC, l.id DESC`
            )
            .all(dept)
        : role === 'student'
        ? db
            .prepare(
              `SELECT l.*, COALESCE(u.attendance_pct, 85) as attendance_pct
               FROM latecomers l LEFT JOIN users u ON l.user_id = u.id
               WHERE l.user_id = ? ORDER BY l.date DESC, l.id DESC`
            )
            .all(user.id)
        : db
            .prepare(
              `SELECT l.*, COALESCE(u.attendance_pct, 82) as attendance_pct
               FROM latecomers l LEFT JOIN users u ON l.user_id = u.id
               ORDER BY l.date DESC, l.id DESC`
            )
            .all();

    const latecomers = (lateRows as Array<Record<string, unknown>>).map((r) => {
      const pred = predictLatecomerRisk({
        priorLateCount: Number(r.repeat_count || 1),
        avgMinutesLate: Number(r.minutes_late || 15),
        morningFlag: 1,
        commuteKm: 11,
        attendancePct: Number(r.attendance_pct || 82),
        idHoldCount: Number(r.id_card_collected || 0),
      });
      return { ...r, ml_risk_score: pred.probability, ml_risk_tier: pred.riskTier };
    });

    const classrooms = db.prepare('SELECT * FROM classrooms ORDER BY building ASC, room_code ASC').all();

    const bookings =
      role === 'faculty' || role === 'event_coordinator'
        ? db.prepare('SELECT * FROM hall_bookings WHERE requested_by_id = ? OR department = ? ORDER BY id DESC').all(user.id, dept)
        : role === 'hod'
        ? db.prepare('SELECT * FROM hall_bookings WHERE department = ? ORDER BY id DESC').all(dept)
        : db.prepare('SELECT * FROM hall_bookings ORDER BY id DESC').all();

    const gpRows =
      role === 'student'
        ? db
            .prepare(
              `SELECT g.*, u.roll_or_emp_id FROM gate_passes g
               LEFT JOIN users u ON g.user_id = u.id
               WHERE g.user_id = ? ORDER BY g.id DESC`
            )
            .all(user.id)
        : role === 'hod'
        ? db
            .prepare(
              `SELECT g.*, u.roll_or_emp_id FROM gate_passes g
               LEFT JOIN users u ON g.user_id = u.id
               WHERE g.department = ? ORDER BY g.id DESC`
            )
            .all(dept)
        : db
            .prepare(
              `SELECT g.*, u.roll_or_emp_id FROM gate_passes g
               LEFT JOIN users u ON g.user_id = u.id
               ORDER BY g.id DESC`
            )
            .all();

    const gatePasses = await Promise.all(
      (gpRows as Array<Record<string, unknown>>).map(async (r) => ({
        ...r,
        qr_data_url: await getCachedQrDataUrl(
          JSON.stringify({
            type: 'VISIONCAMPUS_GATE_PASS',
            token: r.qr_token,
            student: r.student_name,
            dept: r.department,
          }),
          180
        ),
      }))
    );

    const evRows = db
      .prepare(
        `SELECT e.*,
          (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id) as registered_count,
          (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id AND r.checked_in = 1) as checked_in_count
         FROM events e ORDER BY e.event_date ASC, e.id DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const events = await Promise.all(
      evRows.map(async (ev) => {
        const forecast = predictEventTurnout(String(ev.category), Number(ev.max_participants), String(ev.event_date));
        return {
          ...ev,
          ml_predicted_turnout: forecast.predictedAttendance,
          attendance_qr_url: await getCachedQrDataUrl(
            JSON.stringify({ type: 'VISIONCAMPUS_EVENT_CHECKIN', eventId: ev.id, secret: ev.attendance_qr_secret }),
            170
          ),
        };
      })
    );

    const regRows =
      role === 'student'
        ? db
            .prepare(
              `SELECT r.*, e.title as event_title, e.event_date, e.venue_room
               FROM event_registrations r
               JOIN events e ON r.event_id = e.id
               WHERE r.user_id = ? ORDER BY r.id DESC`
            )
            .all(user.id)
        : db
            .prepare(
              `SELECT r.*, e.title as event_title, e.event_date, e.venue_room
               FROM event_registrations r
               JOIN events e ON r.event_id = e.id
               ORDER BY r.id DESC`
            )
            .all();

    const registrations = await Promise.all(
      (regRows as Array<Record<string, unknown>>).map(async (r) => ({
        ...r,
        qr_data_url: await getCachedQrDataUrl(
          JSON.stringify({
            type: 'VISIONCAMPUS_EVENT_PASS',
            regCode: r.registration_qr,
            participant: r.participant_name,
            eventId: r.event_id,
          }),
          160
        ),
      }))
    );

    const compRows =
      role === 'maintenance'
        ? db.prepare('SELECT * FROM complaints WHERE assigned_to_id = ? OR status = ? ORDER BY id DESC').all(user.id, 'Open')
        : role === 'student'
        ? db.prepare('SELECT * FROM complaints WHERE reporter_id = ? ORDER BY id DESC').all(user.id)
        : role === 'hod'
        ? db.prepare('SELECT * FROM complaints WHERE department = ? ORDER BY id DESC').all(dept)
        : db.prepare('SELECT * FROM complaints ORDER BY id DESC').all();

    const complaints = (compRows as Array<Record<string, unknown>>).map((c) => {
      const triage = predictComplaintTriage(String(c.title), String(c.description), String(c.category), String(c.location_room));
      return { ...c, ml_est_hours: triage.estimatedHours };
    });

    const canteenMenu = db.prepare('SELECT * FROM canteen_menu ORDER BY category ASC, name ASC').all();
    const rawOrders =
      role === 'super_admin' || role === 'campus_admin'
        ? (db.prepare('SELECT * FROM canteen_orders ORDER BY id DESC LIMIT 50').all() as Array<Record<string, unknown>>)
        : (db.prepare('SELECT * FROM canteen_orders WHERE user_id = ? ORDER BY id DESC LIMIT 30').all(user.id) as Array<Record<string, unknown>>);
    const canteenOrders = rawOrders.map((r) => {
      let items = [];
      try {
        items = JSON.parse(String(r.items_json || '[]'));
      } catch {
        items = [];
      }
      const { items_json: _omit, ...rest } = r;
      return { ...rest, items };
    });

    const feedbackEntries =
      role === 'super_admin' || role === 'campus_admin'
        ? db.prepare('SELECT * FROM feedback_entries ORDER BY id DESC').all()
        : role === 'hod' || role === 'faculty'
        ? db.prepare('SELECT * FROM feedback_entries WHERE department = ? OR user_id = ? ORDER BY id DESC').all(dept, user.id)
        : db.prepare('SELECT * FROM feedback_entries WHERE user_id = ? ORDER BY id DESC').all(user.id);

    const calendarDays = db.prepare('SELECT * FROM academic_calendar_days ORDER BY event_date ASC, id ASC').all();

    const canHallTickets = ['super_admin', 'campus_admin', 'hod', 'faculty', 'student', 'security'].includes(role);
    const htRows = canHallTickets
      ? role === 'student'
        ? (db.prepare('SELECT * FROM hall_tickets WHERE user_id = ? ORDER BY id DESC').all(user.id) as Array<Record<string, unknown>>)
        : role === 'hod' || role === 'faculty'
        ? (db.prepare('SELECT * FROM hall_tickets WHERE department = ? ORDER BY id DESC').all(dept) as Array<Record<string, unknown>>)
        : (db.prepare('SELECT * FROM hall_tickets ORDER BY id DESC').all() as Array<Record<string, unknown>>)
      : [];

    const hallTickets = await Promise.all(
      htRows.map(async (r) => {
        let subjects = [];
        try {
          subjects = JSON.parse(String(r.subjects_json || '[]'));
        } catch {
          subjects = [];
        }
        const qr_data_url = await getCachedQrDataUrl(String(r.qr_token), 160);
        const { subjects_json: _omit, ...rest } = r;
        return { ...rest, subjects, qr_data_url };
      })
    );

    const canAcademicServices = ['super_admin', 'campus_admin', 'hod', 'faculty', 'student'].includes(role);
    const libraryBooks = canAcademicServices ? db.prepare('SELECT * FROM library_books ORDER BY title ASC').all() : [];
    const libraryIssues = canAcademicServices
      ? (role === 'student'
          ? (db.prepare('SELECT * FROM library_issues WHERE user_id = ? ORDER BY id DESC').all(user.id) as Array<Record<string, unknown>>)
          : (db.prepare('SELECT * FROM library_issues ORDER BY id DESC').all() as Array<Record<string, unknown>>)
        ).map((row) => ({
          ...row,
          status: row.status === 'Issued' && String(row.due_date) < todayDate ? 'Overdue' : row.status,
        }))
      : [];

    const examResults = canAcademicServices
      ? role === 'student'
        ? db.prepare('SELECT * FROM exam_results WHERE user_id = ? ORDER BY semester DESC, subject_code ASC').all(user.id)
        : role === 'hod' || role === 'faculty'
        ? db.prepare('SELECT * FROM exam_results WHERE department = ? ORDER BY semester DESC, student_name ASC, subject_code ASC').all(dept)
        : db.prepare('SELECT * FROM exam_results ORDER BY semester DESC, student_name ASC, subject_code ASC').all()
      : [];

    const fees = canAcademicServices
      ? role === 'student'
        ? db.prepare('SELECT * FROM fee_records WHERE user_id = ? ORDER BY status ASC, due_date ASC').all(user.id)
        : role === 'hod' || role === 'faculty'
        ? db.prepare('SELECT * FROM fee_records WHERE department = ? ORDER BY status ASC, due_date ASC').all(dept)
        : db.prepare('SELECT * FROM fee_records ORDER BY status ASC, due_date ASC').all()
      : [];

    const placement = canAcademicServices
      ? (() => {
          const isStudent = role === 'student';
          const drives = db.prepare('SELECT * FROM placement_drives ORDER BY drive_date ASC').all();
          const applications = isStudent
            ? db.prepare('SELECT * FROM placement_applications WHERE user_id = ? ORDER BY id DESC').all(user.id)
            : db.prepare('SELECT * FROM placement_applications ORDER BY id DESC').all();
          const tasks = db.prepare('SELECT * FROM training_tasks ORDER BY due_date ASC').all();
          const submissions = isStudent
            ? db.prepare('SELECT * FROM training_submissions WHERE user_id = ? ORDER BY id DESC').all(user.id)
            : db.prepare('SELECT * FROM training_submissions ORDER BY id DESC').all();
          const rawQ = db.prepare('SELECT * FROM aptitude_questions ORDER BY id ASC').all() as Array<Record<string, unknown>>;
          const questions = rawQ.map((q) => {
            let options: string[] = [];
            try {
              options = JSON.parse(String(q.options_json || '[]'));
            } catch {
              options = [];
            }
            return {
              id: q.id,
              topic: q.topic,
              difficulty: q.difficulty,
              question_text: q.question_text,
              options,
              ...(isStudent ? {} : { correct_index: q.correct_index, explanation: q.explanation }),
            };
          });
          const attempts = isStudent
            ? db.prepare('SELECT * FROM mock_test_attempts WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(user.id)
            : db.prepare('SELECT * FROM mock_test_attempts ORDER BY id DESC LIMIT 40').all();
          return { drives, applications, tasks, submissions, questions, attempts };
        })()
      : { drives: [], applications: [], tasks: [], submissions: [], questions: [], attempts: [] };

    const syllabusUnits = canAcademicServices
      ? role === 'student' || role === 'hod' || role === 'faculty'
        ? db.prepare('SELECT * FROM syllabus_units WHERE department = ? ORDER BY subject_code ASC, unit_number ASC').all(dept)
        : db.prepare('SELECT * FROM syllabus_units ORDER BY department ASC, subject_code ASC, unit_number ASC').all()
      : [];

    const auditLogs = ['super_admin', 'campus_admin', 'hod'].includes(role)
      ? db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100').all()
      : [];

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
      users,
      departments,
      latecomers,
      classrooms,
      bookings,
      gatePasses,
      events,
      registrations,
      complaints,
      canteenMenu,
      canteenOrders,
      feedbackEntries,
      calendarDays,
      hallTickets,
      libraryBooks,
      libraryIssues,
      examResults,
      fees,
      placement,
      syllabusUnits,
      auditLogs,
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
      const newId = Number(result.lastInsertRowid);
      const createdUser = db
        .prepare(
          `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, created_at
           FROM users WHERE id = ?`
        )
        .get(newId);
      logAudit(req.user!, 'CREATE_USER', 'Users', String(newId), `Created ${role} account for ${email}`);
      res.status(201).json({ id: newId, user: createdUser });
    } catch {
      res.status(409).json({ error: 'An account with this email already exists' });
    }
  });

  router.patch('/users/:id', requireAuth, requireRoles(['super_admin', 'campus_admin']), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { name, role, department, status, semester_or_designation, roll_or_emp_id, phone } = req.body as Record<string, string>;
    const existing = db
      .prepare('SELECT id, name, role, department, status, semester_or_designation, roll_or_emp_id, phone FROM users WHERE id = ?')
      .get(id) as
      | {
          id: number;
          name: string;
          role: string;
          department: string;
          status: string;
          semester_or_designation: string;
          roll_or_emp_id: string;
          phone: string;
        }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    db.prepare(
      `UPDATE users SET name = ?, role = ?, department = ?, status = ?, semester_or_designation = ?, roll_or_emp_id = ?, phone = ? WHERE id = ?`
    ).run(
      name ? String(name).trim() : existing.name,
      role || existing.role,
      department ? String(department).trim() : existing.department,
      status || existing.status,
      semester_or_designation ? String(semester_or_designation).trim() : existing.semester_or_designation,
      roll_or_emp_id ? String(roll_or_emp_id).trim() : existing.roll_or_emp_id,
      phone ? String(phone).trim() : existing.phone,
      id
    );
    const updatedUser = db
      .prepare(
        `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, created_at
         FROM users WHERE id = ?`
      )
      .get(id);
    logAudit(req.user!, 'UPDATE_USER', 'Users', String(id), `Updated role=${role || existing.role}, status=${status || existing.status}`);
    res.json({ ok: true, user: updatedUser });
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
        const qrDataUrl = await getCachedQrDataUrl(
          JSON.stringify({
            type: 'VISIONCAMPUS_GATE_PASS',
            token: r.qr_token,
            student: r.student_name,
            dept: r.department,
          }),
          180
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
        const attendanceQrUrl = await getCachedQrDataUrl(
          JSON.stringify({ type: 'VISIONCAMPUS_EVENT_CHECKIN', eventId: ev.id, secret: ev.attendance_qr_secret }),
          170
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
        const qrDataUrl = await getCachedQrDataUrl(
          JSON.stringify({
            type: 'VISIONCAMPUS_EVENT_PASS',
            regCode: r.registration_qr,
            participant: r.participant_name,
            eventId: r.event_id,
          }),
          160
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

  // ==================== HALL TICKETS ====================
  router.get(
    '/hall-tickets',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty', 'student', 'security']),
    async (req: AuthedRequest, res) => {
      const role = req.user!.role;
      let rows: Array<Record<string, unknown>>;
      if (role === 'student') {
        rows = db.prepare('SELECT * FROM hall_tickets WHERE user_id = ? ORDER BY id DESC').all(req.user!.id) as Array<Record<string, unknown>>;
      } else if (role === 'hod' || role === 'faculty') {
        rows = db.prepare('SELECT * FROM hall_tickets WHERE department = ? ORDER BY id DESC').all(req.user!.department) as Array<Record<string, unknown>>;
      } else {
        rows = db.prepare('SELECT * FROM hall_tickets ORDER BY id DESC').all() as Array<Record<string, unknown>>;
      }

      const hallTickets = await Promise.all(
        rows.map(async (r) => {
          let subjects = [];
          try {
            subjects = JSON.parse(String(r.subjects_json || '[]'));
          } catch {
            subjects = [];
          }
          const qr_data_url = await getCachedQrDataUrl(String(r.qr_token), 160);
          const { subjects_json: _omit, ...rest } = r;
          return { ...rest, subjects, qr_data_url };
        })
      );
      res.json({ hallTickets });
    }
  );

  router.post(
    '/hall-tickets',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty']),
    (req: AuthedRequest, res) => {
      const { user_id, semester, exam_session, exam_center, hall_room, seat_number, subjects } = req.body as {
        user_id?: number;
        semester?: string;
        exam_session?: string;
        exam_center?: string;
        hall_room?: string;
        seat_number?: string;
        subjects?: Array<{
          subject_code: string;
          subject_name: string;
          exam_date: string;
          session_time: string;
          room_code: string;
          seat_number: string;
        }>;
      };

      const student = db
        .prepare("SELECT id, name, roll_or_emp_id, department, semester_or_designation, attendance_pct FROM users WHERE id = ? AND role = 'student'")
        .get(Number(user_id)) as
        | { id: number; name: string; roll_or_emp_id: string; department: string; semester_or_designation: string; attendance_pct: number }
        | undefined;
      if (!student) {
        res.status(404).json({ error: 'Student profile not found' });
        return;
      }

      const eligible = student.attendance_pct >= 75 ? 1 : 0;
      const status = eligible ? 'Issued' : 'Held';
      const room = String(hall_room || `${student.department}-201`).trim();
      const seat = String(seat_number || `S-${Math.floor(10 + Math.random() * 80)}`).trim();
      const qrToken = `VC-HT-${new Date().getFullYear()}-${student.roll_or_emp_id}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const defaultSubjects =
        Array.isArray(subjects) && subjects.length > 0
          ? subjects
          : [
              {
                subject_code: `${student.department}501`,
                subject_name: 'Core Theory Examination Paper I',
                exam_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
                session_time: '09:30–12:30',
                room_code: room,
                seat_number: seat,
              },
              {
                subject_code: `${student.department}502`,
                subject_name: 'Core Theory Examination Paper II',
                exam_date: new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10),
                session_time: '09:30–12:30',
                room_code: room,
                seat_number: seat,
              },
            ];

      const result = db
        .prepare(
          `INSERT INTO hall_tickets (user_id, student_name, roll_or_emp_id, department, semester, exam_session, exam_center, hall_room, seat_number, attendance_pct, eligible, status, qr_token, subjects_json, issued_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          student.id,
          student.name,
          student.roll_or_emp_id,
          student.department,
          String(semester || student.semester_or_designation || 'Semester 5'),
          String(exam_session || 'End Semester Examinations · Nov/Dec 2026'),
          String(exam_center || 'Main Academic Examination Wing'),
          room,
          seat,
          student.attendance_pct,
          eligible,
          status,
          qrToken,
          JSON.stringify(defaultSubjects),
          req.user!.name,
          new Date().toISOString()
        );

      pushNotification(
        'student',
        student.id,
        `Hall Ticket ${status}: ${student.roll_or_emp_id}`,
        status === 'Issued'
          ? `Your hall ticket (${qrToken}) is ready in Room ${room}, Seat ${seat}.`
          : `Hall ticket generated on Hold (attendance ${student.attendance_pct}% below 75% threshold).`,
        'Hall Ticket'
      );
      logAudit(req.user!, 'ISSUE_HALL_TICKET', 'Hall Ticket', String(result.lastInsertRowid), `${status} for ${student.roll_or_emp_id}`);
      res.status(201).json({ id: result.lastInsertRowid, qr_token: qrToken, status });
    }
  );

  router.patch(
    '/hall-tickets/:id',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const existing = db.prepare('SELECT * FROM hall_tickets WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Hall ticket not found' });
        return;
      }
      const { status, hall_room, seat_number } = req.body as { status?: 'Issued' | 'Held'; hall_room?: string; seat_number?: string };
      const nextStatus = status === 'Issued' || status === 'Held' ? status : String(existing.status);
      const nextRoom = hall_room ? String(hall_room).trim() : String(existing.hall_room);
      const nextSeat = seat_number ? String(seat_number).trim() : String(existing.seat_number);
      const nextEligible = nextStatus === 'Issued' ? 1 : Number(existing.eligible);

      db.prepare('UPDATE hall_tickets SET status = ?, hall_room = ?, seat_number = ?, eligible = ? WHERE id = ?').run(
        nextStatus,
        nextRoom,
        nextSeat,
        nextEligible,
        id
      );

      pushNotification(
        'student',
        Number(existing.user_id),
        `Hall Ticket Status: ${nextStatus}`,
        `Hall ticket ${String(existing.qr_token)} updated to ${nextStatus} (Room ${nextRoom}, Seat ${nextSeat}).`,
        'Hall Ticket'
      );
      logAudit(req.user!, 'UPDATE_HALL_TICKET', 'Hall Ticket', String(id), `Status=${nextStatus}, Room=${nextRoom}, Seat=${nextSeat}`);
      res.json({ ok: true });
    }
  );

  // ==================== CAMPUS LIBRARY ====================
  router.get(
    '/library/books',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty', 'student']),
    (_req, res) => {
      const books = db.prepare('SELECT * FROM library_books ORDER BY title ASC').all();
      res.json({ books });
    }
  );

  router.post(
    '/library/books',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty']),
    (req: AuthedRequest, res) => {
      const { isbn, title, author, category, shelf_location, total_copies, published_year } = req.body as Record<string, unknown>;
      if (!isbn || !title || !author || !category || !shelf_location) {
        res.status(400).json({ error: 'ISBN, title, author, category, and shelf location are required' });
        return;
      }
      const copies = Math.max(1, Number(total_copies || 1));
      try {
        const result = db
          .prepare(
            `INSERT INTO library_books (isbn, title, author, category, shelf_location, total_copies, available_copies, published_year)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            String(isbn).trim(),
            String(title).trim(),
            String(author).trim(),
            String(category).trim(),
            String(shelf_location).trim(),
            copies,
            copies,
            Number(published_year || new Date().getFullYear())
          );
        logAudit(req.user!, 'ADD_LIBRARY_BOOK', 'Library', String(result.lastInsertRowid), `Added "${String(title)}" (${copies} copies)`);
        res.status(201).json({ id: result.lastInsertRowid });
      } catch {
        res.status(409).json({ error: 'A book with this ISBN already exists in the catalog' });
      }
    }
  );

  router.get(
    '/library/issues',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty', 'student']),
    (req: AuthedRequest, res) => {
      const role = req.user!.role;
      const today = new Date().toISOString().slice(0, 10);
      const raw =
        role === 'student'
          ? (db.prepare('SELECT * FROM library_issues WHERE user_id = ? ORDER BY id DESC').all(req.user!.id) as Array<Record<string, unknown>>)
          : (db.prepare('SELECT * FROM library_issues ORDER BY id DESC').all() as Array<Record<string, unknown>>);

      const issues = raw.map((row) => ({
        ...row,
        status: row.status === 'Issued' && String(row.due_date) < today ? 'Overdue' : row.status,
      }));
      res.json({ issues });
    }
  );

  router.post(
    '/library/borrow',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty', 'student']),
    (req: AuthedRequest, res) => {
      const { book_id, user_id } = req.body as { book_id?: number; user_id?: number };
      const book = db.prepare('SELECT * FROM library_books WHERE id = ?').get(Number(book_id)) as
        | { id: number; title: string; isbn: string; available_copies: number }
        | undefined;
      if (!book) {
        res.status(404).json({ error: 'Book not found in library catalog' });
        return;
      }
      if (book.available_copies <= 0) {
        res.status(400).json({ error: 'All copies of this title are currently checked out' });
        return;
      }

      const canAssignOther = ['super_admin', 'campus_admin', 'hod', 'faculty'].includes(req.user!.role);
      const targetUserId = canAssignOther && user_id ? Number(user_id) : req.user!.id;
      const borrower = db
        .prepare('SELECT id, name, roll_or_emp_id, department FROM users WHERE id = ?')
        .get(targetUserId) as { id: number; name: string; roll_or_emp_id: string; department: string } | undefined;
      if (!borrower) {
        res.status(404).json({ error: 'Borrower profile not found' });
        return;
      }

      const duplicate = db
        .prepare("SELECT id FROM library_issues WHERE book_id = ? AND user_id = ? AND status IN ('Issued', 'Overdue')")
        .get(book.id, borrower.id);
      if (duplicate) {
        res.status(409).json({ error: `${borrower.name} already has an active copy of "${book.title}"` });
        return;
      }

      const issuedDate = new Date().toISOString().slice(0, 10);
      const dueDate = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);

      db.prepare('UPDATE library_books SET available_copies = available_copies - 1 WHERE id = ?').run(book.id);
      const result = db
        .prepare(
          `INSERT INTO library_issues (book_id, book_title, isbn, user_id, borrower_name, roll_or_emp_id, department, issued_date, due_date, returned_date, status, issued_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'Issued', ?)`
        )
        .run(book.id, book.title, book.isbn, borrower.id, borrower.name, borrower.roll_or_emp_id, borrower.department, issuedDate, dueDate, req.user!.name);

      pushNotification(
        'student',
        borrower.id,
        `Book Issued: ${book.title}`,
        `Checked out on ${issuedDate}. Please return on or before ${dueDate}.`,
        'Library'
      );
      logAudit(req.user!, 'BORROW_BOOK', 'Library', String(result.lastInsertRowid), `${borrower.roll_or_emp_id} borrowed "${book.title}"`);
      res.status(201).json({ id: result.lastInsertRowid, due_date: dueDate });
    }
  );

  router.patch(
    '/library/issues/:id/return',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty', 'student']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const issue = db.prepare('SELECT * FROM library_issues WHERE id = ?').get(id) as
        | { id: number; book_id: number; book_title: string; user_id: number; status: string }
        | undefined;
      if (!issue) {
        res.status(404).json({ error: 'Loan record not found' });
        return;
      }
      if (issue.status === 'Returned') {
        res.status(400).json({ error: 'Book has already been returned' });
        return;
      }
      if (req.user!.role === 'student' && issue.user_id !== req.user!.id) {
        res.status(403).json({ error: 'You can only return your own active loans' });
        return;
      }

      const returnedDate = new Date().toISOString().slice(0, 10);
      db.prepare("UPDATE library_issues SET status = 'Returned', returned_date = ? WHERE id = ?").run(returnedDate, id);
      db.prepare('UPDATE library_books SET available_copies = MIN(total_copies, available_copies + 1) WHERE id = ?').run(issue.book_id);
      logAudit(req.user!, 'RETURN_BOOK', 'Library', String(id), `Returned "${issue.book_title}"`);
      res.json({ ok: true, returned_date: returnedDate });
    }
  );

  // ==================== CAMPUS CANTEEN ====================
  router.get('/canteen/menu', requireAuth, (_req, res) => {
    const menu = db.prepare('SELECT * FROM canteen_menu ORDER BY category ASC, name ASC').all();
    res.json({ menu });
  });

  router.post(
    '/canteen/menu',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin']),
    (req: AuthedRequest, res) => {
      const { name, category, price, prep_minutes, is_veg, description } = req.body as Record<string, unknown>;
      if (!name || !category || !price) {
        res.status(400).json({ error: 'Dish name, category, and price are required' });
        return;
      }
      try {
        const result = db
          .prepare(
            `INSERT INTO canteen_menu (name, category, price, prep_minutes, is_veg, available, description)
             VALUES (?, ?, ?, ?, ?, 1, ?)`
          )
          .run(
            String(name).trim(),
            String(category).trim(),
            Math.max(5, Number(price)),
            Math.max(1, Number(prep_minutes || 8)),
            is_veg === false || Number(is_veg) === 0 ? 0 : 1,
            String(description || 'Freshly prepared at the central campus canteen').trim()
          );
        logAudit(req.user!, 'ADD_CANTEEN_ITEM', 'Canteen', String(result.lastInsertRowid), `Added menu item ${String(name)}`);
        res.status(201).json({ id: result.lastInsertRowid });
      } catch {
        res.status(409).json({ error: 'A dish with that name already exists on the canteen menu' });
      }
    }
  );

  router.patch(
    '/canteen/menu/:id',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const existing = db.prepare('SELECT * FROM canteen_menu WHERE id = ?').get(id) as { id: number; available: number; price: number } | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Menu item not found' });
        return;
      }
      const { available, price } = req.body as { available?: number | boolean; price?: number };
      const nextAvail = available === undefined ? existing.available : available ? 1 : 0;
      const nextPrice = price !== undefined ? Math.max(5, Number(price)) : existing.price;
      db.prepare('UPDATE canteen_menu SET available = ?, price = ? WHERE id = ?').run(nextAvail, nextPrice, id);
      logAudit(req.user!, 'UPDATE_CANTEEN_ITEM', 'Canteen', String(id), `available=${nextAvail}, price=${nextPrice}`);
      res.json({ ok: true });
    }
  );

  router.get('/canteen/orders', requireAuth, (req: AuthedRequest, res) => {
    const isAdmin = req.user!.role === 'super_admin' || req.user!.role === 'campus_admin';
    const raw = isAdmin
      ? (db.prepare('SELECT * FROM canteen_orders ORDER BY id DESC LIMIT 50').all() as Array<Record<string, unknown>>)
      : (db.prepare('SELECT * FROM canteen_orders WHERE user_id = ? ORDER BY id DESC LIMIT 30').all(req.user!.id) as Array<Record<string, unknown>>);

    const orders = raw.map((r) => {
      let items = [];
      try {
        items = JSON.parse(String(r.items_json || '[]'));
      } catch {
        items = [];
      }
      const { items_json: _omit, ...rest } = r;
      return { ...rest, items };
    });
    res.json({ orders });
  });

  router.post('/canteen/orders', requireAuth, (req: AuthedRequest, res) => {
    const { items, payment_method } = req.body as {
      items?: Array<{ menu_item_id: number; quantity: number }>;
      payment_method?: 'Campus Wallet' | 'UPI' | 'Cash at Counter';
    };
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Select at least one canteen item to place an order' });
      return;
    }

    const userRow = db
      .prepare('SELECT id, name, roll_or_emp_id, department FROM users WHERE id = ?')
      .get(req.user!.id) as { id: number; name: string; roll_or_emp_id: string; department: string };

    const getDish = db.prepare('SELECT id, name, price, available FROM canteen_menu WHERE id = ?');
    const verifiedItems: Array<{ menu_item_id: number; name: string; price: number; quantity: number }> = [];
    let totalAmount = 0;

    for (const entry of items) {
      const qty = Math.max(1, Math.min(20, Math.floor(Number(entry.quantity || 1))));
      const dish = getDish.get(Number(entry.menu_item_id)) as { id: number; name: string; price: number; available: number } | undefined;
      if (!dish) {
        res.status(404).json({ error: `Menu item #${entry.menu_item_id} not found` });
        return;
      }
      if (!dish.available) {
        res.status(400).json({ error: `"${dish.name}" is currently sold out` });
        return;
      }
      verifiedItems.push({ menu_item_id: dish.id, name: dish.name, price: dish.price, quantity: qty });
      totalAmount += dish.price * qty;
    }

    const token = `CAN-${Math.floor(1000 + Math.random() * 8999)}`;
    const method = payment_method || 'UPI';
    const now = new Date().toISOString();

    const result = db
      .prepare(
        `INSERT INTO canteen_orders (user_id, customer_name, roll_or_emp_id, department, pickup_token, items_json, total_amount, payment_method, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Placed', ?)`
      )
      .run(
        userRow.id,
        userRow.name,
        userRow.roll_or_emp_id,
        userRow.department,
        token,
        JSON.stringify(verifiedItems),
        totalAmount,
        method,
        now
      );

    logAudit(req.user!, 'PLACE_CANTEEN_ORDER', 'Canteen', token, `${verifiedItems.length} line(s), total INR ${totalAmount}`);
    res.status(201).json({ id: result.lastInsertRowid, pickup_token: token, total_amount: totalAmount, status: 'Placed' });
  });

  router.patch('/canteen/orders/:id/status', requireAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM canteen_orders WHERE id = ?').get(id) as
      | { id: number; user_id: number; pickup_token: string; status: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    const { status } = req.body as { status?: 'Placed' | 'Preparing' | 'Ready' | 'Picked Up' | 'Cancelled' };
    const isAdmin = req.user!.role === 'super_admin' || req.user!.role === 'campus_admin';
    if (!isAdmin && !(existing.user_id === req.user!.id && status === 'Cancelled' && existing.status === 'Placed')) {
      res.status(403).json({ error: 'Only canteen administrators can update order kitchen status' });
      return;
    }
    if (!status) {
      res.status(400).json({ error: 'Target status is required' });
      return;
    }

    db.prepare('UPDATE canteen_orders SET status = ? WHERE id = ?').run(status, id);
    if (status === 'Ready') {
      pushNotification(
        'student',
        existing.user_id,
        `Canteen Order ${existing.pickup_token} Ready`,
        `Your order token ${existing.pickup_token} is ready for pickup at the Main Canteen counter.`,
        'Canteen'
      );
    }
    logAudit(req.user!, 'UPDATE_CANTEEN_ORDER', 'Canteen', existing.pickup_token, `Status=${status}`);
    res.json({ ok: true });
  });

  // ==================== EXAM RESULTS ====================
  router.get(
    '/exam-results',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty', 'student']),
    (req: AuthedRequest, res) => {
      const role = req.user!.role;
      let results;
      if (role === 'student') {
        results = db.prepare('SELECT * FROM exam_results WHERE user_id = ? ORDER BY semester DESC, subject_code ASC').all(req.user!.id);
      } else if (role === 'hod' || role === 'faculty') {
        results = db
          .prepare('SELECT * FROM exam_results WHERE department = ? ORDER BY semester DESC, student_name ASC, subject_code ASC')
          .all(req.user!.department);
      } else {
        results = db.prepare('SELECT * FROM exam_results ORDER BY semester DESC, student_name ASC, subject_code ASC').all();
      }
      res.json({ examResults: results });
    }
  );

  router.post(
    '/exam-results',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty']),
    (req: AuthedRequest, res) => {
      const { user_id, semester, subject_code, subject_name, credits, internal_marks, external_marks } = req.body as Record<string, unknown>;
      if (!user_id || !semester || !subject_code || !subject_name) {
        res.status(400).json({ error: 'Student, semester, subject code, and subject name are required' });
        return;
      }
      const student = db
        .prepare("SELECT id, name, roll_or_emp_id, department FROM users WHERE id = ? AND role = 'student'")
        .get(Number(user_id)) as { id: number; name: string; roll_or_emp_id: string; department: string } | undefined;
      if (!student) {
        res.status(404).json({ error: 'Student not found' });
        return;
      }

      const intMarks = Math.max(0, Math.min(40, Math.round(Number(internal_marks ?? 0))));
      const extMarks = Math.max(0, Math.min(60, Math.round(Number(external_marks ?? 0))));
      const total = intMarks + extMarks;
      const creditVal = Math.max(1, Math.min(6, Math.round(Number(credits ?? 4))));
      const passed = total >= 40 && extMarks >= 20;

      let grade: 'O' | 'A+' | 'A' | 'B+' | 'B' | 'C' | 'F' = 'F';
      let gradePoints = 0;
      if (passed) {
        if (total >= 90) {
          grade = 'O';
          gradePoints = 10;
        } else if (total >= 80) {
          grade = 'A+';
          gradePoints = 9;
        } else if (total >= 70) {
          grade = 'A';
          gradePoints = 8;
        } else if (total >= 60) {
          grade = 'B+';
          gradePoints = 7;
        } else if (total >= 50) {
          grade = 'B';
          gradePoints = 6;
        } else {
          grade = 'C';
          gradePoints = 5;
        }
      }

      const status = passed ? 'Pass' : 'Backlog';
      const now = new Date().toISOString();

      const result = db
        .prepare(
          `INSERT INTO exam_results (user_id, student_name, roll_or_emp_id, department, semester, subject_code, subject_name, credits, internal_marks, external_marks, total_marks, grade, grade_points, status, published_by, published_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          student.id,
          student.name,
          student.roll_or_emp_id,
          student.department,
          String(semester).trim(),
          String(subject_code).trim().toUpperCase(),
          String(subject_name).trim(),
          creditVal,
          intMarks,
          extMarks,
          total,
          grade,
          gradePoints,
          status,
          req.user!.name,
          now
        );

      const allStudentRows = db
        .prepare('SELECT credits, grade_points FROM exam_results WHERE user_id = ?')
        .all(student.id) as Array<{ credits: number; grade_points: number }>;
      const totalCredits = allStudentRows.reduce((s, r) => s + r.credits, 0);
      const weightedPoints = allStudentRows.reduce((s, r) => s + r.credits * r.grade_points, 0);
      if (totalCredits > 0) {
        const updatedGpa = Math.round((weightedPoints / totalCredits) * 100) / 100;
        db.prepare('UPDATE users SET gpa = ? WHERE id = ?').run(updatedGpa, student.id);
      }

      pushNotification(
        'student',
        student.id,
        `Exam Result Published: ${String(subject_code).trim().toUpperCase()}`,
        `${String(subject_name).trim()} (${String(semester).trim()}): ${total}/100 · Grade ${grade} (${status}).`,
        'Exam Results'
      );
      logAudit(req.user!, 'PUBLISH_EXAM_RESULT', 'Exam Results', String(result.lastInsertRowid), `${student.roll_or_emp_id} ${subject_code} = ${total} (${grade})`);
      res.status(201).json({ id: result.lastInsertRowid, total_marks: total, grade, status });
    }
  );

  router.delete(
    '/exam-results/:id',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const existing = db.prepare('SELECT id, roll_or_emp_id, subject_code FROM exam_results WHERE id = ?').get(id) as
        | { id: number; roll_or_emp_id: string; subject_code: string }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Exam result record not found' });
        return;
      }
      db.prepare('DELETE FROM exam_results WHERE id = ?').run(id);
      logAudit(req.user!, 'DELETE_EXAM_RESULT', 'Exam Results', String(id), `Removed ${existing.roll_or_emp_id} ${existing.subject_code}`);
      res.json({ ok: true });
    }
  );

  // ==================== FEES PAYMENT ====================
  router.get(
    '/fees',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty', 'student']),
    (req: AuthedRequest, res) => {
      const role = req.user!.role;
      let fees;
      if (role === 'student') {
        fees = db.prepare('SELECT * FROM fee_records WHERE user_id = ? ORDER BY status ASC, due_date ASC').all(req.user!.id);
      } else if (role === 'hod' || role === 'faculty') {
        fees = db.prepare('SELECT * FROM fee_records WHERE department = ? ORDER BY status ASC, due_date ASC').all(req.user!.department);
      } else {
        fees = db.prepare('SELECT * FROM fee_records ORDER BY status ASC, due_date ASC').all();
      }
      res.json({ fees });
    }
  );

  router.post(
    '/fees',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin']),
    (req: AuthedRequest, res) => {
      const { user_id, semester, fee_category, description, amount, due_date } = req.body as Record<string, unknown>;
      if (!user_id || !fee_category || !amount || !due_date) {
        res.status(400).json({ error: 'Student, fee category, amount, and due date are required' });
        return;
      }
      const student = db
        .prepare("SELECT id, name, roll_or_emp_id, department, semester_or_designation FROM users WHERE id = ? AND role = 'student'")
        .get(Number(user_id)) as
        | { id: number; name: string; roll_or_emp_id: string; department: string; semester_or_designation: string }
        | undefined;
      if (!student) {
        res.status(404).json({ error: 'Student not found' });
        return;
      }
      const feeAmount = Math.max(50, Math.round(Number(amount)));
      const now = new Date().toISOString();
      const result = db
        .prepare(
          `INSERT INTO fee_records (user_id, student_name, roll_or_emp_id, department, semester, fee_category, description, amount, due_date, status, payment_method, receipt_no, paid_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', NULL, NULL, NULL, ?)`
        )
        .run(
          student.id,
          student.name,
          student.roll_or_emp_id,
          student.department,
          String(semester || student.semester_or_designation || 'Semester 5'),
          String(fee_category),
          String(description || `${String(fee_category)} Invoice`),
          feeAmount,
          String(due_date),
          now
        );

      pushNotification(
        'student',
        student.id,
        `Fee Invoice Issued: ₹${feeAmount}`,
        `${String(fee_category)} due by ${String(due_date)}. Pay online in Fees Payment.`,
        'Fees'
      );
      logAudit(req.user!, 'CREATE_FEE_INVOICE', 'Fees', String(result.lastInsertRowid), `${student.roll_or_emp_id} INR ${feeAmount}`);
      res.status(201).json({ id: result.lastInsertRowid });
    }
  );

  router.post(
    '/fees/:id/pay',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'student']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const fee = db.prepare('SELECT * FROM fee_records WHERE id = ?').get(id) as
        | { id: number; user_id: number; student_name: string; roll_or_emp_id: string; amount: number; fee_category: string; status: string }
        | undefined;
      if (!fee) {
        res.status(404).json({ error: 'Fee invoice not found' });
        return;
      }
      if (req.user!.role === 'student' && fee.user_id !== req.user!.id) {
        res.status(403).json({ error: 'You can only pay your own fee invoices' });
        return;
      }
      if (fee.status === 'Paid') {
        res.status(400).json({ error: 'This fee invoice has already been paid' });
        return;
      }

      const { payment_method } = req.body as { payment_method?: string };
      const method = String(payment_method || 'UPI').trim();
      const receiptNo = `VC-RCP-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 8999)}`;
      const paidAt = new Date().toISOString();

      db.prepare("UPDATE fee_records SET status = 'Paid', payment_method = ?, receipt_no = ?, paid_at = ? WHERE id = ?").run(
        method,
        receiptNo,
        paidAt,
        id
      );

      pushNotification(
        'student',
        fee.user_id,
        `Fee Payment Confirmed: ${receiptNo}`,
        `Paid ₹${fee.amount} for ${fee.fee_category} via ${method}.`,
        'Fees'
      );
      logAudit(req.user!, 'PAY_FEE', 'Fees', receiptNo, `${fee.roll_or_emp_id} paid INR ${fee.amount} (${method})`);
      res.json({ ok: true, receipt_no: receiptNo, paid_at: paidAt });
    }
  );

  // ==================== CAMPUS & COURSE FEEDBACK ====================
  router.get('/feedback', requireAuth, (req: AuthedRequest, res) => {
    const role = req.user!.role;
    let feedback;
    if (role === 'super_admin' || role === 'campus_admin') {
      feedback = db.prepare('SELECT * FROM feedback_entries ORDER BY id DESC').all();
    } else if (role === 'hod' || role === 'faculty') {
      feedback = db
        .prepare('SELECT * FROM feedback_entries WHERE department = ? OR user_id = ? ORDER BY id DESC')
        .all(req.user!.department, req.user!.id);
    } else {
      feedback = db.prepare('SELECT * FROM feedback_entries WHERE user_id = ? ORDER BY id DESC').all(req.user!.id);
    }
    res.json({ feedbackEntries: feedback });
  });

  router.post('/feedback', requireAuth, (req: AuthedRequest, res) => {
    const { category, subject_or_area, rating, comments, is_anonymous } = req.body as Record<string, unknown>;
    if (!category || !subject_or_area || !comments) {
      res.status(400).json({ error: 'Category, subject/area, and feedback comments are required' });
      return;
    }
    const safeRating = Math.max(1, Math.min(5, Math.round(Number(rating || 5))));
    const anon = is_anonymous ? 1 : 0;
    const now = new Date().toISOString();

    const result = db
      .prepare(
        `INSERT INTO feedback_entries (user_id, author_name, author_role, department, category, subject_or_area, rating, comments, is_anonymous, status, admin_response, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Open', NULL, ?)`
      )
      .run(
        req.user!.id,
        anon ? 'Anonymous Campus Member' : req.user!.name,
        req.user!.role,
        req.user!.department,
        String(category),
        String(subject_or_area).trim(),
        safeRating,
        String(comments).trim(),
        anon,
        now
      );

    logAudit(req.user!, 'SUBMIT_FEEDBACK', 'Feedback', String(result.lastInsertRowid), `${String(category)} (${safeRating}/5)`);
    res.status(201).json({ id: result.lastInsertRowid });
  });

  router.patch(
    '/feedback/:id',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const existing = db.prepare('SELECT id, user_id, subject_or_area FROM feedback_entries WHERE id = ?').get(id) as
        | { id: number; user_id: number; subject_or_area: string }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Feedback entry not found' });
        return;
      }
      const { status, admin_response } = req.body as { status?: string; admin_response?: string };
      const nextStatus = status || 'Reviewed';
      db.prepare('UPDATE feedback_entries SET status = ?, admin_response = ? WHERE id = ?').run(
        nextStatus,
        admin_response ? String(admin_response).trim() : null,
        id
      );
      pushNotification(
        'student',
        existing.user_id,
        `Feedback Updated: ${existing.subject_or_area}`,
        `Status changed to ${nextStatus}${admin_response ? `: ${admin_response}` : ''}`,
        'Feedback'
      );
      logAudit(req.user!, 'RESPOND_FEEDBACK', 'Feedback', String(id), `Status=${nextStatus}`);
      res.json({ ok: true });
    }
  );

  // ==================== ACADEMIC CALENDAR (HOLIDAYS & WORKING DAYS) ====================
  router.get('/academic-calendar', requireAuth, (_req, res) => {
    const calendarDays = db.prepare('SELECT * FROM academic_calendar_days ORDER BY event_date ASC, id ASC').all();
    res.json({ calendarDays });
  });

  router.post(
    '/academic-calendar',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty']),
    (req: AuthedRequest, res) => {
      const { event_date, title, day_type, department, notes } = req.body as Record<string, unknown>;
      if (!event_date || !title || !day_type) {
        res.status(400).json({ error: 'Date, title, and day type are required' });
        return;
      }
      const result = db
        .prepare(
          `INSERT INTO academic_calendar_days (event_date, title, day_type, department, notes, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          String(event_date).slice(0, 10),
          String(title).trim(),
          String(day_type),
          String(department || 'All'),
          String(notes || '').trim(),
          req.user!.name,
          new Date().toISOString()
        );
      logAudit(req.user!, 'ADD_CALENDAR_DAY', 'Academic Calendar', String(result.lastInsertRowid), `${String(event_date)} · ${String(day_type)}`);
      res.status(201).json({ id: result.lastInsertRowid });
    }
  );

  router.delete(
    '/academic-calendar/:id',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      db.prepare('DELETE FROM academic_calendar_days WHERE id = ?').run(id);
      logAudit(req.user!, 'DELETE_CALENDAR_DAY', 'Academic Calendar', String(id), 'Removed calendar entry');
      res.json({ ok: true });
    }
  );

  // ==================== PLACEMENT, TRAINING TASKS & APTITUDE MOCK TESTS ====================
  router.get(
    '/placement/overview',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty', 'student']),
    (req: AuthedRequest, res) => {
      const isStudent = req.user!.role === 'student';
      const drives = db.prepare('SELECT * FROM placement_drives ORDER BY drive_date ASC').all();
      const applications = isStudent
        ? db.prepare('SELECT * FROM placement_applications WHERE user_id = ? ORDER BY id DESC').all(req.user!.id)
        : db.prepare('SELECT * FROM placement_applications ORDER BY id DESC').all();

      const tasks = db.prepare('SELECT * FROM training_tasks ORDER BY due_date ASC').all();
      const submissions = isStudent
        ? db.prepare('SELECT * FROM training_submissions WHERE user_id = ? ORDER BY id DESC').all(req.user!.id)
        : db.prepare('SELECT * FROM training_submissions ORDER BY id DESC').all();

      const rawQuestions = db.prepare('SELECT * FROM aptitude_questions ORDER BY id ASC').all() as Array<Record<string, unknown>>;
      const questions = rawQuestions.map((q) => {
        let options: string[] = [];
        try {
          options = JSON.parse(String(q.options_json || '[]'));
        } catch {
          options = [];
        }
        return {
          id: q.id,
          topic: q.topic,
          difficulty: q.difficulty,
          question_text: q.question_text,
          options,
          ...(isStudent ? {} : { correct_index: q.correct_index, explanation: q.explanation }),
        };
      });

      const attempts = isStudent
        ? db.prepare('SELECT * FROM mock_test_attempts WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(req.user!.id)
        : db.prepare('SELECT * FROM mock_test_attempts ORDER BY id DESC LIMIT 40').all();

      res.json({ drives, applications, tasks, submissions, questions, attempts });
    }
  );

  router.post(
    '/placement/drives',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty']),
    (req: AuthedRequest, res) => {
      const { company_name, role_title, ctc_lpa, min_cgpa, max_backlogs, drive_date, location_mode, eligible_depts } =
        req.body as Record<string, unknown>;
      if (!company_name || !role_title || !ctc_lpa || !drive_date) {
        res.status(400).json({ error: 'Company, role, CTC, and drive date are required' });
        return;
      }
      const result = db
        .prepare(
          `INSERT INTO placement_drives (company_name, role_title, ctc_lpa, min_cgpa, max_backlogs, drive_date, location_mode, eligible_depts, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Open', ?)`
        )
        .run(
          String(company_name).trim(),
          String(role_title).trim(),
          String(ctc_lpa).trim(),
          Number(min_cgpa ?? 7.0),
          Number(max_backlogs ?? 0),
          String(drive_date),
          String(location_mode || 'On-Campus'),
          String(eligible_depts || 'CSE, ECE'),
          new Date().toISOString()
        );
      pushNotification('student', null, `New Placement Drive: ${String(company_name)}`, `${String(role_title)} (${String(ctc_lpa)}) · Drive on ${String(drive_date)}.`, 'Placement');
      logAudit(req.user!, 'CREATE_PLACEMENT_DRIVE', 'Placement', String(result.lastInsertRowid), `${String(company_name)} · ${String(role_title)}`);
      res.status(201).json({ id: result.lastInsertRowid });
    }
  );

  router.post(
    '/placement/drives/:id/apply',
    requireAuth,
    requireRoles(['student']),
    (req: AuthedRequest, res) => {
      const driveId = Number(req.params.id);
      const drive = db.prepare('SELECT * FROM placement_drives WHERE id = ?').get(driveId) as
        | { id: number; company_name: string; min_cgpa: number; status: string }
        | undefined;
      if (!drive || drive.status !== 'Open') {
        res.status(404).json({ error: 'Placement drive is unavailable or closed' });
        return;
      }
      const student = db
        .prepare('SELECT id, name, roll_or_emp_id, department, gpa FROM users WHERE id = ?')
        .get(req.user!.id) as { id: number; name: string; roll_or_emp_id: string; department: string; gpa: number };

      if (student.gpa < drive.min_cgpa) {
        res.status(400).json({ error: `Minimum CGPA ${drive.min_cgpa} required (your current GPA: ${student.gpa})` });
        return;
      }
      const existing = db
        .prepare('SELECT id FROM placement_applications WHERE drive_id = ? AND user_id = ?')
        .get(driveId, student.id);
      if (existing) {
        res.status(409).json({ error: `You have already applied to ${drive.company_name}` });
        return;
      }
      const result = db
        .prepare(
          `INSERT INTO placement_applications (drive_id, user_id, student_name, roll_or_emp_id, department, cgpa, status, applied_at)
           VALUES (?, ?, ?, ?, ?, ?, 'Applied', ?)`
        )
        .run(driveId, student.id, student.name, student.roll_or_emp_id, student.department, student.gpa, new Date().toISOString());

      logAudit(req.user!, 'APPLY_PLACEMENT_DRIVE', 'Placement', String(driveId), `${student.roll_or_emp_id} applied to ${drive.company_name}`);
      res.status(201).json({ id: result.lastInsertRowid });
    }
  );

  router.post(
    '/placement/tasks',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty']),
    (req: AuthedRequest, res) => {
      const { title, track, description, due_date, points, target_department } = req.body as Record<string, unknown>;
      if (!title || !track || !due_date) {
        res.status(400).json({ error: 'Task title, track, and due date are required' });
        return;
      }
      const result = db
        .prepare(
          `INSERT INTO training_tasks (title, track, description, due_date, points, target_department, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          String(title).trim(),
          String(track),
          String(description || '').trim(),
          String(due_date),
          Math.max(5, Number(points || 20)),
          String(target_department || 'All'),
          req.user!.name,
          new Date().toISOString()
        );
      logAudit(req.user!, 'CREATE_TRAINING_TASK', 'Placement', String(result.lastInsertRowid), String(title));
      res.status(201).json({ id: result.lastInsertRowid });
    }
  );

  router.post(
    '/placement/tasks/:id/submit',
    requireAuth,
    requireRoles(['student']),
    (req: AuthedRequest, res) => {
      const taskId = Number(req.params.id);
      const task = db.prepare('SELECT id, title FROM training_tasks WHERE id = ?').get(taskId) as { id: number; title: string } | undefined;
      if (!task) {
        res.status(404).json({ error: 'Training task not found' });
        return;
      }
      const { submission_note } = req.body as { submission_note?: string };
      const existing = db.prepare('SELECT id FROM training_submissions WHERE task_id = ? AND user_id = ?').get(taskId, req.user!.id);
      if (existing) {
        db.prepare('UPDATE training_submissions SET submission_note = ?, submitted_at = ? WHERE task_id = ? AND user_id = ?').run(
          String(submission_note || 'Completed task').trim(),
          new Date().toISOString(),
          taskId,
          req.user!.id
        );
        res.json({ ok: true, updated: true });
        return;
      }
      const result = db
        .prepare(
          `INSERT INTO training_submissions (task_id, user_id, student_name, submission_note, status, submitted_at)
           VALUES (?, ?, ?, ?, 'Completed', ?)`
        )
        .run(taskId, req.user!.id, req.user!.name, String(submission_note || 'Completed task').trim(), new Date().toISOString());
      logAudit(req.user!, 'SUBMIT_TRAINING_TASK', 'Placement', String(taskId), `Completed "${task.title}"`);
      res.status(201).json({ id: result.lastInsertRowid });
    }
  );

  router.post(
    '/placement/questions',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty']),
    (req: AuthedRequest, res) => {
      const { topic, difficulty, question_text, options, correct_index, explanation } = req.body as {
        topic?: string;
        difficulty?: string;
        question_text?: string;
        options?: string[];
        correct_index?: number;
        explanation?: string;
      };
      if (!topic || !question_text || !Array.isArray(options) || options.length < 2) {
        res.status(400).json({ error: 'Topic, question text, and options are required' });
        return;
      }
      const result = db
        .prepare(
          `INSERT INTO aptitude_questions (topic, difficulty, question_text, options_json, correct_index, explanation)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          String(topic),
          String(difficulty || 'Medium'),
          String(question_text).trim(),
          JSON.stringify(options),
          Number(correct_index ?? 0),
          String(explanation || '').trim()
        );
      logAudit(req.user!, 'ADD_APTITUDE_QUESTION', 'Placement', String(result.lastInsertRowid), String(topic));
      res.status(201).json({ id: result.lastInsertRowid });
    }
  );

  router.post(
    '/placement/mock-tests/submit',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty', 'student']),
    (req: AuthedRequest, res) => {
      const { answers, topic_filter, time_taken_sec } = req.body as {
        answers?: Record<string, number>;
        topic_filter?: string;
        time_taken_sec?: number;
      };
      if (!answers || Object.keys(answers).length === 0) {
        res.status(400).json({ error: 'Submit at least one answered question' });
        return;
      }

      const ids = Object.keys(answers).map((k) => Number(k)).filter((n) => Number.isFinite(n));
      const getQ = db.prepare('SELECT id, correct_index, explanation FROM aptitude_questions WHERE id = ?');
      let correctCount = 0;
      const review: Array<{ id: number; selected_index: number; correct_index: number; is_correct: boolean; explanation: string }> = [];

      for (const qid of ids) {
        const q = getQ.get(qid) as { id: number; correct_index: number; explanation: string } | undefined;
        if (!q) continue;
        const selected = Number(answers[String(qid)]);
        const isCorrect = selected === q.correct_index;
        if (isCorrect) correctCount += 1;
        review.push({
          id: q.id,
          selected_index: selected,
          correct_index: q.correct_index,
          is_correct: isCorrect,
          explanation: q.explanation,
        });
      }

      const totalQ = review.length;
      if (totalQ === 0) {
        res.status(400).json({ error: 'No valid questions found in submission' });
        return;
      }
      const scorePct = Math.round((correctCount / totalQ) * 1000) / 10;
      const u = db.prepare('SELECT name, roll_or_emp_id FROM users WHERE id = ?').get(req.user!.id) as {
        name: string;
        roll_or_emp_id: string;
      };
      const attempt = db
        .prepare(
          `INSERT INTO mock_test_attempts (user_id, student_name, roll_or_emp_id, topic_filter, total_questions, correct_answers, score_pct, time_taken_sec, attempted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          req.user!.id,
          u.name,
          u.roll_or_emp_id,
          String(topic_filter || 'All Topics'),
          totalQ,
          correctCount,
          scorePct,
          Math.max(5, Math.round(Number(time_taken_sec || 60))),
          new Date().toISOString()
        );

      logAudit(req.user!, 'SUBMIT_MOCK_TEST', 'Placement', String(attempt.lastInsertRowid), `${correctCount}/${totalQ} (${scorePct}%)`);
      res.status(201).json({
        attempt_id: attempt.lastInsertRowid,
        total_questions: totalQ,
        correct_answers: correctCount,
        score_pct: scorePct,
        review,
      });
    }
  );

  // ==================== SEMESTER SYLLABUS ====================
  router.get(
    '/syllabus',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty', 'student']),
    (req: AuthedRequest, res) => {
      const role = req.user!.role;
      let units;
      if (role === 'student' || role === 'hod' || role === 'faculty') {
        units = db
          .prepare('SELECT * FROM syllabus_units WHERE department = ? ORDER BY subject_code ASC, unit_number ASC')
          .all(req.user!.department);
      } else {
        units = db.prepare('SELECT * FROM syllabus_units ORDER BY department ASC, subject_code ASC, unit_number ASC').all();
      }
      res.json({ syllabusUnits: units });
    }
  );

  router.post(
    '/syllabus',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty']),
    (req: AuthedRequest, res) => {
      const { department, semester, subject_code, subject_name, faculty_name, unit_number, unit_title, topics, lecture_hours, status } =
        req.body as Record<string, unknown>;
      if (!subject_code || !subject_name || !unit_title || !topics) {
        res.status(400).json({ error: 'Subject code, subject name, unit title, and topics are required' });
        return;
      }
      const result = db
        .prepare(
          `INSERT INTO syllabus_units (department, semester, subject_code, subject_name, faculty_name, unit_number, unit_title, topics, lecture_hours, status, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          String(department || req.user!.department),
          String(semester || 'Semester 5'),
          String(subject_code).trim().toUpperCase(),
          String(subject_name).trim(),
          String(faculty_name || req.user!.name),
          Math.max(1, Number(unit_number || 1)),
          String(unit_title).trim(),
          String(topics).trim(),
          Math.max(1, Number(lecture_hours || 8)),
          String(status || 'Upcoming'),
          new Date().toISOString()
        );
      logAudit(req.user!, 'ADD_SYLLABUS_UNIT', 'Syllabus', String(result.lastInsertRowid), `${String(subject_code)} Unit ${String(unit_number)}`);
      res.status(201).json({ id: result.lastInsertRowid });
    }
  );

  router.patch(
    '/syllabus/:id',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const { status } = req.body as { status?: 'Completed' | 'In Progress' | 'Upcoming' };
      if (!status) {
        res.status(400).json({ error: 'Unit status is required' });
        return;
      }
      db.prepare('UPDATE syllabus_units SET status = ?, updated_at = ? WHERE id = ?').run(status, new Date().toISOString(), id);
      logAudit(req.user!, 'UPDATE_SYLLABUS_UNIT', 'Syllabus', String(id), `Status=${status}`);
      res.json({ ok: true });
    }
  );

  // ==================== PRESENTATION & OUTPUT SCREENSHOTS DOWNLOAD ====================
  router.get('/presentation/ppt', (_req, res) => {
    const candidates = [
      path.resolve(process.cwd(), 'public/presentation/Visioncampus_Presentation.pptx'),
      path.resolve(process.cwd(), 'dist/presentation/Visioncampus_Presentation.pptx'),
    ];
    const target = candidates.find((p) => fs.existsSync(p));
    if (!target) {
      res.status(404).json({ error: 'Presentation file not found' });
      return;
    }
    const buf = fs.readFileSync(target);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    res.setHeader('Content-Disposition', 'attachment; filename="Visioncampus_Presentation.pptx"');
    res.send(buf);
  });

  router.get('/presentation/screenshots-zip', async (_req, res) => {
    const candidates = [
      path.resolve(process.cwd(), 'public/presentation/screenshots'),
      path.resolve(process.cwd(), 'dist/presentation/screenshots'),
    ];
    const dir = candidates.find((p) => fs.existsSync(p));
    if (!dir) {
      res.status(404).json({ error: 'Output screenshots directory not found' });
      return;
    }
    const zip = new JSZip();
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
    for (const file of files) {
      zip.file(file, fs.readFileSync(path.join(dir, file)));
    }
    const zipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="Visioncampus_Output_Pictures.zip"');
    res.send(zipBuf);
  });

  router.get('/export/edited-files.zip', async (_req, res) => {
    const files = [
      'src/database/db.ts',
      'src/backend/apiRouter.ts',
      'src/frontend/App.tsx',
      'src/frontend/components/AdminModules.tsx',
    ];
    const zip = new JSZip();
    for (const rel of files) {
      const fullPath = path.resolve(process.cwd(), rel);
      if (fs.existsSync(fullPath)) {
        zip.file(rel, fs.readFileSync(fullPath));
      }
    }
    const zipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="Visioncampus_Edited_Files.zip"');
    res.send(zipBuf);
  });

  return router;
}
