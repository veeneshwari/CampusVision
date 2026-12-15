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
import { ROLE_LABELS, type UserProfile, type UserRole } from '../types/visioncampus.ts';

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
async function getCachedQrDataUrl(text: string, width = 260): Promise<string> {
  const effectiveWidth = Math.max(width, 260);
  const key = `${effectiveWidth}:${text}`;
  const cached = qrDataUrlCache.get(key);
  if (cached) return cached;
  const url = await QRCode.toDataURL(text, { width: effectiveWidth, margin: 2, errorCorrectionLevel: 'M' });
  if (qrDataUrlCache.size > 400) {
    qrDataUrlCache.clear();
  }
  qrDataUrlCache.set(key, url);
  return url;
}

function extractGatePassCode(raw: string): string {
  return extractEventQrToken(raw);
}

function getPublicPortalBaseUrl(): string | null {
  const candidate = String(process.env.PUBLIC_PORTAL_URL || '').trim().replace(/\/+$/, '');
  if (!candidate || !/^https?:\/\//i.test(candidate)) return null;
  if (/ais-dev|ais-pre|localhost|127\.0\.0\.1/i.test(candidate)) return null;
  return candidate;
}

interface GatePassQrInfo {
  studentName?: unknown;
  idOrRoll?: unknown;
  passType?: unknown;
  status?: unknown;
}

interface EventCheckinQrInfo {
  title?: unknown;
  eventDate?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  venue?: unknown;
}

interface EventRegQrInfo {
  participantName?: unknown;
  orgOrDept?: unknown;
  eventTitle?: unknown;
  checkedIn?: unknown;
}

function toGatePassQrInfo(row?: Record<string, unknown> | null): GatePassQrInfo | undefined {
  if (!row) return undefined;
  return {
    studentName: row.student_name,
    idOrRoll: Number(row.is_external_visitor) === 1 ? row.visitor_roll_id || row.external_college : row.roll_or_emp_id || row.visitor_roll_id,
    passType: row.pass_type,
    status: row.status,
  };
}

function toEventCheckinQrInfo(ev?: Record<string, unknown> | null): EventCheckinQrInfo | undefined {
  if (!ev) return undefined;
  return {
    title: ev.title,
    eventDate: ev.event_date,
    startTime: ev.start_time,
    endTime: ev.end_time,
    venue: ev.venue_room,
  };
}

function toEventRegQrInfo(row?: Record<string, unknown> | null): EventRegQrInfo | undefined {
  if (!row) return undefined;
  return {
    participantName: row.participant_name,
    orgOrDept: Number(row.is_external) === 1 ? row.external_college || row.department : row.department,
    eventTitle: row.event_title,
    checkedIn: row.checked_in,
  };
}

function buildGatePassQrText(_req: Request, qrToken: string, info?: GatePassQrInfo): string {
  const publicBase = getPublicPortalBaseUrl();
  if (publicBase) {
    return `${publicBase}/?gatepass=${encodeURIComponent(qrToken)}`;
  }
  const lines = ['VISIONCAMPUS GATE PASS', `Token: ${qrToken}`];
  const name = String(info?.studentName || '').trim();
  const idVal = String(info?.idOrRoll || '').trim();
  const passType = String(info?.passType || '').trim();
  const status = String(info?.status || '').trim();
  if (name) lines.push(`Name: ${name}`);
  if (idVal) lines.push(`ID: ${idVal}`);
  const metaParts: string[] = [];
  if (passType) metaParts.push(`Type: ${passType}`);
  if (status) metaParts.push(`Status: ${status}`);
  if (metaParts.length > 0) lines.push(metaParts.join(' | '));
  return lines.join('\n');
}

function buildEventCheckinQrText(_req: Request, secret: string, info?: EventCheckinQrInfo): string {
  const publicBase = getPublicPortalBaseUrl();
  if (publicBase) {
    return `${publicBase}/?event_checkin=${encodeURIComponent(secret)}`;
  }
  const lines = ['VISIONCAMPUS EVENT ATTENDANCE', `Code: ${secret}`];
  const title = String(info?.title || '').trim();
  const eventDate = String(info?.eventDate || '').trim();
  const startTime = String(info?.startTime || '').trim();
  const endTime = String(info?.endTime || '').trim();
  const venue = String(info?.venue || '').trim();
  if (title) lines.push(`Event: ${title}`);
  if (eventDate) {
    const timeRange = startTime && endTime ? ` ${startTime}-${endTime}` : startTime ? ` ${startTime}` : '';
    lines.push(`Date: ${eventDate}${timeRange}`);
  }
  if (venue) lines.push(`Venue: ${venue}`);
  return lines.join('\n');
}

function buildEventRegQrText(_req: Request, regCode: string, info?: EventRegQrInfo): string {
  const publicBase = getPublicPortalBaseUrl();
  if (publicBase) {
    return `${publicBase}/?event_reg=${encodeURIComponent(regCode)}`;
  }
  const lines = ['VISIONCAMPUS EVENT PASS', `Reg: ${regCode}`];
  const pName = String(info?.participantName || '').trim();
  const org = String(info?.orgOrDept || '').trim();
  const eventTitle = String(info?.eventTitle || '').trim();
  if (pName) lines.push(`Name: ${pName}`);
  if (org) lines.push(`Org: ${org}`);
  if (eventTitle) lines.push(`Event: ${eventTitle}`);
  if (info?.checkedIn !== undefined) {
    lines.push(`Status: ${Number(info.checkedIn) === 1 ? 'Checked In' : 'Registered'}`);
  }
  return lines.join('\n');
}

function extractEventQrToken(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('/')) {
    try {
      const parsed = new URL(trimmed, 'https://visioncampus.app');
      const ec = parsed.searchParams.get('event_checkin');
      if (ec && ec.trim()) return ec.trim();
      const er = parsed.searchParams.get('event_reg');
      if (er && er.trim()) return er.trim();
      const gp = parsed.searchParams.get('gatepass');
      if (gp && gp.trim()) return gp.trim();
    } catch {
      // fall through
    }
  }
  const paramMatch = trimmed.match(/[?&](?:event_checkin|event_reg|gatepass)=([^&#\s]+)/i);
  if (paramMatch?.[1]) {
    try {
      return decodeURIComponent(paramMatch[1]).trim();
    } catch {
      return paramMatch[1].trim();
    }
  }
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { regCode?: string; secret?: string; token?: string; idCard?: string };
      if (parsed.regCode) return String(parsed.regCode).trim();
      if (parsed.secret) return String(parsed.secret).trim();
      if (parsed.token) return String(parsed.token).trim();
      if (parsed.idCard) return String(parsed.idCard).trim();
    } catch {
      // keep raw
    }
  }
  const lineTokenMatch = trimmed.match(/(?:^|\n)\s*(?:Token|Code|Reg):\s*([^\s\r\n]+)/i);
  if (lineTokenMatch?.[1]) return lineTokenMatch[1].trim();
  const vcTokenMatch = trimmed.match(/\b(VC-(?:GP|EXT|REG|EVT)-[A-Z0-9-]+)\b/i);
  if (vcTokenMatch?.[1]) return vcTokenMatch[1].trim();
  return trimmed;
}

function recordGatePassTracking(
  gatePassId: number,
  eventType: 'qr_exit' | 'qr_return' | 'qr_entry' | 'geofence_exit' | 'geofence_return' | 'gps_ping' | 'auto_tracker',
  lat: number | null,
  lng: number | null,
  distanceMeters: number | null,
  withinCampus: number,
  note: string,
  recordedBy: string
) {
  db.prepare(
    `INSERT INTO gate_pass_tracking_logs (gate_pass_id, event_type, lat, lng, distance_meters, within_campus, note, recorded_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(gatePassId, eventType, lat, lng, distanceMeters, withinCampus ? 1 : 0, note, recordedBy, new Date().toISOString());
}

function getGatePassTrackingLogs(gatePassId: number) {
  return db
    .prepare('SELECT * FROM gate_pass_tracking_logs WHERE gate_pass_id = ? ORDER BY id DESC LIMIT 30')
    .all(gatePassId) as Array<Record<string, unknown>>;
}

function attachTrackingLogs<T extends Record<string, unknown>>(passes: T[]): Array<T & { tracking_logs: Array<Record<string, unknown>> }> {
  if (passes.length === 0) return [];
  const ids = passes.map((p) => Number(p.id)).filter((id) => Number.isFinite(id) && id > 0);
  if (ids.length === 0) return passes.map((p) => ({ ...p, tracking_logs: [] }));
  const placeholders = ids.map(() => '?').join(',');
  const logs = db
    .prepare(`SELECT * FROM gate_pass_tracking_logs WHERE gate_pass_id IN (${placeholders}) ORDER BY id DESC`)
    .all(...ids) as Array<Record<string, unknown>>;
  const byPass = new Map<number, Array<Record<string, unknown>>>();
  for (const log of logs) {
    const gpId = Number(log.gate_pass_id);
    const arr = byPass.get(gpId) || [];
    if (arr.length < 25) {
      arr.push(log);
      byPass.set(gpId, arr);
    }
  }
  return passes.map((p) => ({
    ...p,
    tracking_logs: byPass.get(Number(p.id)) || [],
  }));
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
    latecomer_cutoff_time: map.latecomer_cutoff_time || '08:20',
    ml_auto_triage: map.ml_auto_triage !== 'false',
  };
}

function buildMonthlyLateCountMap(): Map<string, number> {
  const rows = db.prepare('SELECT user_id, person_name, date FROM latecomers').all() as Array<{
    user_id: number | null;
    person_name: string;
    date: string;
  }>;
  const counts = new Map<string, number>();
  for (const r of rows) {
    const month = String(r.date || '').slice(0, 7);
    const personKey = r.user_id ? `u:${r.user_id}` : `n:${String(r.person_name).trim().toLowerCase()}`;
    const key = `${personKey}|${month}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

function enrichLatecomerRows(rows: Array<Record<string, unknown>>) {
  const monthCounts = buildMonthlyLateCountMap();
  return rows.map((r) => {
    const month = String(r.date || '').slice(0, 7);
    const personKey = r.user_id ? `u:${r.user_id}` : `n:${String(r.person_name || '').trim().toLowerCase()}`;
    const monthlyCount = Math.max(monthCounts.get(`${personKey}|${month}`) || 0, Number(r.monthly_late_count || 1));
    const isStudent = r.role_type !== 'staff';
    const leaveDaysDeducted = isStudent ? Math.floor(monthlyCount / 6) : 0;
    const pred = predictLatecomerRisk({
      priorLateCount: Math.max(Number(r.repeat_count || 1), monthlyCount),
      avgMinutesLate: Number(r.minutes_late || 15),
      morningFlag: r.shift === 'Shift 2' ? 0 : 1,
      commuteKm: 11,
      attendancePct: Number(r.attendance_pct || 82),
      idHoldCount: Number(r.id_card_collected || 0),
    });
    return {
      ...r,
      shift: r.shift === 'Shift 2' ? 'Shift 2' : 'Shift 1',
      entry_mode: r.entry_mode === 'scanned' ? 'scanned' : 'manual',
      scanned_id_code: r.scanned_id_code ? String(r.scanned_id_code) : null,
      roll_or_emp_id: r.roll_or_emp_id ? String(r.roll_or_emp_id) : null,
      monthly_late_count: monthlyCount,
      leave_days_deducted: leaveDaysDeducted,
      leave_penalty_applied: isStudent && monthlyCount >= 6 ? 1 : 0,
      ml_risk_score: pred.probability,
      ml_risk_tier: pred.riskTier,
    };
  });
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

function getLocalDateAndTimeStrings(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return { dateStr: `${y}-${m}-${d}`, timeStr: `${hh}:${mm}`, isoStr: now.toISOString() };
}

function notifyGatePassStakeholders(title: string, message: string) {
  pushNotification('super_admin', null, title, message, 'Gate Pass');
  pushNotification('campus_admin', null, title, message, 'Gate Pass');
  pushNotification('hod', null, title, message, 'Gate Pass');
}

function syncAutoTrackedGatePasses() {
  const { dateStr: todayStr, timeStr: nowTime, isoStr: nowIso } = getLocalDateAndTimeStrings();
  const candidates = db
    .prepare(
      `SELECT g.*, u.roll_or_emp_id
       FROM gate_passes g
       LEFT JOIN users u ON g.user_id = u.id
       WHERE COALESCE(g.is_external_visitor, 0) = 0
         AND g.status IN ('Approved', 'Exited')
         AND (g.tracking_mode = 'geofence' OR g.pass_type IN ('Inter-College', 'Official'))`
    )
    .all() as Array<{
    id: number;
    user_id: number;
    student_name: string;
    roll_or_emp_id?: string;
    department: string;
    pass_type: string;
    destination: string | null;
    pass_date: string | null;
    departure_time: string;
    expected_return: string;
    actual_exit_time: string | null;
    actual_return_time: string | null;
    timer_minutes: number;
    timer_started_at: string | null;
    timer_expires_at: string | null;
    qr_token: string;
    status: string;
    exit_notified: number;
    overdue_notified: number;
    created_at: string;
  }>;

  for (const p of candidates) {
    const pDate = p.pass_date || p.created_at.slice(0, 10);
    const hasStarted = pDate < todayStr || (pDate === todayStr && nowTime >= p.departure_time);
    const isPastReturn = pDate < todayStr || (pDate === todayStr && nowTime > p.expected_return);

    if (p.status === 'Approved' && hasStarted) {
      const [dh, dm] = p.departure_time.split(':').map(Number);
      const [eh, em] = p.expected_return.split(':').map(Number);
      const windowMins = !isNaN(dh) && !isNaN(eh) && eh * 60 + em > dh * 60 + dm ? eh * 60 + em - (dh * 60 + dm) : p.timer_minutes || 240;
      const startDt = new Date(`${pDate}T${p.departure_time}:00`);
      const startedAt = !isNaN(startDt.getTime()) ? startDt.toISOString() : nowIso;
      const endDt = new Date(`${pDate}T${p.expected_return}:00`);
      const expiresAt =
        !isNaN(endDt.getTime()) && endDt.getTime() > Date.parse(startedAt)
          ? endDt.toISOString()
          : new Date(Date.parse(startedAt) + windowMins * 60000).toISOString();

      const settings = getAppSettingsMap();
      db.prepare(
        `UPDATE gate_passes
         SET status = 'Exited',
             actual_exit_time = COALESCE(actual_exit_time, departure_time),
             auto_tracked = 1,
             geofence_verified = 1,
             timer_minutes = CASE WHEN timer_minutes > 0 THEN timer_minutes ELSE ? END,
             timer_started_at = COALESCE(timer_started_at, ?),
             timer_expires_at = COALESCE(timer_expires_at, ?),
             exit_notified = 1
         WHERE id = ?`
      ).run(windowMins, startedAt, expiresAt, p.id);

      recordGatePassTracking(
        p.id,
        'auto_tracker',
        settings.geofence_lat,
        settings.geofence_lng,
        0,
        1,
        `Scheduled auto-tracker started at ${p.departure_time} for ${p.destination || p.pass_type}`,
        'Scheduled Auto-Tracker'
      );

      if (!p.exit_notified) {
        notifyGatePassStakeholders(
          `Auto-Tracker Exit (${p.pass_type}): ${p.student_name}`,
          `${p.student_name} (${p.roll_or_emp_id || p.department}) scheduled window started at ${p.departure_time} for ${p.destination || 'off-campus event'}. Expected return: ${p.expected_return}.`
        );
      }
    }

    if ((p.status === 'Exited' || (p.status === 'Approved' && hasStarted)) && isPastReturn && !p.actual_return_time && !p.overdue_notified) {
      db.prepare('UPDATE gate_passes SET overdue_notified = 1 WHERE id = ?').run(p.id);
      notifyGatePassStakeholders(
        `Return Overdue Alert: ${p.student_name}`,
        `${p.student_name} (${p.roll_or_emp_id || p.department}) has not checked back inside campus geo-fence after expected return ${p.expected_return} (${p.destination || p.pass_type}).`
      );
    }
  }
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
        `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, wallet_balance, created_at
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
        `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, wallet_balance, created_at
         FROM users WHERE id = ?`
      )
      .get(req.user!.id);
    res.json({ user: row });
  });

  // Overview stats + settings + notifications
  router.get('/dashboard/bootstrap', requireAuth, async (req: AuthedRequest, res) => {
    syncAutoTrackedGatePasses();
    const user = req.user!;
    const settings = getAppSettingsMap();

    const totalStudents = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'student' AND status = 'active'").get() as { c: number }).c;
    const totalStaff = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role != 'student' AND status = 'active'").get() as { c: number }).c;
    const totalDepts = (db.prepare('SELECT COUNT(*) as c FROM departments').get() as { c: number }).c;
    const activePasses = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM gate_passes WHERE status IN ('Pending', 'Pending Faculty', 'Pending HOD', 'Pending Campus Admin', 'Approved', 'Exited', 'Checked In', 'Late Return')"
        )
        .get() as { c: number }
    ).c;
    const openComplaints = (db.prepare("SELECT COUNT(*) as c FROM complaints WHERE status IN ('Open', 'Assigned', 'In Progress')").get() as { c: number }).c;
    const todayDate = new Date().toISOString().slice(0, 10);
    const todayLatecomers = (db.prepare('SELECT COUNT(*) as c FROM latecomers WHERE date = ?').get(todayDate) as { c: number }).c;
    const upcomingEvents = (db.prepare("SELECT COUNT(*) as c FROM events WHERE status IN ('Approved', 'Pending HOD', 'Pending Coordinator', 'Pending Admin')").get() as { c: number }).c;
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
    syncAutoTrackedGatePasses();
    const user = req.user!;
    const role = user.role;
    const dept = user.department;
    const todayDate = new Date().toISOString().slice(0, 10);
    const settings = getAppSettingsMap();

    const totalStudents = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'student' AND status = 'active'").get() as { c: number }).c;
    const totalStaff = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role != 'student' AND status = 'active'").get() as { c: number }).c;
    const totalDepts = (db.prepare('SELECT COUNT(*) as c FROM departments').get() as { c: number }).c;
    const activePasses = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM gate_passes WHERE status IN ('Pending', 'Pending Faculty', 'Pending HOD', 'Pending Campus Admin', 'Approved', 'Exited', 'Checked In', 'Late Return')"
        )
        .get() as { c: number }
    ).c;
    const openComplaints = (db.prepare("SELECT COUNT(*) as c FROM complaints WHERE status IN ('Open', 'Assigned', 'In Progress')").get() as { c: number }).c;
    const todayLatecomers = (db.prepare('SELECT COUNT(*) as c FROM latecomers WHERE date = ?').get(todayDate) as { c: number }).c;
    const upcomingEvents = (db.prepare("SELECT COUNT(*) as c FROM events WHERE status IN ('Approved', 'Pending HOD', 'Pending Coordinator', 'Pending Admin')").get() as { c: number }).c;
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
              `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, wallet_balance, created_at
               FROM users WHERE department = ? OR role IN ('campus_admin', 'super_admin') ORDER BY id ASC`
            )
            .all(dept)
        : role === 'student'
        ? db
            .prepare(
              `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, wallet_balance, created_at
               FROM users WHERE id = ?`
            )
            .all(user.id)
        : db
            .prepare(
              `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, wallet_balance, created_at
               FROM users ORDER BY id ASC`
            )
            .all();

    const departments = ['super_admin', 'campus_admin'].includes(role)
      ? db
          .prepare(
            `SELECT d.*, u.name as hod_name
             FROM departments d
             LEFT JOIN users u ON d.hod_user_id = u.id
             ORDER BY d.code ASC`
          )
          .all()
      : [];

    const lateRows =
      role === 'hod' || role === 'faculty'
        ? db
            .prepare(
              `SELECT l.*, COALESCE(u.attendance_pct, 82) as attendance_pct, u.roll_or_emp_id
               FROM latecomers l LEFT JOIN users u ON l.user_id = u.id
               WHERE l.department = ? ORDER BY l.date DESC, l.id DESC`
            )
            .all(dept)
        : role === 'student'
        ? db
            .prepare(
              `SELECT l.*, COALESCE(u.attendance_pct, 85) as attendance_pct, u.roll_or_emp_id
               FROM latecomers l LEFT JOIN users u ON l.user_id = u.id
               WHERE l.user_id = ? ORDER BY l.date DESC, l.id DESC`
            )
            .all(user.id)
        : db
            .prepare(
              `SELECT l.*, COALESCE(u.attendance_pct, 82) as attendance_pct, u.roll_or_emp_id
               FROM latecomers l LEFT JOIN users u ON l.user_id = u.id
               ORDER BY l.date DESC, l.id DESC`
            )
            .all();

    const latecomers = enrichLatecomerRows(lateRows as Array<Record<string, unknown>>);

    const classrooms =
      role === 'student'
        ? []
        : role === 'hod' || role === 'faculty'
        ? db.prepare("SELECT * FROM classrooms WHERE room_type IN ('Seminar Hall', 'Auditorium') ORDER BY building ASC, room_code ASC").all()
        : db.prepare('SELECT * FROM classrooms ORDER BY building ASC, room_code ASC').all();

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
              `SELECT g.*, u.roll_or_emp_id, u.phone, e.title as event_title
               FROM gate_passes g
               LEFT JOIN users u ON g.user_id = u.id
               LEFT JOIN events e ON g.event_id = e.id
               WHERE g.user_id = ? AND COALESCE(g.is_external_visitor, 0) = 0
               ORDER BY g.id DESC`
            )
            .all(user.id)
        : role === 'hod' || role === 'faculty'
        ? db
            .prepare(
              `SELECT g.*, u.roll_or_emp_id, u.phone, e.title as event_title
               FROM gate_passes g
               LEFT JOIN users u ON g.user_id = u.id
               LEFT JOIN events e ON g.event_id = e.id
               WHERE (g.department = ? OR g.user_id = ?) AND COALESCE(g.is_external_visitor, 0) = 0
               ORDER BY g.id DESC`
            )
            .all(dept, user.id)
        : db
            .prepare(
              `SELECT g.*, u.roll_or_emp_id, u.phone, e.title as event_title
               FROM gate_passes g
               LEFT JOIN users u ON g.user_id = u.id
               LEFT JOIN events e ON g.event_id = e.id
               ORDER BY g.id DESC`
            )
            .all();

    const gatePasses = attachTrackingLogs(
      await Promise.all(
        (gpRows as Array<Record<string, unknown>>).map(async (r) => ({
          ...r,
          qr_data_url: await getCachedQrDataUrl(buildGatePassQrText(req, String(r.qr_token), toGatePassQrInfo(r)), 220),
        }))
      )
    );

    const evRows = (
      role === 'student'
        ? db
            .prepare(
              `SELECT e.*,
                (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id) as registered_count,
                (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id AND r.checked_in = 1) as checked_in_count
               FROM events e WHERE e.status = 'Approved' ORDER BY e.event_date ASC, e.id DESC`
            )
            .all()
        : db
            .prepare(
              `SELECT e.*,
                (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id) as registered_count,
                (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id AND r.checked_in = 1) as checked_in_count
               FROM events e ORDER BY e.event_date ASC, e.id DESC`
            )
            .all()
    ) as Array<Record<string, unknown>>;

    const events = await Promise.all(
      evRows.map(async (ev) => {
        const forecast = predictEventTurnout(String(ev.category), Number(ev.max_participants), String(ev.event_date));
        return {
          ...ev,
          ml_predicted_turnout: forecast.predictedAttendance,
          attendance_qr_url: await getCachedQrDataUrl(
            buildEventCheckinQrText(req, String(ev.attendance_qr_secret), toEventCheckinQrInfo(ev)),
            220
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
        qr_data_url: await getCachedQrDataUrl(buildEventRegQrText(req, String(r.registration_qr), toEventRegQrInfo(r)), 220),
      }))
    );

    const compRows =
      role === 'student'
        ? []
        : role === 'maintenance'
        ? db
            .prepare(
              `SELECT * FROM complaints
               WHERE COALESCE(routed_stage, 'campus_admin') = 'maintenance' OR assigned_to_id = ?
               ORDER BY id DESC`
            )
            .all(user.id)
        : role === 'security' || role === 'event_coordinator'
        ? db.prepare('SELECT * FROM complaints WHERE reporter_id = ? ORDER BY id DESC').all(user.id)
        : role === 'hod' || role === 'faculty'
        ? db.prepare('SELECT * FROM complaints WHERE department = ? OR reporter_id = ? ORDER BY id DESC').all(dept, user.id)
        : role === 'campus_admin'
        ? db.prepare("SELECT * FROM complaints WHERE COALESCE(routed_stage, 'campus_admin') != 'hod' ORDER BY id DESC").all()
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
    const canLibraryServices = ['super_admin', 'campus_admin', 'student'].includes(role);
    const libraryBooks = canLibraryServices ? db.prepare('SELECT * FROM library_books ORDER BY title ASC').all() : [];
    const libraryIssues = canLibraryServices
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
        ? db
            .prepare(
              `SELECT * FROM syllabus_units WHERE department = ?
               ORDER BY CASE semester_term WHEN 'Current' THEN 0 WHEN 'Previous' THEN 1 ELSE 2 END, subject_code ASC, unit_number ASC`
            )
            .all(dept)
        : db
            .prepare(
              `SELECT * FROM syllabus_units
               ORDER BY CASE semester_term WHEN 'Current' THEN 0 WHEN 'Previous' THEN 1 ELSE 2 END, department ASC, subject_code ASC, unit_number ASC`
            )
            .all()
      : [];

    const syllabusNotes = canAcademicServices
      ? role === 'student' || role === 'hod' || role === 'faculty'
        ? db.prepare('SELECT * FROM syllabus_notes WHERE department = ? ORDER BY id DESC').all(dept)
        : db.prepare('SELECT * FROM syllabus_notes ORDER BY id DESC').all()
      : [];

    const auditLogs = ['super_admin', 'campus_admin', 'hod'].includes(role)
      ? db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100').all()
      : [];

    const walletRow = db
      .prepare('SELECT COALESCE(wallet_balance, 0) as wallet_balance FROM users WHERE id = ?')
      .get(user.id) as { wallet_balance: number } | undefined;
    const walletBalance = Number(walletRow?.wallet_balance ?? 0);
    const walletTransactions = db
      .prepare('SELECT * FROM wallet_transactions WHERE user_id = ? ORDER BY id DESC LIMIT 15')
      .all(user.id);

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
      walletBalance,
      walletTransactions,
      feedbackEntries,
      hallTickets,
      libraryBooks,
      libraryIssues,
      examResults,
      fees,
      placement,
      syllabusUnits,
      syllabusNotes,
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
          `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, wallet_balance, created_at
           FROM users WHERE department = ? OR role IN ('campus_admin', 'super_admin') ORDER BY id ASC`
        )
        .all(dept);
    } else if (role === 'student') {
      rows = db
        .prepare(
          `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, wallet_balance, created_at
           FROM users WHERE id = ?`
        )
        .all(req.user!.id);
    } else {
      rows = db
        .prepare(
          `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, wallet_balance, created_at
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
    if (String(role) === 'student' && req.user!.role !== 'super_admin') {
      res.status(403).json({ error: 'Only Super Admin can create student accounts.' });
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
    if ((existing.role === 'student' || String(role || '') === 'student') && req.user!.role !== 'super_admin') {
      res.status(403).json({ error: 'Only Super Admin can create or modify student accounts.' });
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

  router.get('/departments', requireAuth, requireRoles(['super_admin', 'campus_admin']), (_req, res) => {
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
    if (user.role === 'hod' || user.role === 'faculty') {
      rows = db
        .prepare(
          `SELECT l.*, COALESCE(u.attendance_pct, 82) as attendance_pct, u.roll_or_emp_id
           FROM latecomers l LEFT JOIN users u ON l.user_id = u.id
           WHERE l.department = ? ORDER BY l.date DESC, l.id DESC`
        )
        .all(user.department);
    } else if (user.role === 'student') {
      rows = db
        .prepare(
          `SELECT l.*, COALESCE(u.attendance_pct, 85) as attendance_pct, u.roll_or_emp_id
           FROM latecomers l LEFT JOIN users u ON l.user_id = u.id
           WHERE l.user_id = ? ORDER BY l.date DESC, l.id DESC`
        )
        .all(user.id);
    } else {
      rows = db
        .prepare(
          `SELECT l.*, COALESCE(u.attendance_pct, 82) as attendance_pct, u.roll_or_emp_id
           FROM latecomers l LEFT JOIN users u ON l.user_id = u.id
           ORDER BY l.date DESC, l.id DESC`
        )
        .all();
    }

    const enriched = enrichLatecomerRows(rows as Array<Record<string, unknown>>);
    res.json({ latecomers: enriched });
  });

  router.get(
    '/latecomers/scan-lookup/:code',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'security']),
    (req: AuthedRequest, res) => {
      const code = decodeURIComponent(String(req.params.code || '')).trim();
      if (!code) {
        res.status(400).json({ error: 'College ID card code is required' });
        return;
      }

      const person = db
        .prepare(
          `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, status
           FROM users
           WHERE LOWER(roll_or_emp_id) = LOWER(?) OR LOWER(email) = LOWER(?)`
        )
        .get(code, code) as
        | {
            id: number;
            name: string;
            email: string;
            role: string;
            department: string;
            roll_or_emp_id: string;
            phone: string;
            semester_or_designation: string;
            attendance_pct: number;
            status: string;
          }
        | undefined;

      if (!person) {
        res.status(404).json({ error: `No student or staff ID card found matching "${code}"` });
        return;
      }

      const now = new Date();
      const arrivalTime = now.toTimeString().slice(0, 5);
      const totalNowMins = now.getHours() * 60 + now.getMinutes();
      const autoShift: 'Shift 1' | 'Shift 2' = totalNowMins >= 12 * 60 + 30 ? 'Shift 2' : 'Shift 1';
      const cutoffMins = autoShift === 'Shift 2' ? 13 * 60 : 8 * 60 + 20;
      const autoMinutesLate = Math.max(1, totalNowMins - cutoffMins);
      const monthPrefix = now.toISOString().slice(0, 7);

      const monthlyRow = db
        .prepare('SELECT COUNT(*) as c FROM latecomers WHERE SUBSTR(date, 1, 7) = ? AND (user_id = ? OR LOWER(person_name) = LOWER(?))')
        .get(monthPrefix, person.id, person.name) as { c: number };

      res.json({
        person,
        measured: {
          entry_mode: 'scanned',
          scanned_id_code: person.roll_or_emp_id,
          shift: autoShift,
          cutoff_time: autoShift === 'Shift 2' ? '13:00' : '08:20',
          arrival_time: arrivalTime,
          minutes_late: autoMinutesLate,
          monthly_prior_count: monthlyRow.c,
          next_monthly_count: monthlyRow.c + 1,
          will_trigger_leave: person.role === 'student' && (monthlyRow.c + 1) >= 6 && (monthlyRow.c + 1) % 6 === 0,
        },
      });
    }
  );

  router.post(
    '/latecomers',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'security']),
    (req: AuthedRequest, res) => {
      const {
        user_id,
        person_name,
        role_type,
        department,
        shift,
        arrival_time,
        minutes_late,
        id_card_collected,
        reason,
        date,
        entry_mode,
        scanned_id_code,
      } = req.body as Record<string, unknown>;

      const normalizedEntryMode: 'scanned' | 'manual' = entry_mode === 'scanned' ? 'scanned' : 'manual';
      const rawScanCode = scanned_id_code ? String(scanned_id_code).trim() : '';

      let matchedUser:
        | { id: number; name: string; role: string; department: string; roll_or_emp_id: string }
        | undefined;

      if (rawScanCode) {
        matchedUser = db
          .prepare('SELECT id, name, role, department, roll_or_emp_id FROM users WHERE LOWER(roll_or_emp_id) = LOWER(?)')
          .get(rawScanCode) as
          | { id: number; name: string; role: string; department: string; roll_or_emp_id: string }
          | undefined;
      }
      if (!matchedUser && user_id) {
        matchedUser = db
          .prepare('SELECT id, name, role, department, roll_or_emp_id FROM users WHERE id = ?')
          .get(Number(user_id)) as
          | { id: number; name: string; role: string; department: string; roll_or_emp_id: string }
          | undefined;
      }
      if (!matchedUser && person_name) {
        matchedUser = db
          .prepare('SELECT id, name, role, department, roll_or_emp_id FROM users WHERE LOWER(name) = LOWER(?)')
          .get(String(person_name).trim()) as
          | { id: number; name: string; role: string; department: string; roll_or_emp_id: string }
          | undefined;
      }

      if (normalizedEntryMode === 'scanned' && rawScanCode && !matchedUser && !person_name) {
        res.status(404).json({ error: `Scanned ID "${rawScanCode}" was not found in the campus directory` });
        return;
      }

      const cleanName = matchedUser ? matchedUser.name : String(person_name || '').trim();
      const resolvedDepartment = matchedUser ? matchedUser.department : String(department || '').trim();
      const now = new Date();
      const resolvedArrivalTime =
        arrival_time && String(arrival_time).trim()
          ? String(arrival_time).trim()
          : now.toTimeString().slice(0, 5);

      if (!cleanName || !resolvedDepartment || !resolvedArrivalTime) {
        res.status(400).json({ error: 'Person name, department, and arrival time are required' });
        return;
      }

      const resolvedUserId = matchedUser ? matchedUser.id : user_id ? Number(user_id) : null;
      const resolvedScannedCode =
        normalizedEntryMode === 'scanned'
          ? matchedUser?.roll_or_emp_id || rawScanCode || null
          : null;

      const normalizedRoleType =
        role_type === 'staff' || (matchedUser && matchedUser.role !== 'student' && role_type !== 'student')
          ? 'staff'
          : 'student';

      const [hhStr, mmStr] = resolvedArrivalTime.split(':');
      const hh = Number(hhStr);
      const mm = Number(mmStr);
      const arrivalTotalMins = Number.isFinite(hh) && Number.isFinite(mm) ? hh * 60 + mm : NaN;

      const normalizedShift: 'Shift 1' | 'Shift 2' =
        shift === 'Shift 2'
          ? 'Shift 2'
          : shift === 'Shift 1'
          ? 'Shift 1'
          : Number.isFinite(arrivalTotalMins) && arrivalTotalMins >= 12 * 60 + 30
          ? 'Shift 2'
          : 'Shift 1';

      const cutoffMinutes = normalizedShift === 'Shift 2' ? 13 * 60 : 8 * 60 + 20;
      const computedMinutesLate =
        Number.isFinite(arrivalTotalMins) && arrivalTotalMins > cutoffMinutes
          ? arrivalTotalMins - cutoffMinutes
          : Math.max(1, Number(minutes_late || 1));

      const entryDate = String(date || now.toISOString().slice(0, 10));
      const monthPrefix = entryDate.slice(0, 7);

      const existingCountRow = db
        .prepare('SELECT COUNT(*) as c FROM latecomers WHERE LOWER(person_name) = LOWER(?)')
        .get(cleanName) as { c: number };
      const repeatCount = existingCountRow.c + 1;

      const monthlyCountRow = resolvedUserId
        ? (db
            .prepare('SELECT COUNT(*) as c FROM latecomers WHERE SUBSTR(date, 1, 7) = ? AND (user_id = ? OR LOWER(person_name) = LOWER(?))')
            .get(monthPrefix, resolvedUserId, cleanName) as { c: number })
        : (db
            .prepare('SELECT COUNT(*) as c FROM latecomers WHERE SUBSTR(date, 1, 7) = ? AND LOWER(person_name) = LOWER(?)')
            .get(monthPrefix, cleanName) as { c: number });

      const monthlyLateCount = monthlyCountRow.c + 1;
      const leavePenaltyApplied = normalizedRoleType === 'student' && monthlyLateCount >= 6 ? 1 : 0;
      const leaveDaysDeducted = normalizedRoleType === 'student' ? Math.floor(monthlyLateCount / 6) : 0;
      const triggeredNewLeave = normalizedRoleType === 'student' && monthlyLateCount >= 6 && monthlyLateCount % 6 === 0;

      const defaultReason =
        normalizedEntryMode === 'scanned'
          ? `ID Card Scanned (${resolvedScannedCode || cleanName}) · Auto-measured (${normalizedShift})`
          : `Manual Entry · Late arrival (${normalizedShift})`;

      const result = db
        .prepare(
          `INSERT INTO latecomers (user_id, person_name, role_type, department, shift, arrival_time, minutes_late, id_card_collected, id_card_returned, reason, date, logged_by, repeat_count, monthly_late_count, leave_penalty_applied, entry_mode, scanned_id_code)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          resolvedUserId,
          cleanName,
          normalizedRoleType,
          resolvedDepartment,
          normalizedShift,
          resolvedArrivalTime,
          computedMinutesLate,
          id_card_collected === false ? 0 : 1,
          String(reason || '').trim() || defaultReason,
          entryDate,
          req.user!.name,
          repeatCount,
          monthlyLateCount,
          leavePenaltyApplied,
          normalizedEntryMode,
          resolvedScannedCode
        );

      if (triggeredNewLeave) {
        pushNotification(
          'super_admin',
          null,
          `1-Day Monthly Leave Applied (${resolvedDepartment})`,
          `${cleanName} reached ${monthlyLateCount} late arrivals in ${monthPrefix}. ${leaveDaysDeducted} day(s) of leave automatically applied.`,
          'Latecomer'
        );
      } else if (normalizedRoleType === 'student' && monthlyLateCount === 5) {
        pushNotification(
          'super_admin',
          null,
          `Final Warning: 5/5 Monthly Lates (${resolvedDepartment})`,
          `${cleanName} has 5 late arrivals in ${monthPrefix}. Next repeat (6th day) applies 1 day leave.`,
          'Latecomer'
        );
        pushNotification(
          'hod',
          null,
          `Final Warning: 5/5 Monthly Lates (${resolvedDepartment})`,
          `${cleanName} has 5 late arrivals in ${monthPrefix}. Next repeat (6th day) applies 1 day leave.`,
          'Latecomer'
        );
      } else if (repeatCount >= 3) {
        pushNotification(
          'hod',
          null,
          `Repeat Latecomer Alert (${resolvedDepartment})`,
          `${cleanName} has recorded ${repeatCount} late arrivals.`,
          'Latecomer'
        );
      }

      logAudit(
        req.user!,
        'LOG_LATECOMER',
        'Latecomer',
        String(result.lastInsertRowid),
        `[${normalizedEntryMode === 'scanned' ? 'ID SCANNED' : 'MANUAL ENTRY'}] Logged ${cleanName} (${normalizedShift}, ${computedMinutesLate}m late, monthly=${monthlyLateCount}${leavePenaltyApplied ? ', 1-Day Leave' : ''})`
      );
      retrainMLFromDatabase();
      res.status(201).json({
        id: Number(result.lastInsertRowid),
        entry_mode: normalizedEntryMode,
        scanned_id_code: resolvedScannedCode,
        person_name: cleanName,
        department: resolvedDepartment,
        role_type: normalizedRoleType,
        shift: normalizedShift,
        arrival_time: resolvedArrivalTime,
        minutes_late: computedMinutesLate,
        repeat_count: repeatCount,
        monthly_late_count: monthlyLateCount,
        leave_penalty_applied: leavePenaltyApplied,
        leave_days_deducted: leaveDaysDeducted,
        triggered_new_leave: triggeredNewLeave,
      });
    }
  );

  router.patch(
    '/latecomers/:id/collect-id',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'security']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      db.prepare('UPDATE latecomers SET id_card_collected = 1, id_card_returned = 0 WHERE id = ?').run(id);
      logAudit(req.user!, 'COLLECT_ID_CARD', 'Latecomer', String(id), 'Detained campus ID card at desk');
      res.json({ ok: true });
    }
  );

  router.patch(
    '/latecomers/:id/return-id',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'security']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      db.prepare('UPDATE latecomers SET id_card_returned = 1 WHERE id = ?').run(id);
      logAudit(req.user!, 'RETURN_ID_CARD', 'Latecomer', String(id), 'Returned confiscated campus ID card');
      res.json({ ok: true });
    }
  );

  // ==================== MODULE 2: CLASSROOM INFORMATION ====================
  router.get(
    '/classrooms',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'event_coordinator']),
    (_req, res) => {
      const rows = db.prepare('SELECT * FROM classrooms ORDER BY building ASC, room_code ASC').all();
      res.json({ classrooms: rows });
    }
  );

  router.post(
    '/classrooms',
    requireAuth,
    requireRoles(['super_admin']),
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
    requireRoles(['super_admin']),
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
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty']),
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

      const isDirectAdmin = req.user!.role === 'campus_admin' || req.user!.role === 'super_admin';
      const isHodRequester = req.user!.role === 'hod';
      const initialStatus = isDirectAdmin ? 'Approved' : isHodRequester ? 'HOD Approved' : 'Pending';
      const initialReviewer = isDirectAdmin || isHodRequester ? req.user!.name : null;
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
          initialReviewer,
          String(notes || ''),
          new Date().toISOString()
        );

      if (isHodRequester) {
        pushNotification(
          'campus_admin',
          null,
          `HOD Hall Booking Request: ${room.room_code}`,
          `${req.user!.name} (HOD · ${req.user!.department}) requested ${room.room_code} on ${String(booking_date)} (${String(start_time)}–${String(end_time)}) for Campus Admin approval.`,
          'Hall Booking'
        );
      } else if (!isDirectAdmin) {
        pushNotification(
          'hod',
          null,
          `Staff Hall Booking Request: ${room.room_code}`,
          `${req.user!.name} (${req.user!.department}) requested ${room.room_code} on ${String(booking_date)} (${String(start_time)}–${String(end_time)}). Awaiting HOD approval.`,
          'Hall Booking'
        );
      }
      logAudit(req.user!, 'REQUEST_HALL_BOOKING', 'Hall Booking', String(result.lastInsertRowid), `Requested ${room.room_code} (${initialStatus})`);
      res.status(201).json({ id: Number(result.lastInsertRowid), status: initialStatus });
    }
  );

  router.patch('/bookings/:id/status', requireAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { status } = req.body as { status: string };
    const existing = db.prepare('SELECT * FROM hall_bookings WHERE id = ?').get(id) as
      | { id: number; requested_by_id: number; department: string; room_code: string; booking_date: string; start_time: string; end_time: string; status: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }

    const requester = db.prepare('SELECT role FROM users WHERE id = ?').get(existing.requested_by_id) as
      | { role: string }
      | undefined;

    if (status === 'Cancelled' && existing.requested_by_id === req.user!.id) {
      // Requester can cancel their own booking
    } else if (req.user!.role === 'hod') {
      if (existing.department !== req.user!.department) {
        res.status(403).json({ error: 'HOD can only review hall bookings within their own department' });
        return;
      }
      if (existing.status !== 'Pending') {
        res.status(400).json({ error: 'Only Pending faculty hall booking requests can be reviewed by HOD' });
        return;
      }
      if (status !== 'HOD Approved' && status !== 'Rejected') {
        res.status(403).json({ error: 'HOD approval forwards the request to Campus Admin; final approval must come from Campus Admin' });
        return;
      }
    } else if (req.user!.role === 'campus_admin' || req.user!.role === 'super_admin') {
      if (
        req.user!.role === 'campus_admin' &&
        existing.status === 'Pending' &&
        requester?.role === 'faculty' &&
        status === 'Approved'
      ) {
        res.status(403).json({ error: 'Faculty hall bookings must be approved by HOD first before Campus Admin approval' });
        return;
      }
      if (!['Approved', 'Rejected'].includes(status)) {
        res.status(400).json({ error: 'Invalid booking status decision' });
        return;
      }
    } else {
      res.status(403).json({ error: 'You do not have permission to update hall booking status' });
      return;
    }

    db.prepare('UPDATE hall_bookings SET status = ?, reviewed_by = ? WHERE id = ?').run(status, req.user!.name, id);
    if (req.user!.role === 'hod' && status === 'HOD Approved') {
      pushNotification(
        'campus_admin',
        null,
        `HOD Approved Hall Booking: ${existing.room_code}`,
        `${req.user!.name} (HOD · ${existing.department}) approved booking #${id} for ${existing.room_code} on ${existing.booking_date} (${existing.start_time}–${existing.end_time}). Awaiting Campus Admin approval.`,
        'Hall Booking'
      );
    }
    pushNotification(
      requester?.role || 'faculty',
      existing.requested_by_id,
      `Booking ${status}: ${existing.room_code}`,
      status === 'HOD Approved'
        ? `Your hall booking #${id} was approved by HOD (${req.user!.name}) and forwarded to Campus Admin.`
        : `Your hall booking #${id} was marked ${status} by ${req.user!.name}.`,
      'Hall Booking'
    );
    logAudit(req.user!, 'UPDATE_BOOKING_STATUS', 'Hall Booking', String(id), `Set status=${status}`);
    res.json({ ok: true });
  });

  // ==================== MODULE 4: GEO-FENCED GATE PASS, 4-STAGE APPROVAL & EXTERNAL EVENT QR ====================
  router.get('/gate-passes', requireAuth, async (req: AuthedRequest, res) => {
    syncAutoTrackedGatePasses();
    const user = req.user!;
    let rows;
    if (user.role === 'student') {
      rows = db
        .prepare(
          `SELECT g.*, u.roll_or_emp_id, u.phone, e.title as event_title
           FROM gate_passes g
           LEFT JOIN users u ON g.user_id = u.id
           LEFT JOIN events e ON g.event_id = e.id
           WHERE g.user_id = ? AND COALESCE(g.is_external_visitor, 0) = 0
           ORDER BY g.id DESC`
        )
        .all(user.id);
    } else if (user.role === 'hod' || user.role === 'faculty') {
      rows = db
        .prepare(
          `SELECT g.*, u.roll_or_emp_id, u.phone, e.title as event_title
           FROM gate_passes g
           LEFT JOIN users u ON g.user_id = u.id
           LEFT JOIN events e ON g.event_id = e.id
           WHERE (g.department = ? OR g.user_id = ?) AND COALESCE(g.is_external_visitor, 0) = 0
           ORDER BY g.id DESC`
        )
        .all(user.department, user.id);
    } else {
      rows = db
        .prepare(
          `SELECT g.*, u.roll_or_emp_id, u.phone, e.title as event_title
           FROM gate_passes g
           LEFT JOIN users u ON g.user_id = u.id
           LEFT JOIN events e ON g.event_id = e.id
           ORDER BY g.id DESC`
        )
        .all();
    }

    const enriched = attachTrackingLogs(
      await Promise.all(
        (rows as Array<Record<string, unknown>>).map(async (r) => ({
          ...r,
          qr_data_url: await getCachedQrDataUrl(buildGatePassQrText(req, String(r.qr_token), toGatePassQrInfo(r)), 220),
        }))
      )
    );
    res.json({ gatePasses: enriched });
  });

  // Trigger automatic scheduled time-window tracker sync on demand
  router.post('/gate-passes/auto-sync', requireAuth, (_req, res) => {
    syncAutoTrackedGatePasses();
    res.json({ ok: true });
  });

  // Public QR Verification & Live Pass Tracking endpoint (non-PII safe payload for camera scans)
  router.get('/gate-passes/verify/:token', async (req, res) => {
    syncAutoTrackedGatePasses();
    const token = extractGatePassCode(String(req.params.token || ''));
    if (!token) {
      res.status(400).json({ error: 'Gate pass QR token is required' });
      return;
    }

    const pass = db
      .prepare(
        `SELECT g.id, g.qr_token, g.student_name, u.roll_or_emp_id, g.department, g.pass_type, g.destination, g.reason,
                g.pass_date, g.departure_time, g.expected_return, g.actual_exit_time, g.actual_return_time,
                g.status, g.geofence_verified, g.verified_by, g.faculty_verified_by, g.hod_verified_by,
                g.student_verified, g.student_verification_note, g.pre_day_verified, g.auto_tracked,
                g.timer_minutes, g.timer_started_at, g.timer_expires_at,
                g.is_external_visitor, g.external_college, g.visitor_roll_id, g.event_id, e.title as event_title,
                g.created_at
         FROM gate_passes g
         LEFT JOIN users u ON g.user_id = u.id
         LEFT JOIN events e ON g.event_id = e.id
         WHERE LOWER(g.qr_token) = LOWER(?) OR LOWER(g.visitor_roll_id) = LOWER(?)`
      )
      .get(token, token) as Record<string, unknown> | undefined;

    if (!pass) {
      res.status(404).json({ error: `No gate pass matched QR token "${token}"` });
      return;
    }

    const settings = getAppSettingsMap();
    const qr_data_url = await getCachedQrDataUrl(buildGatePassQrText(req, String(pass.qr_token), toGatePassQrInfo(pass)), 220);
    const tracking_logs = getGatePassTrackingLogs(Number(pass.id)).map((l) => ({
      id: l.id,
      gate_pass_id: l.gate_pass_id,
      event_type: l.event_type,
      distance_meters: l.distance_meters,
      within_campus: l.within_campus,
      note: l.note,
      recorded_by: l.recorded_by,
      created_at: l.created_at,
    }));

    res.json({
      pass: { ...pass, qr_data_url, tracking_logs },
      geofence: {
        campus_name: settings.campus_name,
        radius_m: settings.geofence_radius_m,
      },
      verifiedAt: new Date().toISOString(),
    });
  });

  // Library-style ID Card & Event QR lookup
  router.get(
    '/gate-passes/lookup',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'security']),
    async (req, res) => {
      syncAutoTrackedGatePasses();
      const rawCode = String(req.query.code || '').trim();
      const code = extractGatePassCode(rawCode);
      if (!code) {
        res.status(400).json({ error: 'ID card number or pass token is required' });
        return;
      }

      type LookupPerson = {
        id: number;
        name: string;
        email: string;
        role: string;
        department: string;
        roll_or_emp_id: string;
        phone: string;
        semester_or_designation: string;
        status: string;
      };

      let person = db
        .prepare(
          `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, status
           FROM users WHERE LOWER(roll_or_emp_id) = LOWER(?)`
        )
        .get(code) as LookupPerson | undefined;

      let passes: Array<Record<string, unknown>> = [];
      if (person) {
        passes = db
          .prepare(
            `SELECT g.*, u.roll_or_emp_id, u.phone, e.title as event_title FROM gate_passes g
             LEFT JOIN users u ON g.user_id = u.id
             LEFT JOIN events e ON g.event_id = e.id
             WHERE g.user_id = ? AND COALESCE(g.is_external_visitor, 0) = 0
             ORDER BY g.id DESC`
          )
          .all(person.id) as Array<Record<string, unknown>>;
      } else {
        const matchedPass = db
          .prepare(
            `SELECT g.*, u.roll_or_emp_id, u.phone, e.title as event_title FROM gate_passes g
             LEFT JOIN users u ON g.user_id = u.id
             LEFT JOIN events e ON g.event_id = e.id
             WHERE LOWER(g.qr_token) = LOWER(?) OR LOWER(g.visitor_roll_id) = LOWER(?)`
          )
          .get(code, code) as (Record<string, unknown> & { user_id?: number; is_external_visitor?: number }) | undefined;
        if (matchedPass) {
          if (Number(matchedPass.is_external_visitor) === 1) {
            person = {
              id: Number(matchedPass.user_id || 0),
              name: String(matchedPass.student_name || 'External Participant'),
              email: 'external-visitor@event',
              role: 'external_visitor',
              department: String(matchedPass.external_college || 'Other College'),
              roll_or_emp_id: String(matchedPass.visitor_roll_id || matchedPass.qr_token),
              phone: 'Event Gate Pass',
              semester_or_designation: `Event #${matchedPass.event_id || '1'} Participant`,
              status: 'active',
            };
            passes = [matchedPass];
          } else if (matchedPass.user_id) {
            person = db
              .prepare(
                `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, status
                 FROM users WHERE id = ?`
              )
              .get(matchedPass.user_id) as typeof person;
            passes = [matchedPass];
          }
        }
      }

      let matchedRegistration: Record<string, unknown> | null = null;
      let matchedEvent: Record<string, unknown> | null = null;

      if (!person) {
        const regRow = db
          .prepare(
            `SELECT r.*, e.title as event_title, e.event_date, e.venue_room, e.status as event_status
             FROM event_registrations r
             JOIN events e ON r.event_id = e.id
             WHERE LOWER(r.registration_qr) = LOWER(?)
                OR (r.external_roll_id IS NOT NULL AND LOWER(r.external_roll_id) = LOWER(?))
             ORDER BY r.id DESC LIMIT 1`
          )
          .get(code, code) as (Record<string, unknown> & { user_id?: number; is_external?: number }) | undefined;

        if (regRow) {
          matchedRegistration = regRow;
          if (Number(regRow.user_id || 0) > 0) {
            const regPerson = db
              .prepare(
                `SELECT id, name, email, role, department, roll_or_emp_id, phone, semester_or_designation, status
                 FROM users WHERE id = ?`
              )
              .get(Number(regRow.user_id)) as LookupPerson | undefined;
            if (regPerson) {
              person = regPerson;
              passes = db
                .prepare(
                  `SELECT g.*, u.roll_or_emp_id, u.phone, e.title as event_title FROM gate_passes g
                   LEFT JOIN users u ON g.user_id = u.id
                   LEFT JOIN events e ON g.event_id = e.id
                   WHERE g.user_id = ? AND COALESCE(g.is_external_visitor, 0) = 0
                   ORDER BY g.id DESC`
                )
                .all(regPerson.id) as Array<Record<string, unknown>>;
            }
          }
          if (!person) {
            person = {
              id: Number(regRow.user_id || 0),
              name: String(regRow.participant_name || 'Event Participant'),
              email: 'event-participant@visioncampus.edu',
              role: Number(regRow.is_external) === 1 ? 'external_visitor' : 'student',
              department: String(regRow.external_college || regRow.department || 'Campus'),
              roll_or_emp_id: String(regRow.external_roll_id || regRow.registration_qr),
              phone: Number(regRow.is_external) === 1 ? 'External College Participant' : 'Event Registration Pass',
              semester_or_designation: String(regRow.event_title || 'Campus Event'),
              status: 'active',
            };
          }
        }
      }

      if (!person) {
        const evRow = db
          .prepare(
            `SELECT e.id, e.title, e.category, e.department, e.event_date, e.start_time, e.end_time,
                    e.venue_room, e.max_participants, e.status, e.attendance_qr_secret,
                    (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id) as registered_count,
                    (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id AND r.checked_in = 1) as checked_in_count
             FROM events e
             WHERE LOWER(e.attendance_qr_secret) = LOWER(?)`
          )
          .get(code) as Record<string, unknown> | undefined;

        if (evRow) {
          matchedEvent = evRow;
          const settings = getAppSettingsMap();
          res.json({
            person: null,
            activePass: null,
            passes: [],
            eventRegistrations: [],
            matchedRegistration: null,
            matchedEvent,
            geofenceRadius: settings.geofence_radius_m,
          });
          return;
        }
      }

      if (!person) {
        res.status(404).json({ error: `No student ID, gate pass, event registration, or event QR matched "${code}"` });
        return;
      }

      const enrichedPasses = attachTrackingLogs(
        await Promise.all(
          passes.map(async (p): Promise<Record<string, unknown>> => ({
            ...p,
            qr_data_url: await getCachedQrDataUrl(buildGatePassQrText(req, String(p.qr_token), toGatePassQrInfo(p)), 260),
          }))
        )
      );

      const activePass =
        enrichedPasses.find((p) => p.status === 'Exited' || p.status === 'Checked In') ||
        enrichedPasses.find((p) => p.status === 'Approved') ||
        enrichedPasses.find((p) => String(p.status).startsWith('Pending')) ||
        enrichedPasses[0] ||
        null;

      const eventRegistrations =
        person.id > 0
          ? db
              .prepare(
                `SELECT r.id, r.event_id, r.participant_name, r.registration_qr, r.checked_in, r.checked_in_at, r.certificate_code,
                        e.title as event_title, e.event_date, e.venue_room, e.status as event_status
                 FROM event_registrations r
                 JOIN events e ON r.event_id = e.id
                 WHERE r.user_id = ?
                 ORDER BY r.id DESC`
              )
              .all(person.id)
          : db
              .prepare(
                `SELECT r.id, r.event_id, r.participant_name, r.registration_qr, r.checked_in, r.checked_in_at, r.certificate_code,
                        e.title as event_title, e.event_date, e.venue_room, e.status as event_status
                 FROM event_registrations r
                 JOIN events e ON r.event_id = e.id
                 WHERE LOWER(r.registration_qr) = LOWER(?)
                    OR (COALESCE(r.is_external, 0) = 1
                        AND (LOWER(COALESCE(r.external_roll_id, '')) = LOWER(?) OR LOWER(r.participant_name) = LOWER(?)))
                 ORDER BY r.id DESC`
              )
              .all(
                matchedRegistration ? String(matchedRegistration.registration_qr) : '',
                person.roll_or_emp_id,
                person.name
              );

      const settings = getAppSettingsMap();
      res.json({
        person,
        activePass,
        passes: enrichedPasses,
        eventRegistrations,
        matchedRegistration,
        matchedEvent,
        geofenceRadius: settings.geofence_radius_m,
      });
    }
  );

  // Student -> Faculty -> HOD (with Student Verification) -> Campus Admin approval request creation
  router.post(
    '/gate-passes',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty', 'student']),
    async (req: AuthedRequest, res) => {
      const body = req.body as {
        target_user_id?: number;
        pass_type?: string;
        reason?: string;
        departure_time?: string;
        expected_return?: string;
        pass_date?: string;
        destination?: string;
        tracking_mode?: 'id_card' | 'geofence';
        timer_minutes?: number;
        event_id?: number;
      };
      const { pass_type, reason, departure_time, expected_return } = body;
      if (!pass_type || !reason?.trim() || !departure_time || !expected_return) {
        res.status(400).json({ error: 'All gate pass fields including departure and return time are required' });
        return;
      }
      const allowedPassTypes = new Set(['Inter-College', 'Medical', 'Official']);
      if (!allowedPassTypes.has(pass_type)) {
        res.status(400).json({ error: 'Invalid gate pass category. Allowed categories: Inter-College, Medical, Official.' });
        return;
      }

      const destination = (body.destination || '').trim();
      if (pass_type === 'Inter-College' && !destination) {
        res.status(400).json({ error: 'College location name is required for other-college events (no lat/lng needed)' });
        return;
      }

      let targetUserId = req.user!.id;
      let targetName = req.user!.name;
      let targetDept = req.user!.department;

      if (body.target_user_id && req.user!.role !== 'student') {
        const target = db
          .prepare('SELECT id, name, department FROM users WHERE id = ?')
          .get(Number(body.target_user_id)) as { id: number; name: string; department: string } | undefined;
        if (!target) {
          res.status(404).json({ error: 'Selected student or staff member not found' });
          return;
        }
        if ((req.user!.role === 'hod' || req.user!.role === 'faculty') && target.department !== req.user!.department) {
          res.status(403).json({ error: 'HOD and Faculty can only submit requests for members of their own department' });
          return;
        }
        targetUserId = target.id;
        targetName = target.name;
        targetDept = target.department;
      }

      const { dateStr: todayStr } = getLocalDateAndTimeStrings();
      const passDate = (body.pass_date || todayStr).trim();
      const trackingMode =
        body.tracking_mode === 'geofence' || pass_type === 'Inter-College' || pass_type === 'Official'
          ? 'geofence'
          : body.tracking_mode || 'geofence';

      let timerMinutes = Number(body.timer_minutes);
      if (!Number.isFinite(timerMinutes) || timerMinutes <= 0) {
        const [dh, dm] = departure_time.split(':').map(Number);
        const [eh, em] = expected_return.split(':').map(Number);
        const diff = eh * 60 + em - (dh * 60 + dm);
        timerMinutes = diff > 0 ? diff : 240;
      }

      const role = req.user!.role;
      let initialStatus: string = 'Pending Faculty';
      let facultyVerifiedBy: string | null = null;
      let hodVerifiedBy: string | null = null;
      let verifiedBy: string | null = null;
      let studentVerified = 0;
      let studentVerificationNote: string | null = null;
      let preDayVerified = 0;

      if (role === 'student') {
        initialStatus = 'Pending Faculty';
      } else if (role === 'faculty') {
        initialStatus = 'Pending HOD';
        facultyVerifiedBy = req.user!.name;
      } else if (role === 'hod') {
        initialStatus = 'Pending Campus Admin';
        hodVerifiedBy = req.user!.name;
        studentVerified = 1;
        studentVerificationNote = `Student verified by HOD (${req.user!.name}) prior to Campus Admin permission`;
      } else {
        initialStatus = 'Approved';
        verifiedBy = req.user!.name;
        studentVerified = 1;
        studentVerificationNote = `Directly verified & approved by ${req.user!.name}`;
        preDayVerified = passDate >= todayStr ? 1 : 0;
      }

      const token = `VC-GP-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const nowIso = new Date().toISOString();
      const result = db
        .prepare(
          `INSERT INTO gate_passes (user_id, student_name, department, pass_type, reason, pass_date, destination, tracking_mode, timer_minutes, departure_time, expected_return, qr_token, status, geofence_verified, verified_by, faculty_verified_by, hod_verified_by, student_verified, student_verification_note, pre_day_verified, event_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          targetUserId,
          targetName,
          targetDept,
          pass_type,
          reason.trim(),
          passDate,
          destination || null,
          trackingMode,
          Math.round(timerMinutes),
          departure_time,
          expected_return,
          token,
          initialStatus,
          initialStatus === 'Approved' ? 1 : 0,
          verifiedBy,
          facultyVerifiedBy,
          hodVerifiedBy,
          studentVerified,
          studentVerificationNote,
          preDayVerified,
          body.event_id ? Number(body.event_id) : null,
          nowIso
        );

      if (initialStatus === 'Pending Faculty') {
        pushNotification(
          'faculty',
          null,
          `Gate Pass Request (${pass_type}): ${targetName}`,
          `Student ${targetName} (${targetDept}) requested ${passDate} (${departure_time}–${expected_return}) at ${destination || 'off-campus'}. Faculty verification needed.`,
          'Gate Pass'
        );
      } else if (initialStatus === 'Pending HOD') {
        pushNotification(
          'hod',
          null,
          `Faculty Forwarded Pass: ${targetName}`,
          `Faculty ${req.user!.name} requested HOD Student Verification for ${targetName} (${passDate}, ${departure_time}–${expected_return}).`,
          'Gate Pass'
        );
      } else if (initialStatus === 'Pending Campus Admin') {
        pushNotification(
          'campus_admin',
          null,
          `HOD Permission Request: ${targetName}`,
          `HOD ${req.user!.name} verified student ${targetName} (${targetDept}) for ${passDate} (${departure_time}–${expected_return}) at ${destination || 'event venue'}. Campus Admin approval required.`,
          'Gate Pass'
        );
      } else {
        notifyGatePassStakeholders(
          `Approved ${pass_type} Pass: ${targetName}`,
          `Pre-verified pass for ${targetName} (${targetDept}) on ${passDate} (${departure_time}–${expected_return}) at ${destination || 'campus boundary'}. Auto-tracker scheduled.`
        );
        pushNotification(
          'student',
          targetUserId,
          `Gate Pass Approved: ${token}`,
          `Your ${pass_type} pass for ${passDate} (${departure_time}–${expected_return}) is approved. Auto-tracking starts at ${departure_time}.`,
          'Gate Pass'
        );
      }

      logAudit(
        req.user!,
        initialStatus === 'Approved' ? 'ISSUE_GATE_PASS' : 'REQUEST_GATE_PASS',
        'Gate Pass',
        token,
        `${pass_type} for ${targetName} (${initialStatus}): ${reason}`
      );
      const createdPass = db
        .prepare(
          `SELECT g.*, u.roll_or_emp_id, u.phone, e.title as event_title FROM gate_passes g
           LEFT JOIN users u ON g.user_id = u.id
           LEFT JOIN events e ON g.event_id = e.id
           WHERE g.id = ?`
        )
        .get(Number(result.lastInsertRowid)) as Record<string, unknown>;
      const qr_data_url = await getCachedQrDataUrl(buildGatePassQrText(req, token, toGatePassQrInfo(createdPass)), 220);
      res.status(201).json({
        id: Number(result.lastInsertRowid),
        qr_token: token,
        status: initialStatus,
        pass: { ...createdPass, qr_data_url, tracking_logs: [] },
      });
    }
  );

  // External College Student Event QR Gate Entry Pass (Issued by Campus Admin / Super Admin / Security by Event ID)
  router.post(
    '/gate-passes/visitor-event-qr',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'security']),
    async (req: AuthedRequest, res) => {
      const { event_id, student_name, external_college, visitor_roll_id, pass_date, departure_time, expected_return } = req.body as {
        event_id?: number;
        student_name?: string;
        external_college?: string;
        visitor_roll_id?: string;
        pass_date?: string;
        departure_time?: string;
        expected_return?: string;
      };

      if (!event_id || !student_name?.trim() || !external_college?.trim() || !visitor_roll_id?.trim()) {
        res.status(400).json({ error: 'Event ID, external student name, college name, and participant ID are required' });
        return;
      }

      const ev = db
        .prepare('SELECT id, title, event_date, start_time, end_time, venue_room FROM events WHERE id = ?')
        .get(Number(event_id)) as
        | { id: number; title: string; event_date: string; start_time: string; end_time: string; venue_room: string }
        | undefined;
      if (!ev) {
        res.status(404).json({ error: `Campus Event ID #${event_id} not found` });
        return;
      }

      const token = `VC-EXT-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const nowIso = new Date().toISOString();
      const dep = (departure_time || ev.start_time || '09:00').trim();
      const ret = (expected_return || ev.end_time || '17:30').trim();
      const pDate = (pass_date || ev.event_date || getLocalDateAndTimeStrings().dateStr).trim();

      const result = db
        .prepare(
          `INSERT INTO gate_passes (user_id, student_name, department, pass_type, reason, pass_date, destination, tracking_mode, timer_minutes, departure_time, expected_return, qr_token, status, geofence_verified, verified_by, student_verified, student_verification_note, pre_day_verified, event_id, is_external_visitor, external_college, visitor_roll_id, created_at)
           VALUES (?, ?, 'External', 'External Event Visitor', ?, ?, ?, 'geofence', 480, ?, ?, ?, 'Approved', 1, ?, 1, ?, 1, ?, 1, ?, ?, ?)`
        )
        .run(
          req.user!.id,
          student_name.trim(),
          `Event #${ev.id} Participant Gate Entry (${ev.title})`,
          pDate,
          `${ev.venue_room} · Visioncampus`,
          dep,
          ret,
          token,
          req.user!.name,
          `Event #${ev.id} external student (${external_college.trim()}) verified by ${req.user!.name}`,
          ev.id,
          external_college.trim(),
          visitor_roll_id.trim(),
          nowIso
        );

      pushNotification(
        'campus_admin',
        null,
        `Event #${ev.id} Visitor QR Issued: ${student_name.trim()}`,
        `${student_name.trim()} (${external_college.trim()} · ${visitor_roll_id.trim()}) cleared for QR Gate Entry (${token}).`,
        'Gate Pass'
      );
      pushNotification(
        'super_admin',
        null,
        `Event #${ev.id} Visitor QR Issued: ${student_name.trim()}`,
        `${student_name.trim()} from ${external_college.trim()} verified with Event ID #${ev.id} (${token}).`,
        'Gate Pass'
      );
      logAudit(
        req.user!,
        'ISSUE_VISITOR_EVENT_QR',
        'Gate Pass',
        token,
        `Event #${ev.id} (${ev.title}): ${student_name.trim()} (${external_college.trim()})`
      );

      const created = db
        .prepare(
          `SELECT g.*, e.title as event_title FROM gate_passes g
           LEFT JOIN events e ON g.event_id = e.id WHERE g.id = ?`
        )
        .get(Number(result.lastInsertRowid)) as Record<string, unknown>;
      const qr_data_url = await getCachedQrDataUrl(buildGatePassQrText(req, token, toGatePassQrInfo(created)), 220);

      res.status(201).json({
        ok: true,
        id: Number(result.lastInsertRowid),
        qr_token: token,
        pass: { ...created, qr_data_url, tracking_logs: [] },
      });
    }
  );

  // 4-Stage Decision Endpoint: Faculty -> HOD (Student Verification) -> Campus Admin / Super Admin Approval
  router.patch(
    '/gate-passes/:id/decision',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const { status, student_verified, student_verification_note } = req.body as {
        status?: 'Approved' | 'Rejected' | 'Forward' | 'Verified';
        student_verified?: boolean;
        student_verification_note?: string;
      };
      if (!status || !['Approved', 'Rejected', 'Forward', 'Verified'].includes(status)) {
        res.status(400).json({ error: 'Valid decision status is required' });
        return;
      }

      const pass = db.prepare('SELECT * FROM gate_passes WHERE id = ?').get(id) as
        | {
            id: number;
            user_id: number;
            student_name: string;
            department: string;
            pass_type: string;
            pass_date: string | null;
            destination: string | null;
            departure_time: string;
            expected_return: string;
            qr_token: string;
            status: string;
          }
        | undefined;
      if (!pass) {
        res.status(404).json({ error: 'Gate pass not found' });
        return;
      }

      const role = req.user!.role;
      if ((role === 'faculty' || role === 'hod') && pass.department !== req.user!.department) {
        res.status(403).json({ error: 'You can only verify gate pass requests within your own department' });
        return;
      }

      const { dateStr: todayStr } = getLocalDateAndTimeStrings();
      const passDate = pass.pass_date || todayStr;
      let nextStatus: string = status === 'Rejected' ? 'Rejected' : 'Approved';

      if (role === 'faculty') {
        if (pass.status !== 'Pending Faculty') {
          res.status(400).json({ error: `Faculty verification only applies to Pending Faculty requests (current: ${pass.status})` });
          return;
        }
        if (status === 'Rejected') {
          nextStatus = 'Rejected';
          db.prepare('UPDATE gate_passes SET status = ?, faculty_verified_by = ? WHERE id = ?').run('Rejected', req.user!.name, id);
          pushNotification('student', pass.user_id, `Gate Pass Rejected`, `Request ${pass.qr_token} was declined by Faculty ${req.user!.name}.`, 'Gate Pass');
        } else {
          nextStatus = 'Pending HOD';
          db.prepare('UPDATE gate_passes SET status = ?, faculty_verified_by = ? WHERE id = ?').run(nextStatus, req.user!.name, id);
          pushNotification(
            'hod',
            null,
            `Faculty Verified Pass: ${pass.student_name}`,
            `Faculty ${req.user!.name} forwarded ${pass.qr_token} (${pass.pass_type} on ${passDate}) for HOD Student Verification.`,
            'Gate Pass'
          );
        }
      } else if (role === 'hod') {
        if (pass.status !== 'Pending HOD' && pass.status !== 'Pending') {
          res.status(400).json({ error: `HOD verification only applies to Pending HOD requests (current: ${pass.status})` });
          return;
        }
        if (status === 'Rejected') {
          nextStatus = 'Rejected';
          db.prepare('UPDATE gate_passes SET status = ?, hod_verified_by = ? WHERE id = ?').run('Rejected', req.user!.name, id);
          pushNotification('student', pass.user_id, `Gate Pass Rejected`, `Request ${pass.qr_token} was declined by HOD ${req.user!.name}.`, 'Gate Pass');
        } else {
          if (student_verified === false) {
            res.status(400).json({ error: 'HOD must confirm Student Verification before requesting Campus Admin permission' });
            return;
          }
          nextStatus = 'Pending Campus Admin';
          const note = (student_verification_note || '').trim() || `Student ID & attendance verified by HOD ${req.user!.name}`;
          db.prepare(
            `UPDATE gate_passes
             SET status = ?, hod_verified_by = ?, student_verified = 1, student_verification_note = ?
             WHERE id = ?`
          ).run(nextStatus, req.user!.name, note, id);
          pushNotification(
            'campus_admin',
            null,
            `HOD Verified · Approval Requested: ${pass.student_name}`,
            `HOD ${req.user!.name} completed student verification for ${pass.student_name} (${pass.department}) — ${pass.pass_type} on ${passDate} (${pass.departure_time}–${pass.expected_return}).`,
            'Gate Pass'
          );
          pushNotification(
            'super_admin',
            null,
            `HOD Verified · Awaiting Campus Admin: ${pass.student_name}`,
            `Pass ${pass.qr_token} verified by HOD ${req.user!.name} (${note}).`,
            'Gate Pass'
          );
        }
      } else {
        // Campus Admin or Super Admin grants final approval or rejection
        if (!['Pending Faculty', 'Pending HOD', 'Pending Campus Admin', 'Pending'].includes(pass.status)) {
          res.status(400).json({ error: `Pass is already ${pass.status}` });
          return;
        }
        if (status === 'Rejected') {
          nextStatus = 'Rejected';
          db.prepare('UPDATE gate_passes SET status = ?, verified_by = ? WHERE id = ?').run('Rejected', req.user!.name, id);
          pushNotification('student', pass.user_id, `Gate Pass Rejected`, `Pass ${pass.qr_token} was rejected by ${req.user!.name}.`, 'Gate Pass');
          pushNotification('hod', null, `Gate Pass Rejected: ${pass.student_name}`, `Pass ${pass.qr_token} was rejected by ${req.user!.name}.`, 'Gate Pass');
        } else {
          nextStatus = 'Approved';
          const isPreDay = passDate >= todayStr ? 1 : 0;
          const note = (student_verification_note || '').trim() || `Pre-verified & approved by ${req.user!.name}`;
          db.prepare(
            `UPDATE gate_passes
             SET status = 'Approved',
                 verified_by = ?,
                 student_verified = 1,
                 student_verification_note = COALESCE(student_verification_note, ?),
                 pre_day_verified = ?,
                 geofence_verified = 1
             WHERE id = ?`
          ).run(req.user!.name, note, isPreDay, id);

          notifyGatePassStakeholders(
            `Gate Pass Approved (${pass.pass_type}): ${pass.student_name}`,
            `${pass.student_name} (${pass.department}) verified for ${passDate} (${pass.departure_time}–${pass.expected_return}) at ${pass.destination || 'off-campus location'}. Auto-tracking starts at ${pass.departure_time}.`
          );
          pushNotification(
            'student',
            pass.user_id,
            `Gate Pass Approved: ${pass.qr_token}`,
            `Approved by ${req.user!.name} for ${passDate} (${pass.departure_time}–${pass.expected_return}). Tracker activates automatically at ${pass.departure_time}.`,
            'Gate Pass'
          );
        }
      }

      logAudit(req.user!, 'DECIDE_GATE_PASS', 'Gate Pass', pass.qr_token, `Transitioned ${pass.status} -> ${nextStatus}`);
      syncAutoTrackedGatePasses();
      const updated = db.prepare('SELECT g.*, u.roll_or_emp_id, u.phone FROM gate_passes g LEFT JOIN users u ON g.user_id = u.id WHERE g.id = ?').get(id);
      res.json({ ok: true, status: nextStatus, pass: updated });
    }
  );

  // Automatic Campus Geo-Fence Exit / Return Check-in (No manual Lat/Lng UI required)
  router.post('/gate-passes/:id/geofence-check', requireAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { phase, lat, lng } = req.body as { phase?: 'exit' | 'return'; lat?: number; lng?: number };
    const pass = db
      .prepare(
        `SELECT g.*, u.roll_or_emp_id FROM gate_passes g
         LEFT JOIN users u ON g.user_id = u.id WHERE g.id = ?`
      )
      .get(id) as
      | {
          id: number;
          user_id: number;
          student_name: string;
          roll_or_emp_id?: string;
          department: string;
          pass_type: string;
          destination: string | null;
          pass_date: string | null;
          departure_time: string;
          expected_return: string;
          timer_minutes: number;
          timer_started_at: string | null;
          timer_expires_at: string | null;
          qr_token: string;
          status: string;
        }
      | undefined;

    if (!pass) {
      res.status(404).json({ error: 'Gate pass not found' });
      return;
    }

    const isPrivileged = ['super_admin', 'campus_admin', 'security', 'hod'].includes(req.user!.role);
    if (!isPrivileged && pass.user_id !== req.user!.id) {
      res.status(403).json({ error: 'You can only update geo-fence status for your own pass' });
      return;
    }

    const settings = getAppSettingsMap();
    const hasLat = typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90;
    const hasLng = typeof lng === 'number' && Number.isFinite(lng) && lng >= -180 && lng <= 180;
    const useLat = hasLat ? lat : settings.geofence_lat;
    const useLng = hasLng ? lng : settings.geofence_lng;
    const distanceMeters = haversineDistanceMeters(useLat, useLng, settings.geofence_lat, settings.geofence_lng);
    const withinCampus = distanceMeters <= settings.geofence_radius_m ? 1 : 0;
    const { timeStr, isoStr: nowIso } = getLocalDateAndTimeStrings();

    const targetPhase: 'exit' | 'return' = phase || (pass.status === 'Approved' ? 'exit' : 'return');

    if (targetPhase === 'exit') {
      if (pass.status !== 'Approved' && pass.status !== 'Exited') {
        res.status(400).json({ error: `Pass must be Approved before exit tracking (current: ${pass.status})` });
        return;
      }
      const mins = pass.timer_minutes > 0 ? pass.timer_minutes : 240;
      const startedAt = pass.timer_started_at || nowIso;
      const expiresAt = pass.timer_expires_at || new Date(Date.parse(startedAt) + mins * 60000).toISOString();
      db.prepare(
        `UPDATE gate_passes
         SET status = 'Exited', actual_exit_time = COALESCE(actual_exit_time, ?), exit_lat = ?, exit_lng = ?,
             geofence_verified = 1, auto_tracked = 1, timer_started_at = ?, timer_expires_at = ?, exit_notified = 1
         WHERE id = ?`
      ).run(timeStr, useLat, useLng, startedAt, expiresAt, pass.id);

      recordGatePassTracking(
        pass.id,
        'geofence_exit',
        useLat,
        useLng,
        distanceMeters,
        withinCampus,
        `Geo-fence exit logged at ${timeStr} (${distanceMeters}m from campus center)`,
        req.user!.name
      );

      notifyGatePassStakeholders(
        `Campus Geo-Fence Exit: ${pass.student_name}`,
        `${pass.student_name} (${pass.roll_or_emp_id || pass.department}) exited campus geo-fence at ${timeStr} for ${pass.destination || pass.pass_type} (Expected return: ${pass.expected_return}).`
      );
      logAudit(req.user!, 'GEOFENCE_EXIT', 'Gate Pass', pass.qr_token, `Campus geo-fence exit verified at ${timeStr}`);
      res.json({
        ok: true,
        status: 'Exited',
        timeStr,
        distanceMeters,
        withinCampus: withinCampus === 1,
        tracking_logs: getGatePassTrackingLogs(pass.id),
      });
      return;
    }

    if (pass.status !== 'Exited' && pass.status !== 'Late Return') {
      res.status(400).json({ error: `Pass must be Exited before recording campus return (current: ${pass.status})` });
      return;
    }
    const isLate = pass.timer_expires_at ? Date.now() > Date.parse(pass.timer_expires_at) : timeStr > pass.expected_return;
    const finalStatus = isLate ? 'Late Return' : 'Returned';
    db.prepare(
      `UPDATE gate_passes
       SET status = ?, actual_return_time = ?, return_lat = ?, return_lng = ?, geofence_verified = 1
       WHERE id = ?`
    ).run(finalStatus, timeStr, useLat, useLng, pass.id);

    recordGatePassTracking(
      pass.id,
      'geofence_return',
      useLat,
      useLng,
      distanceMeters,
      withinCampus,
      `Geo-fence return logged at ${timeStr} (${distanceMeters}m from campus center) -> ${finalStatus}`,
      req.user!.name
    );

    notifyGatePassStakeholders(
      `Campus Geo-Fence Return (${finalStatus}): ${pass.student_name}`,
      `${pass.student_name} (${pass.roll_or_emp_id || pass.department}) returned inside campus perimeter at ${timeStr} (Scheduled: ${pass.expected_return}).`
    );
    logAudit(req.user!, 'GEOFENCE_RETURN', 'Gate Pass', pass.qr_token, `Campus geo-fence return at ${timeStr} -> ${finalStatus}`);
    res.json({
      ok: true,
      status: finalStatus,
      timeStr,
      distanceMeters,
      withinCampus: withinCampus === 1,
      tracking_logs: getGatePassTrackingLogs(pass.id),
    });
  });

  // Live GPS Tracking Ping endpoint (logs checkpoint & auto-triggers exit if student steps outside geo-fence)
  router.post('/gate-passes/:id/track', requireAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { lat, lng, note } = req.body as { lat?: number; lng?: number; note?: string };
    if (
      typeof lat !== 'number' ||
      typeof lng !== 'number' ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      res.status(400).json({ error: 'Valid GPS coordinates (lat, lng) are required for live tracking' });
      return;
    }

    const pass = db
      .prepare(
        `SELECT g.*, u.roll_or_emp_id FROM gate_passes g
         LEFT JOIN users u ON g.user_id = u.id WHERE g.id = ?`
      )
      .get(id) as
      | {
          id: number;
          user_id: number;
          student_name: string;
          roll_or_emp_id?: string;
          department: string;
          pass_type: string;
          destination: string | null;
          expected_return: string;
          timer_minutes: number;
          timer_started_at: string | null;
          timer_expires_at: string | null;
          qr_token: string;
          status: string;
          is_external_visitor?: number;
        }
      | undefined;

    if (!pass) {
      res.status(404).json({ error: 'Gate pass not found' });
      return;
    }

    const isPrivileged = ['super_admin', 'campus_admin', 'security', 'hod'].includes(req.user!.role);
    if (!isPrivileged && pass.user_id !== req.user!.id) {
      res.status(403).json({ error: 'You can only update live GPS tracking for your own pass' });
      return;
    }

    if (!['Approved', 'Exited', 'Late Return', 'Checked In'].includes(pass.status)) {
      res.status(400).json({ error: `Live tracking is only active on Approved or active passes (current: ${pass.status})` });
      return;
    }

    const settings = getAppSettingsMap();
    const distanceMeters = haversineDistanceMeters(lat, lng, settings.geofence_lat, settings.geofence_lng);
    const withinCampus = distanceMeters <= settings.geofence_radius_m ? 1 : 0;
    const { timeStr, isoStr: nowIso } = getLocalDateAndTimeStrings();

    let currentStatus = pass.status;
    let transitionedToExited = false;

    if (pass.status === 'Approved' && withinCampus === 0 && Number(pass.is_external_visitor) !== 1) {
      const mins = pass.timer_minutes > 0 ? pass.timer_minutes : 240;
      const startedAt = pass.timer_started_at || nowIso;
      const expiresAt = pass.timer_expires_at || new Date(Date.parse(startedAt) + mins * 60000).toISOString();
      db.prepare(
        `UPDATE gate_passes
         SET status = 'Exited', actual_exit_time = COALESCE(actual_exit_time, ?), exit_lat = ?, exit_lng = ?,
             geofence_verified = 1, auto_tracked = 1, timer_started_at = ?, timer_expires_at = ?, exit_notified = 1
         WHERE id = ?`
      ).run(timeStr, lat, lng, startedAt, expiresAt, pass.id);
      currentStatus = 'Exited';
      transitionedToExited = true;

      recordGatePassTracking(
        pass.id,
        'geofence_exit',
        lat,
        lng,
        distanceMeters,
        0,
        `Outside campus geo-fence (${distanceMeters}m > ${settings.geofence_radius_m}m) -> Auto-transitioned to Exited at ${timeStr}`,
        req.user!.name
      );
      notifyGatePassStakeholders(
        `Live GPS Geo-Fence Exit: ${pass.student_name}`,
        `${pass.student_name} (${pass.roll_or_emp_id || pass.department}) crossed campus geo-fence (${distanceMeters}m from campus) at ${timeStr}.`
      );
      logAudit(req.user!, 'GPS_GEOFENCE_EXIT', 'Gate Pass', pass.qr_token, `Exited perimeter (${distanceMeters}m)`);
    } else {
      const cleanNote = (note || '').trim() || `Live GPS ping: ${distanceMeters}m from campus (${withinCampus ? 'Inside Campus' : 'Off-Campus'})`;
      recordGatePassTracking(pass.id, 'gps_ping', lat, lng, distanceMeters, withinCampus, cleanNote, req.user!.name);
    }

    res.json({
      ok: true,
      status: currentStatus,
      transitionedToExited,
      distanceMeters,
      withinCampus: withinCampus === 1,
      radiusMeters: settings.geofence_radius_m,
      tracking_logs: getGatePassTrackingLogs(pass.id),
    });
  });

  // Home-to-Home ID Card Journey Tracker (Left Home / Reached Home Safe + Timer)
  router.post('/gate-passes/:id/journey', requireAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { milestone } = req.body as { milestone?: 'left_home' | 'reached_home' };
    if (milestone !== 'left_home' && milestone !== 'reached_home') {
      res.status(400).json({ error: 'Valid journey milestone (left_home or reached_home) is required' });
      return;
    }

    const pass = db
      .prepare(
        `SELECT g.*, u.roll_or_emp_id FROM gate_passes g
         LEFT JOIN users u ON g.user_id = u.id WHERE g.id = ?`
      )
      .get(id) as
      | {
          id: number;
          user_id: number;
          student_name: string;
          roll_or_emp_id?: string;
          qr_token: string;
          status: string;
          timer_minutes: number;
          timer_started_at: string | null;
          timer_expires_at: string | null;
          expected_return: string;
          actual_return_time: string | null;
        }
      | undefined;

    if (!pass) {
      res.status(404).json({ error: 'Gate pass not found' });
      return;
    }

    const isPrivileged = ['super_admin', 'campus_admin', 'security', 'hod'].includes(req.user!.role);
    if (!isPrivileged && pass.user_id !== req.user!.id) {
      res.status(403).json({ error: 'You can only update your own pass journey' });
      return;
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const timeStr = now.toTimeString().slice(0, 5);

    if (milestone === 'left_home') {
      if (pass.status !== 'Approved' && pass.status !== 'Exited') {
        res.status(400).json({ error: `Pass must be Approved before starting journey (current: ${pass.status})` });
        return;
      }
      const mins = pass.timer_minutes > 0 ? pass.timer_minutes : 480;
      const startedAt = pass.timer_started_at || nowIso;
      const expiresAt = pass.timer_expires_at || new Date(Date.parse(startedAt) + mins * 60000).toISOString();
      const nextStatus = pass.status === 'Approved' ? 'Exited' : pass.status;
      db.prepare(
        `UPDATE gate_passes
         SET home_exit_at = ?, timer_started_at = ?, timer_expires_at = ?, status = ?, geofence_verified = 1
         WHERE id = ?`
      ).run(nowIso, startedAt, expiresAt, nextStatus, pass.id);

      recordGatePassTracking(
        pass.id,
        'geofence_exit',
        null,
        null,
        null,
        0,
        `Journey departure confirmed at ${timeStr} (${mins}m timer active)`,
        req.user!.name
      );

      notifyGatePassStakeholders(
        `Departure Tracked: ${pass.student_name}`,
        `ID ${pass.roll_or_emp_id || pass.qr_token} departed at ${timeStr} (${mins}m timer running).`
      );
      logAudit(req.user!, 'HOME_EXIT_LOGGED', 'Gate Pass', pass.qr_token, `Left at ${timeStr} (${mins}m timer)`);
      res.json({
        ok: true,
        milestone,
        timeStr,
        status: nextStatus,
        timer_expires_at: expiresAt,
        tracking_logs: getGatePassTrackingLogs(pass.id),
      });
      return;
    }

    const isLate = pass.timer_expires_at ? Date.now() > Date.parse(pass.timer_expires_at) : timeStr > pass.expected_return;
    const finalStatus = isLate ? 'Late Return' : 'Returned';
    db.prepare(
      `UPDATE gate_passes
       SET home_return_at = ?, actual_return_time = COALESCE(actual_return_time, ?), status = ?, geofence_verified = 1
       WHERE id = ?`
    ).run(nowIso, timeStr, finalStatus, pass.id);

    recordGatePassTracking(
      pass.id,
      'geofence_return',
      null,
      null,
      null,
      1,
      `Journey return confirmed at ${timeStr} -> ${finalStatus}`,
      req.user!.name
    );

    notifyGatePassStakeholders(
      `Return Confirmed (${finalStatus}): ${pass.student_name}`,
      `ID ${pass.roll_or_emp_id || pass.qr_token} returned safely at ${timeStr} -> ${finalStatus}.`
    );
    logAudit(req.user!, 'HOME_RETURN_LOGGED', 'Gate Pass', pass.qr_token, `Returned at ${timeStr} (${finalStatus})`);
    res.json({ ok: true, milestone, timeStr, status: finalStatus, tracking_logs: getGatePassTrackingLogs(pass.id) });
  });

  // Security & Campus Admin ID Card + Event Visitor QR + Geo-Fence scan endpoint
  router.post(
    '/gate-passes/scan',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'security']),
    (req: AuthedRequest, res) => {
      syncAutoTrackedGatePasses();
      const { qr_input, action, lat, lng, skip_geofence } = req.body as {
        qr_input: string;
        action: 'verify' | 'auto' | 'entry' | 'exit' | 'return';
        lat?: number;
        lng?: number;
        skip_geofence?: boolean;
      };
      if (!qr_input) {
        res.status(400).json({ error: 'Student ID card number or QR pass token is required' });
        return;
      }
      const token = extractGatePassCode(qr_input);

      type ScannedPassRow = {
        id: number;
        user_id: number;
        student_name: string;
        roll_or_emp_id?: string;
        department: string;
        pass_type: string;
        destination: string | null;
        tracking_mode: string;
        timer_minutes: number;
        timer_started_at: string | null;
        timer_expires_at: string | null;
        expected_return: string;
        status: string;
        qr_token: string;
        is_external_visitor?: number;
        external_college?: string | null;
        visitor_roll_id?: string | null;
        event_id?: number | null;
      };

      let pass = db
        .prepare(
          `SELECT g.*, u.roll_or_emp_id FROM gate_passes g
           LEFT JOIN users u ON g.user_id = u.id
           WHERE LOWER(g.qr_token) = LOWER(?) OR LOWER(g.visitor_roll_id) = LOWER(?)`
        )
        .get(token, token) as ScannedPassRow | undefined;

      if (!pass) {
        const userPasses = db
          .prepare(
            `SELECT g.*, u.roll_or_emp_id FROM gate_passes g
             INNER JOIN users u ON g.user_id = u.id
             WHERE LOWER(u.roll_or_emp_id) = LOWER(?) AND COALESCE(g.is_external_visitor, 0) = 0
             ORDER BY g.id DESC`
          )
          .all(token) as ScannedPassRow[];

        if (action === 'exit') {
          pass = userPasses.find((p) => p.status === 'Approved') || userPasses[0];
        } else if (action === 'entry' || action === 'return') {
          pass = userPasses.find((p) => p.status === 'Exited' || p.status === 'Late Return') || userPasses[0];
        } else {
          pass =
            userPasses.find((p) => p.status === 'Exited' || p.status === 'Late Return') ||
            userPasses.find((p) => p.status === 'Approved') ||
            userPasses[0];
        }
      }

      if (!pass) {
        res.status(404).json({ error: `No gate pass matched ID / QR "${token}"` });
        return;
      }

      let resolvedAction: 'verify' | 'entry' | 'exit' | 'return' = action === 'auto' ? 'verify' : action;
      if (action === 'auto') {
        if (Number(pass.is_external_visitor) === 1) {
          if (pass.status === 'Approved') resolvedAction = 'entry';
          else if (pass.status === 'Checked In') resolvedAction = 'exit';
          else {
            res.status(400).json({ error: `External Event QR ${pass.qr_token} is already ${pass.status}` });
            return;
          }
        } else {
          if (pass.status === 'Approved') resolvedAction = 'exit';
          else if (pass.status === 'Exited' || pass.status === 'Late Return') resolvedAction = 'return';
          else {
            res.status(400).json({ error: `Gate pass ${pass.qr_token} is "${pass.status}" and cannot auto-advance at gate` });
            return;
          }
        }
      }

      const settings = getAppSettingsMap();
      const hasLat = typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90;
      const hasLng = typeof lng === 'number' && Number.isFinite(lng) && lng >= -180 && lng <= 180;
      const useLat = hasLat ? lat : settings.geofence_lat;
      const useLng = hasLng ? lng : settings.geofence_lng;
      const distanceMeters = haversineDistanceMeters(useLat, useLng, settings.geofence_lat, settings.geofence_lng);
      const idScanMode = skip_geofence !== false || pass.tracking_mode === 'id_card';
      const withinCampus = distanceMeters <= settings.geofence_radius_m ? 1 : 0;
      const withinGeofence = idScanMode ? true : withinCampus === 1;

      if (resolvedAction === 'verify') {
        res.json({
          pass: { ...pass, tracking_logs: getGatePassTrackingLogs(pass.id) },
          distanceMeters,
          withinGeofence,
          idScanMode,
          radiusMeters: settings.geofence_radius_m,
          validForExit: pass.status === 'Approved',
          validForReturn: pass.status === 'Exited' || pass.status === 'Checked In',
        });
        return;
      }

      const now = new Date();
      const { timeStr, isoStr: nowIso } = getLocalDateAndTimeStrings(now);

      // External college student visiting our campus event via QR entry pass
      if (Number(pass.is_external_visitor) === 1) {
        if (resolvedAction === 'entry') {
          if (pass.status !== 'Approved') {
            res.status(400).json({ error: `External Event QR must be Approved before Gate Entry (current: ${pass.status})` });
            return;
          }
          db.prepare(
            `UPDATE gate_passes
             SET status = 'Checked In', actual_exit_time = ?, exit_lat = ?, exit_lng = ?, geofence_verified = 1, verified_by = ?
             WHERE id = ?`
          ).run(timeStr, useLat, useLng, req.user!.name, pass.id);
          recordGatePassTracking(
            pass.id,
            'qr_entry',
            useLat,
            useLng,
            distanceMeters,
            withinCampus,
            `External Event QR checked in at gate (${timeStr})`,
            req.user!.name
          );
          pushNotification(
            'campus_admin',
            null,
            `External Event Entry: ${pass.student_name}`,
            `${pass.student_name} (${pass.external_college || 'External'} · Event #${pass.event_id || 1}) checked in at campus gate at ${timeStr}.`,
            'Gate Pass'
          );
          pushNotification(
            'super_admin',
            null,
            `External Event Entry: ${pass.student_name}`,
            `${pass.student_name} (${pass.visitor_roll_id || pass.qr_token}) entered campus for Event #${pass.event_id || 1} at ${timeStr}.`,
            'Gate Pass'
          );
          logAudit(req.user!, 'EVENT_VISITOR_GATE_ENTRY', 'Gate Pass', pass.qr_token, `External visitor checked in at ${timeStr}`);
          res.json({
            ok: true,
            actionTaken: 'entry',
            newStatus: 'Checked In',
            distanceMeters,
            withinGeofence,
            geofenceRadius: settings.geofence_radius_m,
            timeStr,
            isExternalVisitor: true,
            tracking_logs: getGatePassTrackingLogs(pass.id),
          });
          return;
        }

        if (pass.status !== 'Checked In') {
          res.status(400).json({ error: `External Event QR must be Checked In before Gate Exit (current: ${pass.status})` });
          return;
        }
        db.prepare(
          `UPDATE gate_passes
           SET status = 'Returned', actual_return_time = ?, return_lat = ?, return_lng = ?, geofence_verified = 1, verified_by = ?
           WHERE id = ?`
        ).run(timeStr, useLat, useLng, req.user!.name, pass.id);
        recordGatePassTracking(
          pass.id,
          'qr_exit',
          useLat,
          useLng,
          distanceMeters,
          withinCampus,
          `External Event QR departed campus at ${timeStr}`,
          req.user!.name
        );
        pushNotification(
          'campus_admin',
          null,
          `External Event Exit: ${pass.student_name}`,
          `${pass.student_name} (${pass.external_college || 'External'}) exited campus after Event #${pass.event_id || 1} at ${timeStr}.`,
          'Gate Pass'
        );
        logAudit(req.user!, 'EVENT_VISITOR_GATE_EXIT', 'Gate Pass', pass.qr_token, `External visitor exited campus at ${timeStr}`);
        res.json({
          ok: true,
          actionTaken: 'exit',
          newStatus: 'Returned',
          distanceMeters,
          withinGeofence,
          geofenceRadius: settings.geofence_radius_m,
          timeStr,
          isExternalVisitor: true,
          tracking_logs: getGatePassTrackingLogs(pass.id),
        });
        return;
      }

      if (resolvedAction === 'exit') {
        if (pass.status !== 'Approved') {
          res.status(400).json({ error: `Pass must be Approved before recording exit (current: ${pass.status})` });
          return;
        }
        if (!withinGeofence) {
          res.status(400).json({
            error: `Geo-fence check failed: device is ${distanceMeters}m from campus perimeter (max ${settings.geofence_radius_m}m).`,
          });
          return;
        }
        const mins = pass.timer_minutes > 0 ? pass.timer_minutes : 240;
        const startedAt = pass.timer_started_at || nowIso;
        const expiresAt = pass.timer_expires_at || new Date(Date.parse(startedAt) + mins * 60000).toISOString();
        db.prepare(
          `UPDATE gate_passes
           SET status = 'Exited', actual_exit_time = ?, timer_started_at = ?, timer_expires_at = ?, exit_lat = ?, exit_lng = ?, geofence_verified = 1, exit_notified = 1, verified_by = ?
           WHERE id = ?`
        ).run(timeStr, startedAt, expiresAt, useLat, useLng, req.user!.name, pass.id);
        recordGatePassTracking(
          pass.id,
          'qr_exit',
          useLat,
          useLng,
          distanceMeters,
          withinCampus,
          `QR Gate Exit verified at ${timeStr} (${idScanMode ? 'Gate Desk ID/QR' : `${distanceMeters}m GPS geo-fence`})`,
          req.user!.name
        );
        notifyGatePassStakeholders(
          `Campus Exit Tracked: ${pass.student_name}`,
          `${pass.student_name} (${pass.roll_or_emp_id || pass.department}) exited campus at ${timeStr} for ${pass.destination || pass.pass_type} (Return by ${pass.expected_return}).`
        );
        logAudit(
          req.user!,
          'GATE_EXIT_SCANNED',
          'Gate Pass',
          pass.qr_token,
          `ID ${pass.roll_or_emp_id || pass.qr_token} exit at ${timeStr} (${mins}m timer)`
        );
        res.json({
          ok: true,
          actionTaken: 'exit',
          newStatus: 'Exited',
          distanceMeters,
          withinGeofence,
          geofenceRadius: settings.geofence_radius_m,
          timeStr,
          idScanMode,
          timerExpiresAt: expiresAt,
          tracking_logs: getGatePassTrackingLogs(pass.id),
        });
        return;
      }

      if (resolvedAction === 'entry' || resolvedAction === 'return') {
        if (pass.status !== 'Exited' && pass.status !== 'Late Return') {
          res.status(400).json({ error: `Pass must be Exited before recording campus entry (current: ${pass.status})` });
          return;
        }
        if (!withinGeofence) {
          res.status(400).json({
            error: `Geo-fence check failed: device is ${distanceMeters}m from campus perimeter (max ${settings.geofence_radius_m}m).`,
          });
          return;
        }
        const isLate = pass.timer_expires_at
          ? Date.now() > Date.parse(pass.timer_expires_at)
          : timeStr > pass.expected_return;
        const newStatus = isLate ? 'Late Return' : 'Returned';
        db.prepare(
          `UPDATE gate_passes SET status = ?, actual_return_time = ?, return_lat = ?, return_lng = ?, geofence_verified = ?, verified_by = ? WHERE id = ?`
        ).run(newStatus, timeStr, useLat, useLng, withinGeofence ? 1 : 0, req.user!.name, pass.id);
        recordGatePassTracking(
          pass.id,
          'qr_return',
          useLat,
          useLng,
          distanceMeters,
          withinCampus,
          `QR Gate Return verified at ${timeStr} -> ${newStatus} (${idScanMode ? 'Gate Desk ID/QR' : `${distanceMeters}m GPS geo-fence`})`,
          req.user!.name
        );

        notifyGatePassStakeholders(
          `Campus Return (${newStatus}): ${pass.student_name}`,
          `${pass.student_name} (${pass.roll_or_emp_id || pass.department}) returned at ${timeStr} (expected ${pass.expected_return}).`
        );
        if (isLate) {
          pushNotification(
            'security',
            null,
            `Late Return: ${pass.student_name}`,
            `Returned at ${timeStr} (expected ${pass.expected_return}) on ID ${pass.roll_or_emp_id || pass.qr_token}.`,
            'Gate Pass'
          );
        }
        logAudit(
          req.user!,
          'GATE_RETURN_SCANNED',
          'Gate Pass',
          pass.qr_token,
          `ID ${pass.roll_or_emp_id || pass.qr_token} return at ${timeStr} -> ${newStatus}`
        );
        res.json({
          ok: true,
          actionTaken: 'return',
          newStatus,
          distanceMeters,
          withinGeofence,
          geofenceRadius: settings.geofence_radius_m,
          timeStr,
          idScanMode,
          tracking_logs: getGatePassTrackingLogs(pass.id),
        });
      }
    }
  );

  // ==================== MODULE 5: COLLEGE EVENT MANAGEMENT ====================
  router.get('/events', requireAuth, async (req: AuthedRequest, res) => {
    const isStudent = req.user!.role === 'student';
    const events = (
      isStudent
        ? db
            .prepare(
              `SELECT e.*,
                (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id) as registered_count,
                (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id AND r.checked_in = 1) as checked_in_count
               FROM events e WHERE e.status = 'Approved' ORDER BY e.event_date ASC, e.id DESC`
            )
            .all()
        : db
            .prepare(
              `SELECT e.*,
                (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id) as registered_count,
                (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id AND r.checked_in = 1) as checked_in_count
               FROM events e ORDER BY e.event_date ASC, e.id DESC`
            )
            .all()
    ) as Array<Record<string, unknown>>;

    const enriched = await Promise.all(
      events.map(async (ev) => {
        const forecast = predictEventTurnout(
          String(ev.category),
          Number(ev.max_participants),
          String(ev.event_date)
        );
        const attendanceQrUrl = await getCachedQrDataUrl(
          buildEventCheckinQrText(req, String(ev.attendance_qr_secret), toEventCheckinQrInfo(ev)),
          220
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

  // Public Event Attendance QR verification endpoint (non-PII, works for phone scans by external or campus attendees)
  router.get('/events/verify-checkin/:secret', async (req, res) => {
    const secret = extractEventQrToken(String(req.params.secret || ''));
    if (!secret) {
      res.status(400).json({ error: 'Event QR code is required' });
      return;
    }

    const ev = db
      .prepare(
        `SELECT e.id, e.title, e.category, e.department, e.description, e.event_date, e.start_time, e.end_time,
                e.venue_room, e.max_participants, e.registration_type, e.status, e.attendance_qr_secret,
                (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id) as registered_count,
                (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id AND r.checked_in = 1) as checked_in_count
         FROM events e
         WHERE LOWER(e.attendance_qr_secret) = LOWER(?)`
      )
      .get(secret) as Record<string, unknown> | undefined;

    if (!ev) {
      res.status(404).json({ error: `No event matched QR code "${secret}"` });
      return;
    }

    const settings = getAppSettingsMap();
    const attendance_qr_url = await getCachedQrDataUrl(
      buildEventCheckinQrText(req, String(ev.attendance_qr_secret), toEventCheckinQrInfo(ev)),
      220
    );
    res.json({
      event: { ...ev, attendance_qr_url },
      campus_name: settings.campus_name,
    });
  });

  // Public Registration QR verification endpoint (non-PII certificate/attendance lookup)
  router.get('/event-registrations/verify/:regCode', async (req, res) => {
    const regCode = extractEventQrToken(String(req.params.regCode || ''));
    if (!regCode) {
      res.status(400).json({ error: 'Registration QR code is required' });
      return;
    }

    const reg = db
      .prepare(
        `SELECT r.id, r.event_id, r.participant_name, r.team_name, r.department, r.registration_qr,
                r.checked_in, r.checked_in_at, r.certificate_code, r.is_external, r.external_college, r.external_roll_id,
                e.title as event_title, e.event_date, e.start_time, e.end_time, e.venue_room
         FROM event_registrations r
         JOIN events e ON r.event_id = e.id
         WHERE LOWER(r.registration_qr) = LOWER(?)`
      )
      .get(regCode) as Record<string, unknown> | undefined;

    if (!reg) {
      res.status(404).json({ error: `No registration matched QR "${regCode}"` });
      return;
    }
    const qr_data_url = await getCachedQrDataUrl(buildEventRegQrText(req, String(reg.registration_qr), toEventRegQrInfo(reg)), 220);
    const settings = getAppSettingsMap();
    res.json({ registration: { ...reg, qr_data_url }, campus_name: settings.campus_name });
  });

  // Scan Event Attendance QR (VC-EVT-...) to mark attendance & issue certificate for campus students OR other-college visitors
  router.post('/events/checkin-by-qr', async (req: AuthedRequest, res) => {
    let authedUser: JwtPayload | undefined;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        authedUser = jwt.verify(authHeader.slice(7).trim(), JWT_SECRET) as JwtPayload;
      } catch {
        authedUser = undefined;
      }
    }

    const { secret, participant_name, participant_type, external_college, external_roll_id, team_name, department } =
      req.body as {
        secret?: string;
        participant_name?: string;
        participant_type?: 'campus' | 'external';
        external_college?: string;
        external_roll_id?: string;
        team_name?: string;
        department?: string;
      };

    const cleanSecret = extractEventQrToken(secret || '');
    if (!cleanSecret) {
      res.status(400).json({ error: 'Event Attendance QR secret is required' });
      return;
    }

    const ev = db
      .prepare('SELECT id, title, event_date, start_time, end_time, venue_room, status, max_participants FROM events WHERE LOWER(attendance_qr_secret) = LOWER(?)')
      .get(cleanSecret) as
      | {
          id: number;
          title: string;
          event_date: string;
          start_time: string;
          end_time: string;
          venue_room: string;
          status: string;
          max_participants: number;
        }
      | undefined;

    if (!ev) {
      res.status(404).json({ error: `Event QR "${cleanSecret}" not found` });
      return;
    }
    if (ev.status !== 'Approved') {
      res.status(400).json({ error: `Event "${ev.title}" is ${ev.status} and not open for check-in yet` });
      return;
    }

    const nowIso = new Date().toISOString();
    const isExternal = participant_type === 'external' || !authedUser;

    if (isExternal) {
      const pName = (participant_name || '').trim();
      const extCollege = (external_college || '').trim();
      const extRoll = (external_roll_id || '').trim();
      if (!pName || !extCollege) {
        res.status(400).json({ error: 'Full name and college name are required for external participant check-in' });
        return;
      }

      const existing = db
        .prepare(
          `SELECT * FROM event_registrations
           WHERE event_id = ? AND COALESCE(is_external, 0) = 1
             AND ((? != '' AND LOWER(COALESCE(external_roll_id, '')) = LOWER(?))
               OR (LOWER(participant_name) = LOWER(?) AND LOWER(COALESCE(external_college, '')) = LOWER(?)))`
        )
        .get(ev.id, extRoll, extRoll, pName, extCollege) as Record<string, unknown> | undefined;

      if (existing) {
        const certCode =
          (existing.certificate_code as string | null) ||
          `CERT-VC-${new Date().getFullYear()}-${String(existing.id).padStart(4, '0')}`;
        const existingId = Number(existing.id);
        db.prepare(
          `UPDATE event_registrations
           SET checked_in = 1, checked_in_at = COALESCE(checked_in_at, ?), certificate_code = ?
           WHERE id = ?`
        ).run(nowIso, certCode, existingId);
        const updated = db
          .prepare(
            `SELECT r.*, e.title as event_title, e.event_date, e.venue_room
             FROM event_registrations r JOIN events e ON r.event_id = e.id WHERE r.id = ?`
          )
          .get(existingId) as Record<string, unknown>;
        const qr_data_url = await getCachedQrDataUrl(
          buildEventRegQrText(req, String(updated.registration_qr), toEventRegQrInfo(updated)),
          220
        );
        res.json({ ok: true, alreadyCheckedIn: Number(existing.checked_in) === 1, registration: { ...updated, qr_data_url }, event: ev });
        return;
      }

      const regQr = `VC-REG-EXT-${ev.id}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const pDept = (department || '').trim() ? `${department!.trim()} (${extCollege})` : `${extCollege} (External)`;
      const ins = db
        .prepare(
          `INSERT INTO event_registrations (event_id, user_id, participant_name, team_name, department, registration_qr, checked_in, checked_in_at, is_external, external_college, external_roll_id, created_at)
           VALUES (?, 0, ?, ?, ?, ?, 1, ?, 1, ?, ?, ?)`
        )
        .run(ev.id, pName, (team_name || '').trim(), pDept, regQr, nowIso, extCollege, extRoll || null, nowIso);
      const newId = Number(ins.lastInsertRowid);
      const certCode = `CERT-VC-${new Date().getFullYear()}-${String(newId).padStart(4, '0')}`;
      db.prepare('UPDATE event_registrations SET certificate_code = ? WHERE id = ?').run(certCode, newId);

      logAudit(authedUser || null, 'EVENT_QR_EXTERNAL_CHECKIN', 'Events', regQr, `External check-in: ${pName} (${extCollege}) -> ${ev.title}`);
      pushNotification(
        'event_coordinator',
        null,
        `Other-College Event Check-In: ${pName}`,
        `${pName} (${extCollege}${extRoll ? ` · ${extRoll}` : ''}) checked in to "${ev.title}" via Event QR.`,
        'Events'
      );

      const created = db
        .prepare(
          `SELECT r.*, e.title as event_title, e.event_date, e.venue_room
           FROM event_registrations r JOIN events e ON r.event_id = e.id WHERE r.id = ?`
        )
        .get(newId) as Record<string, unknown>;
      const qr_data_url = await getCachedQrDataUrl(buildEventRegQrText(req, regQr, toEventRegQrInfo(created)), 220);
      res.status(201).json({ ok: true, registration: { ...created, qr_data_url }, event: ev });
      return;
    }

    // Signed-in campus participant scanning Event Attendance QR
    const existingCampus = db
      .prepare('SELECT * FROM event_registrations WHERE event_id = ? AND user_id = ?')
      .get(ev.id, authedUser!.id) as Record<string, unknown> | undefined;

    if (existingCampus) {
      const certCode =
        (existingCampus.certificate_code as string | null) ||
        `CERT-VC-${new Date().getFullYear()}-${String(existingCampus.id).padStart(4, '0')}`;
      const existingCampusId = Number(existingCampus.id);
      db.prepare(
        `UPDATE event_registrations
         SET checked_in = 1, checked_in_at = COALESCE(checked_in_at, ?), certificate_code = ?
         WHERE id = ?`
      ).run(nowIso, certCode, existingCampusId);
      const updated = db
        .prepare(
          `SELECT r.*, e.title as event_title, e.event_date, e.venue_room
           FROM event_registrations r JOIN events e ON r.event_id = e.id WHERE r.id = ?`
        )
        .get(existingCampusId) as Record<string, unknown>;
      const qr_data_url = await getCachedQrDataUrl(
        buildEventRegQrText(req, String(updated.registration_qr), toEventRegQrInfo(updated)),
        220
      );
      res.json({ ok: true, alreadyCheckedIn: Number(existingCampus.checked_in) === 1, registration: { ...updated, qr_data_url }, event: ev });
      return;
    }

    const regQr = `VC-REG-${ev.id}-${authedUser!.id}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const ins = db
      .prepare(
        `INSERT INTO event_registrations (event_id, user_id, participant_name, team_name, department, registration_qr, checked_in, checked_in_at, is_external, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, 0, ?)`
      )
      .run(ev.id, authedUser!.id, (participant_name || authedUser!.name).trim(), (team_name || '').trim(), authedUser!.department, regQr, nowIso, nowIso);
    const newId = Number(ins.lastInsertRowid);
    const certCode = `CERT-VC-${new Date().getFullYear()}-${String(newId).padStart(4, '0')}`;
    db.prepare('UPDATE event_registrations SET certificate_code = ? WHERE id = ?').run(certCode, newId);

    logAudit(authedUser!, 'EVENT_QR_SELF_CHECKIN', 'Events', regQr, `Scanned Event QR for ${ev.title} -> ${certCode}`);
    const created = db
      .prepare(
        `SELECT r.*, e.title as event_title, e.event_date, e.venue_room
         FROM event_registrations r JOIN events e ON r.event_id = e.id WHERE r.id = ?`
      )
      .get(newId) as Record<string, unknown>;
    const qr_data_url = await getCachedQrDataUrl(buildEventRegQrText(req, regQr, toEventRegQrInfo(created)), 220);
    res.status(201).json({ ok: true, registration: { ...created, qr_data_url }, event: ev });
  });

  router.post(
    '/events',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty', 'event_coordinator']),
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

      const role = req.user!.role;
      const needsVenueOnCreate = role === 'super_admin' || role === 'campus_admin' || role === 'event_coordinator';
      if (!title || !category || !event_date || (needsVenueOnCreate && !venue_room)) {
        res.status(400).json({ error: 'Title, category, date, and venue are required' });
        return;
      }

      const bannerMap: Record<string, string> = {
        Technical: '/src/assets/images/event_tech_symposium_1796705170441.jpg',
        Cultural: '/src/assets/images/event_cultural_fest_1796705169056.jpg',
      };
      const bannerUrl = bannerMap[String(category)] || '/src/assets/images/campus_quad_banner_1796705168903.jpg';
      const secret = `VC-EVT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

      let status = 'Pending Admin';
      let hodApprovedBy: string | null = null;
      let coordinatorAllottedBy: string | null = null;
      let adminApprovedBy: string | null = null;
      let resolvedVenue = String(venue_room || '').trim() || 'Pending Coordinator Allotment';

      if (role === 'faculty') {
        status = 'Pending HOD';
        resolvedVenue = String(venue_room || '').trim() || 'Pending Coordinator Allotment';
      } else if (role === 'hod') {
        status = 'Pending Coordinator';
        hodApprovedBy = req.user!.name;
        resolvedVenue = String(venue_room || '').trim() || 'Pending Coordinator Allotment';
      } else if (role === 'event_coordinator') {
        // All Event Coordinator events require Campus Admin permission
        status = 'Pending Admin';
        coordinatorAllottedBy = req.user!.name;
      } else {
        status = 'Approved';
        adminApprovedBy = req.user!.name;
      }

      const result = db
        .prepare(
          `INSERT INTO events (title, category, department, description, event_date, start_time, end_time, venue_room, coordinator_id, coordinator_name, max_participants, registration_type, status, attendance_qr_secret, banner_url, requested_by_role, hod_approved_by, coordinator_allotted_by, admin_approved_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          String(title).trim(),
          String(category),
          String(department || req.user!.department),
          String(description || 'Official campus event.'),
          String(event_date),
          String(start_time || '10:00'),
          String(end_time || '16:00'),
          resolvedVenue,
          req.user!.id,
          req.user!.name,
          Math.max(20, Number(max_participants || 150)),
          String(registration_type || 'Both'),
          status,
          secret,
          bannerUrl,
          role,
          hodApprovedBy,
          coordinatorAllottedBy,
          adminApprovedBy,
          new Date().toISOString()
        );

      if (status === 'Pending HOD') {
        pushNotification(
          'hod',
          null,
          `Faculty Event Permission Request: ${String(title)}`,
          `Faculty ${req.user!.name} (${req.user!.department}) requested HOD permission for "${String(title)}" on ${String(event_date)}.`,
          'Events'
        );
      } else if (status === 'Pending Coordinator') {
        pushNotification(
          'event_coordinator',
          null,
          `HOD Requests Room Allotment & Timing: ${String(title)}`,
          `HOD ${req.user!.name} (${req.user!.department}) requested room allotment & timing for "${String(title)}" on ${String(event_date)}.`,
          'Events'
        );
      } else if (status === 'Pending Admin') {
        pushNotification(
          'campus_admin',
          null,
          `Coordinator Event Permission Request: ${String(title)}`,
          `Event Coordinator ${req.user!.name} requested Campus Admin permission for "${String(title)}" (${resolvedVenue}, ${String(event_date)} ${String(start_time || '10:00')}–${String(end_time || '16:00')}).`,
          'Events'
        );
      }

      logAudit(req.user!, status === 'Approved' ? 'CREATE_EVENT' : 'REQUEST_EVENT', 'Events', String(result.lastInsertRowid), `Event "${title}" (${status})`);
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
      const { status, venue_room, event_date, start_time, end_time, room_allotment_notes } = req.body as {
        status?: string;
        venue_room?: string;
        event_date?: string;
        start_time?: string;
        end_time?: string;
        room_allotment_notes?: string;
      };

      const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(id) as
        | {
            id: number;
            title: string;
            department: string;
            coordinator_id: number;
            coordinator_name: string;
            status: string;
            venue_room: string;
            event_date: string;
            start_time: string;
            end_time: string;
          }
        | undefined;
      if (!ev) {
        res.status(404).json({ error: 'Event not found' });
        return;
      }

      const role = req.user!.role;
      let nextStatus = status || '';

      if (role === 'hod') {
        if (ev.department !== req.user!.department) {
          res.status(403).json({ error: 'HOD can only grant permission for events in their own department' });
          return;
        }
        if (ev.status !== 'Pending HOD') {
          res.status(400).json({ error: `HOD permission applies only to Pending HOD events (current: ${ev.status})` });
          return;
        }
        if (status === 'Approved') {
          res.status(403).json({ error: 'HOD forwards events to Event Coordinator for room allotment & timing before Campus Admin approval' });
          return;
        }
        if (status === 'Rejected') {
          nextStatus = 'Rejected';
          db.prepare('UPDATE events SET status = ?, hod_approved_by = ? WHERE id = ?').run('Rejected', req.user!.name, id);
          pushNotification('faculty', ev.coordinator_id, `Event Rejected: ${ev.title}`, `HOD ${req.user!.name} declined your event proposal.`, 'Events');
        } else {
          nextStatus = 'Pending Coordinator';
          db.prepare('UPDATE events SET status = ?, hod_approved_by = ? WHERE id = ?').run(nextStatus, req.user!.name, id);
          pushNotification(
            'event_coordinator',
            null,
            `Room Allotment & Timing Needed: ${ev.title}`,
            `HOD ${req.user!.name} approved "${ev.title}" (${ev.department}) and requested room allotment & timing from Event Coordinator.`,
            'Events'
          );
          pushNotification(
            'faculty',
            ev.coordinator_id,
            `HOD Approved · Sent to Coordinator: ${ev.title}`,
            `HOD ${req.user!.name} granted permission and forwarded to Event Coordinator for room & timing allotment.`,
            'Events'
          );
        }
      } else if (role === 'event_coordinator') {
        if (status === 'Approved') {
          res.status(403).json({ error: 'Event Coordinator must get permission from Campus Admin before publishing any event' });
          return;
        }
        if (ev.status !== 'Pending Coordinator') {
          res.status(400).json({ error: `Coordinator room & timing allotment applies to Pending Coordinator events (current: ${ev.status})` });
          return;
        }
        if (status === 'Rejected') {
          nextStatus = 'Rejected';
          db.prepare('UPDATE events SET status = ?, coordinator_allotted_by = ? WHERE id = ?').run('Rejected', req.user!.name, id);
          pushNotification('hod', null, `Event Declined by Coordinator: ${ev.title}`, `Event Coordinator ${req.user!.name} declined room allotment for "${ev.title}".`, 'Events');
        } else {
          const allottedRoom = (venue_room || '').trim();
          if (!allottedRoom || allottedRoom === 'Pending Coordinator Allotment') {
            res.status(400).json({ error: 'Please allot a valid room / venue hall before sending to Campus Admin' });
            return;
          }
          const allottedDate = (event_date || ev.event_date).trim();
          const allottedStart = (start_time || ev.start_time).trim();
          const allottedEnd = (end_time || ev.end_time).trim();
          const notes = (room_allotment_notes || '').trim() || `Allotted ${allottedRoom} (${allottedStart}–${allottedEnd}) by Coordinator ${req.user!.name}`;

          nextStatus = 'Pending Admin';
          db.prepare(
            `UPDATE events
             SET status = ?, venue_room = ?, event_date = ?, start_time = ?, end_time = ?, coordinator_allotted_by = ?, room_allotment_notes = ?
             WHERE id = ?`
          ).run(nextStatus, allottedRoom, allottedDate, allottedStart, allottedEnd, req.user!.name, notes, id);

          pushNotification(
            'campus_admin',
            null,
            `Event Permission Needed: ${ev.title}`,
            `Coordinator ${req.user!.name} allotted ${allottedRoom} on ${allottedDate} (${allottedStart}–${allottedEnd}). Campus Admin permission required.`,
            'Events'
          );
          pushNotification(
            'hod',
            null,
            `Room & Timing Allotted: ${ev.title}`,
            `Coordinator allotted ${allottedRoom} on ${allottedDate} (${allottedStart}–${allottedEnd}). Forwarded to Campus Admin for final permission.`,
            'Events'
          );
          pushNotification(
            'faculty',
            ev.coordinator_id,
            `Room & Timing Confirmed: ${ev.title}`,
            `Coordinator allotted ${allottedRoom} (${allottedDate} ${allottedStart}–${allottedEnd}); awaiting Campus Admin permission.`,
            'Events'
          );
        }
      } else {
        // Campus Admin or Super Admin grants final event permission
        if (!status || !['Approved', 'Rejected', 'Completed'].includes(status)) {
          res.status(400).json({ error: 'Valid event decision (Approved, Rejected, Completed) is required' });
          return;
        }
        nextStatus = status;
        db.prepare(
          `UPDATE events
           SET status = ?,
               admin_approved_by = ?,
               venue_room = COALESCE(NULLIF(?, ''), venue_room),
               start_time = COALESCE(NULLIF(?, ''), start_time),
               end_time = COALESCE(NULLIF(?, ''), end_time)
           WHERE id = ?`
        ).run(nextStatus, req.user!.name, (venue_room || '').trim(), (start_time || '').trim(), (end_time || '').trim(), id);

        pushNotification(
          'event_coordinator',
          null,
          `Event ${nextStatus} by Campus Admin: ${ev.title}`,
          `${req.user!.name} marked "${ev.title}" (${ev.venue_room} · ${ev.event_date}) as ${nextStatus}.`,
          'Events'
        );
        pushNotification(
          'hod',
          null,
          `Event ${nextStatus}: ${ev.title}`,
          `${req.user!.name} marked "${ev.title}" as ${nextStatus}.`,
          'Events'
        );
        if (ev.coordinator_id) {
          pushNotification(
            'faculty',
            ev.coordinator_id,
            `Event ${nextStatus}: ${ev.title}`,
            `Campus Admin (${req.user!.name}) marked "${ev.title}" as ${nextStatus}.`,
            'Events'
          );
        }
      }

      logAudit(req.user!, 'UPDATE_EVENT_STATUS', 'Events', String(id), `Transitioned ${ev.status} -> ${nextStatus}`);
      res.json({ ok: true, status: nextStatus });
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
      (rows as Array<Record<string, unknown>>).map(async (r) => ({
        ...r,
        qr_data_url: await getCachedQrDataUrl(buildEventRegQrText(req, String(r.registration_qr), toEventRegQrInfo(r)), 220),
      }))
    );
    res.json({ registrations: enriched });
  });

  router.post('/events/:id/register', requireAuth, async (req: AuthedRequest, res) => {
    const eventId = Number(req.params.id);
    const {
      participant_name,
      team_name,
      department,
      user_id,
      is_external,
      external_college,
      external_roll_id,
      auto_checkin,
    } = req.body as Record<string, unknown>;
    const ev = db.prepare('SELECT id, title, status FROM events WHERE id = ?').get(eventId) as
      | { id: number; title: string; status: string }
      | undefined;
    if (!ev) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }

    const isExternal = Boolean(is_external);
    const pName = String(participant_name || (isExternal ? '' : req.user!.name)).trim();
    if (!pName) {
      res.status(400).json({ error: 'Participant name is required' });
      return;
    }

    const extCollege = String(external_college || '').trim();
    const extRoll = String(external_roll_id || '').trim();
    if (isExternal && !extCollege) {
      res.status(400).json({ error: 'College name is required for other-college participants' });
      return;
    }

    const targetUserId = isExternal ? 0 : user_id ? Number(user_id) : req.user!.id;
    const pDept = isExternal
      ? String(department || '').trim()
        ? `${String(department).trim()} (${extCollege})`
        : `${extCollege} (External)`
      : String(department || req.user!.department);

    const existing = isExternal
      ? db
          .prepare(
            `SELECT id FROM event_registrations
             WHERE event_id = ? AND COALESCE(is_external, 0) = 1
               AND ((? != '' AND LOWER(COALESCE(external_roll_id, '')) = LOWER(?))
                 OR (LOWER(participant_name) = LOWER(?) AND LOWER(COALESCE(external_college, '')) = LOWER(?)))`
          )
          .get(eventId, extRoll, extRoll, pName, extCollege)
      : db
          .prepare('SELECT id FROM event_registrations WHERE event_id = ? AND user_id = ? AND LOWER(participant_name) = LOWER(?)')
          .get(eventId, targetUserId, pName);

    if (existing) {
      res.status(409).json({ error: 'Participant is already registered for this event' });
      return;
    }

    const qrCode = isExternal
      ? `VC-REG-EXT-${eventId}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`
      : `VC-REG-${eventId}-${targetUserId}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const canInstantCheckIn =
      Boolean(auto_checkin) && ['super_admin', 'campus_admin', 'event_coordinator', 'security'].includes(req.user!.role);
    const nowIso = new Date().toISOString();

    const result = db
      .prepare(
        `INSERT INTO event_registrations (event_id, user_id, participant_name, team_name, department, registration_qr, checked_in, checked_in_at, is_external, external_college, external_roll_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        eventId,
        targetUserId,
        pName,
        String(team_name || ''),
        pDept,
        qrCode,
        canInstantCheckIn ? 1 : 0,
        canInstantCheckIn ? nowIso : null,
        isExternal ? 1 : 0,
        isExternal ? extCollege : null,
        isExternal && extRoll ? extRoll : null,
        nowIso
      );

    const regId = Number(result.lastInsertRowid);
    let certCode: string | null = null;
    if (canInstantCheckIn) {
      certCode = `CERT-VC-${new Date().getFullYear()}-${String(regId).padStart(4, '0')}`;
      db.prepare('UPDATE event_registrations SET certificate_code = ? WHERE id = ?').run(certCode, regId);
    }

    logAudit(
      req.user!,
      isExternal ? 'EVENT_REGISTER_EXTERNAL' : 'EVENT_REGISTER',
      'Events',
      qrCode,
      `Registered ${pName}${isExternal ? ` (${extCollege})` : ''} for ${ev.title}`
    );

    const created = db
      .prepare(
        `SELECT r.*, e.title as event_title, e.event_date, e.venue_room
         FROM event_registrations r JOIN events e ON r.event_id = e.id WHERE r.id = ?`
      )
      .get(regId) as Record<string, unknown>;
    const qr_data_url = await getCachedQrDataUrl(buildEventRegQrText(req, qrCode, toEventRegQrInfo(created)), 220);
    res.status(201).json({
      id: regId,
      registration_qr: qrCode,
      certificate_code: certCode,
      registration: { ...created, qr_data_url },
    });
  });

  router.post(
    '/event-registrations/checkin',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'event_coordinator', 'security']),
    async (req: AuthedRequest, res) => {
      const body = req.body as {
        registration_qr?: string;
        qr_code?: string;
        code?: string;
        event_id?: number | string;
      };
      const code = extractEventQrToken(body.registration_qr || body.qr_code || body.code || '');
      if (!code) {
        res.status(400).json({ error: 'Student ID, Registration QR, or Gate Pass QR is required' });
        return;
      }

      const requestedEventId = body.event_id ? Number(body.event_id) : null;
      const nowIso = new Date().toISOString();
      let fromGatePass = false;
      let fromStudentId = false;
      let gatePassToken: string | null = null;

      type MatchedRegRow = {
        id: number;
        event_id: number;
        participant_name: string;
        certificate_code: string | null;
        registration_qr: string;
        is_external?: number;
        external_college?: string | null;
        event_title?: string;
      };

      const fetchRegById = (regId: number): MatchedRegRow | undefined =>
        db
          .prepare(
            `SELECT r.*, e.title as event_title FROM event_registrations r
             LEFT JOIN events e ON r.event_id = e.id WHERE r.id = ?`
          )
          .get(regId) as MatchedRegRow | undefined;

      const resolveTargetApprovedEvent = (preferredId?: number | null) => {
        if (preferredId) {
          const ev = db
            .prepare("SELECT id, title, status FROM events WHERE id = ?")
            .get(preferredId) as { id: number; title: string; status: string } | undefined;
          if (ev) return ev;
        }
        return db
          .prepare("SELECT id, title, status FROM events WHERE status = 'Approved' ORDER BY event_date ASC, id ASC LIMIT 1")
          .get() as { id: number; title: string; status: string } | undefined;
      };

      const ensureCampusStudentCheckedIn = (
        student: { id: number; name: string; department: string; roll_or_emp_id: string },
        preferredEventId?: number | null
      ): MatchedRegRow | null => {
        let existing: MatchedRegRow | undefined;
        if (preferredEventId) {
          existing = db
            .prepare(
              `SELECT r.*, e.title as event_title FROM event_registrations r
               LEFT JOIN events e ON r.event_id = e.id
               WHERE r.user_id = ? AND r.event_id = ?
               ORDER BY r.id DESC LIMIT 1`
            )
            .get(student.id, preferredEventId) as MatchedRegRow | undefined;
        } else {
          existing = db
            .prepare(
              `SELECT r.*, e.title as event_title FROM event_registrations r
               JOIN events e ON r.event_id = e.id
               WHERE r.user_id = ? AND e.status = 'Approved'
               ORDER BY r.checked_in ASC, r.id DESC LIMIT 1`
            )
            .get(student.id) as MatchedRegRow | undefined;
        }
        if (existing) return existing;

        const targetEv = resolveTargetApprovedEvent(preferredEventId);
        if (!targetEv || targetEv.status !== 'Approved') return null;

        const newRegQr = `VC-REG-${targetEv.id}-${student.id}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const ins = db
          .prepare(
            `INSERT INTO event_registrations (event_id, user_id, participant_name, team_name, department, registration_qr, checked_in, checked_in_at, is_external, created_at)
             VALUES (?, ?, ?, '', ?, ?, 1, ?, 0, ?)`
          )
          .run(targetEv.id, student.id, student.name, student.department, newRegQr, nowIso, nowIso);
        return fetchRegById(Number(ins.lastInsertRowid)) || null;
      };

      // 1. Direct Registration QR or External Roll ID match
      let reg = (
        requestedEventId
          ? db
              .prepare(
                `SELECT r.*, e.title as event_title FROM event_registrations r
                 LEFT JOIN events e ON r.event_id = e.id
                 WHERE r.event_id = ? AND (LOWER(r.registration_qr) = LOWER(?) OR (r.external_roll_id IS NOT NULL AND LOWER(r.external_roll_id) = LOWER(?)))`
              )
              .get(requestedEventId, code, code)
          : undefined
      ) as MatchedRegRow | undefined;

      if (!reg) {
        reg = db
          .prepare(
            `SELECT r.*, e.title as event_title FROM event_registrations r
             LEFT JOIN events e ON r.event_id = e.id
             WHERE LOWER(r.registration_qr) = LOWER(?) OR (r.external_roll_id IS NOT NULL AND LOWER(r.external_roll_id) = LOWER(?))
             ORDER BY r.id DESC LIMIT 1`
          )
          .get(code, code) as MatchedRegRow | undefined;
      }

      // 2. Match ANY Gate Pass QR (External Event Visitor Gate Pass VC-EXT-... OR Student Gate Pass VC-GP-...)
      if (!reg) {
        const matchedPass = db
          .prepare(
            `SELECT * FROM gate_passes
             WHERE LOWER(qr_token) = LOWER(?) OR LOWER(COALESCE(visitor_roll_id, '')) = LOWER(?)
             ORDER BY id DESC LIMIT 1`
          )
          .get(code, code) as
          | {
              id: number;
              user_id: number;
              event_id: number | null;
              student_name: string;
              department: string;
              is_external_visitor?: number;
              external_college: string | null;
              visitor_roll_id: string | null;
              qr_token: string;
              status: string;
            }
          | undefined;

        if (matchedPass) {
          fromGatePass = true;
          gatePassToken = matchedPass.qr_token;

          if (Number(matchedPass.is_external_visitor) === 1) {
            const evId = requestedEventId || matchedPass.event_id || resolveTargetApprovedEvent()?.id || 1;
            const existingExt = db
              .prepare(
                `SELECT r.*, e.title as event_title FROM event_registrations r
                 LEFT JOIN events e ON r.event_id = e.id
                 WHERE r.event_id = ? AND COALESCE(r.is_external, 0) = 1
                   AND (LOWER(COALESCE(r.external_roll_id, '')) = LOWER(?) OR LOWER(r.participant_name) = LOWER(?))`
              )
              .get(evId, matchedPass.visitor_roll_id || '', matchedPass.student_name) as MatchedRegRow | undefined;

            if (existingExt) {
              reg = existingExt;
            } else {
              const newRegQr = `VC-REG-EXT-${evId}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
              const collegeName = matchedPass.external_college || 'External College';
              const ins = db
                .prepare(
                  `INSERT INTO event_registrations (event_id, user_id, participant_name, team_name, department, registration_qr, checked_in, checked_in_at, is_external, external_college, external_roll_id, created_at)
                   VALUES (?, 0, ?, '', ?, ?, 1, ?, 1, ?, ?, ?)`
                )
                .run(
                  evId,
                  matchedPass.student_name,
                  `${collegeName} (External)`,
                  newRegQr,
                  nowIso,
                  collegeName,
                  matchedPass.visitor_roll_id || matchedPass.qr_token,
                  nowIso
                );
              reg = fetchRegById(Number(ins.lastInsertRowid));
            }

            if (matchedPass.status === 'Approved') {
              const { timeStr } = getLocalDateAndTimeStrings();
              db.prepare(
                "UPDATE gate_passes SET status = 'Checked In', actual_exit_time = COALESCE(actual_exit_time, ?) WHERE id = ?"
              ).run(timeStr, matchedPass.id);
              recordGatePassTracking(
                matchedPass.id,
                'qr_entry',
                null,
                null,
                0,
                1,
                `External visitor verified for event attendance (${matchedPass.qr_token})`,
                req.user!.name
              );
            }
          } else if (matchedPass.user_id > 0) {
            const studentRow = db
              .prepare('SELECT id, name, department, roll_or_emp_id FROM users WHERE id = ?')
              .get(matchedPass.user_id) as
              | { id: number; name: string; department: string; roll_or_emp_id: string }
              | undefined;
            if (studentRow) {
              const resolved = ensureCampusStudentCheckedIn(studentRow, requestedEventId || matchedPass.event_id);
              if (resolved) {
                reg = resolved;
              }
            }
          }
        }
      }

      // 3. Match Campus Student / User Roll ID (e.g. 24CSE1042)
      if (!reg) {
        const studentRow = db
          .prepare('SELECT id, name, department, roll_or_emp_id FROM users WHERE LOWER(roll_or_emp_id) = LOWER(?)')
          .get(code) as
          | { id: number; name: string; department: string; roll_or_emp_id: string }
          | undefined;
        if (studentRow) {
          fromStudentId = true;
          const resolved = ensureCampusStudentCheckedIn(studentRow, requestedEventId);
          if (resolved) {
            reg = resolved;
          } else {
            res.status(400).json({ error: `No Approved campus event is open to mark attendance for ${studentRow.name}` });
            return;
          }
        }
      }

      if (!reg) {
        res.status(404).json({ error: `No student ID, event registration, or gate pass QR matched "${code}"` });
        return;
      }

      const certCode = reg.certificate_code || `CERT-VC-${new Date().getFullYear()}-${String(reg.id).padStart(4, '0')}`;
      db.prepare('UPDATE event_registrations SET checked_in = 1, checked_in_at = COALESCE(checked_in_at, ?), certificate_code = ? WHERE id = ?').run(
        nowIso,
        certCode,
        reg.id
      );

      logAudit(
        req.user!,
        fromGatePass ? 'EVENT_CHECKIN_VIA_GATE_PASS' : fromStudentId ? 'EVENT_CHECKIN_VIA_STUDENT_ID' : 'EVENT_CHECKIN',
        'Events',
        reg.registration_qr,
        `Verified attendance for ${reg.participant_name}${gatePassToken ? ` (Gate Pass ${gatePassToken})` : ''} & issued ${certCode}`
      );
      const updated = db
        .prepare(
          `SELECT r.*, e.title as event_title, e.event_date, e.venue_room
           FROM event_registrations r JOIN events e ON r.event_id = e.id WHERE r.id = ?`
        )
        .get(reg.id) as Record<string, unknown>;
      const qr_data_url = await getCachedQrDataUrl(
        buildEventRegQrText(req, String(updated.registration_qr), toEventRegQrInfo(updated)),
        220
      );

      res.json({
        ok: true,
        from_gate_pass: fromGatePass,
        from_student_id: fromStudentId,
        gate_pass_token: gatePassToken,
        certificate_code: certCode,
        participant_name: reg.participant_name,
        event_title: updated.event_title || reg.event_title || null,
        is_external: Number(reg.is_external) === 1,
        external_college: reg.external_college || null,
        registration: { ...updated, qr_data_url },
      });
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

  // ==================== MODULE 6: COMPLAINT MANAGEMENT (WITH ML TRIAGE & PHOTO-COPY ROUTING) ====================
  router.get(
    '/complaints',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty', 'security', 'event_coordinator', 'maintenance']),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      let rows;
      if (user.role === 'maintenance') {
        rows = db
          .prepare(
            `SELECT * FROM complaints
             WHERE COALESCE(routed_stage, 'campus_admin') = 'maintenance' OR assigned_to_id = ?
             ORDER BY id DESC`
          )
          .all(user.id);
      } else if (user.role === 'security' || user.role === 'event_coordinator') {
        rows = db.prepare('SELECT * FROM complaints WHERE reporter_id = ? ORDER BY id DESC').all(user.id);
      } else if (user.role === 'hod' || user.role === 'faculty') {
        rows = db
          .prepare('SELECT * FROM complaints WHERE department = ? OR reporter_id = ? ORDER BY id DESC')
          .all(user.department, user.id);
      } else if (user.role === 'campus_admin') {
        rows = db
          .prepare("SELECT * FROM complaints WHERE COALESCE(routed_stage, 'campus_admin') != 'hod' ORDER BY id DESC")
          .all();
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
    }
  );

  router.post(
    '/complaints',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty', 'security', 'event_coordinator']),
    (req: AuthedRequest, res) => {
      const { category, location_room, title, description, priority, photo_url, send_to_maintenance, assigned_to_id } =
        req.body as {
          category?: string;
          location_room?: string;
          title?: string;
          description?: string;
          priority?: string;
          photo_url?: string;
          send_to_maintenance?: boolean;
          assigned_to_id?: number;
        };
      if (!category || !location_room || !title || !description) {
        res.status(400).json({ error: 'Category, room/location, title, and description are required' });
        return;
      }

      // Validate photo_url safely (allow relative /src/assets or data:image/jpeg;base64 / png / webp)
      let safePhoto: string | null = null;
      if (
        photo_url &&
        (photo_url.startsWith('/src/assets/') || /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(photo_url))
      ) {
        safePhoto = photo_url;
      }
      if (!safePhoto) {
        res.status(400).json({ error: 'Please attach a photo copy of the complaint issue before sending.' });
        return;
      }

      const triage = predictComplaintTriage(title, description, category, location_room);
      const settings = getAppSettingsMap();
      const finalPriority = priority || (settings.ml_auto_triage ? triage.predictedPriority : 'Medium');

      const isAdminSender = req.user!.role === 'super_admin' || req.user!.role === 'campus_admin';
      const isFacultySender = req.user!.role === 'faculty';
      const sendDirectlyToMaintenance = isAdminSender && send_to_maintenance !== false;
      const routedStage: 'hod' | 'campus_admin' | 'maintenance' = sendDirectlyToMaintenance
        ? 'maintenance'
        : isFacultySender
        ? 'hod'
        : 'campus_admin';

      let assignedId: number | null = null;
      let assignedName: string | null = null;
      let initialStatus = 'Open';
      if (sendDirectlyToMaintenance && assigned_to_id) {
        const tech = db
          .prepare("SELECT id, name FROM users WHERE id = ? AND role = 'maintenance'")
          .get(Number(assigned_to_id)) as { id: number; name: string } | undefined;
        if (tech) {
          assignedId = tech.id;
          assignedName = tech.name;
          initialStatus = 'Assigned';
        }
      }

      const nowIso = new Date().toISOString();
      const forwardedByName = sendDirectlyToMaintenance ? req.user!.name : null;
      const forwardedByRole = sendDirectlyToMaintenance ? req.user!.role : null;
      const forwardedAt = sendDirectlyToMaintenance ? nowIso : null;

      const result = db
        .prepare(
          `INSERT INTO complaints (reporter_id, reporter_name, reporter_role, department, category, location_room, title, description, priority, ml_predicted_priority, ml_confidence, photo_url, assigned_to_id, assigned_to_name, status, routed_stage, forwarded_by_name, forwarded_by_role, forwarded_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          req.user!.id,
          req.user!.name,
          req.user!.role,
          req.user!.department,
          category,
          location_room.trim(),
          title.trim(),
          description.trim(),
          finalPriority,
          triage.predictedPriority,
          triage.confidence,
          safePhoto,
          assignedId,
          assignedName,
          initialStatus,
          routedStage,
          forwardedByName,
          forwardedByRole,
          forwardedAt,
          nowIso
        );

      if (sendDirectlyToMaintenance) {
        pushNotification(
          'maintenance',
          assignedId,
          `Photo Copy Complaint Sent to Maintenance: ${location_room.trim()}`,
          `${req.user!.name} (${ROLE_LABELS[req.user!.role]}) sent "${title.trim()}" with photo copy to Maintenance.`,
          'Complaints'
        );
      } else if (routedStage === 'hod') {
        pushNotification(
          'hod',
          null,
          `Staff Complaint Request from ${req.user!.name}: ${location_room.trim()}`,
          `${req.user!.name} (${req.user!.department}) submitted "${title.trim()}" with photo copy to HOD for Campus Admin escalation.`,
          'Complaints'
        );
      } else {
        pushNotification(
          'campus_admin',
          null,
          `Photo Copy Complaint from ${req.user!.name}: ${location_room.trim()}`,
          `${ROLE_LABELS[req.user!.role]} submitted "${title.trim()}" with photo copy to Campus Admin.`,
          'Complaints'
        );
      }

      logAudit(
        req.user!,
        'SUBMIT_COMPLAINT',
        'Complaints',
        String(result.lastInsertRowid),
        `Routed=${routedStage}, Priority=${finalPriority}, ML=${triage.predictedPriority}`
      );
      retrainMLFromDatabase();
      res.status(201).json({
        id: Number(result.lastInsertRowid),
        routed_stage: routedStage,
        ml_predicted_priority: triage.predictedPriority,
        ml_confidence: triage.confidence,
        ml_est_hours: triage.estimatedHours,
      });
    }
  );

  router.patch(
    '/complaints/:id',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'maintenance']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const {
        status,
        priority,
        assigned_to_id,
        resolution_remarks,
        completion_photo_url,
        forward_to_campus_admin,
        forward_to_maintenance,
      } = req.body as Record<string, unknown>;
      const existing = db.prepare('SELECT * FROM complaints WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Complaint not found' });
        return;
      }

      const isDispatcher = req.user!.role === 'super_admin' || req.user!.role === 'campus_admin';
      const currentStage = String(existing.routed_stage || 'campus_admin');

      if (req.user!.role === 'hod') {
        if (String(existing.department) !== req.user!.department) {
          res.status(403).json({ error: 'HOD can only forward complaints from their own department' });
          return;
        }
        if (currentStage !== 'hod') {
          res.status(400).json({ error: 'This complaint has already been sent past HOD' });
          return;
        }
        if (forward_to_maintenance === true || assigned_to_id || status === 'Resolved' || status === 'Closed') {
          res.status(403).json({ error: 'HOD can only forward complaint requests to Campus Admin' });
          return;
        }
        if (forward_to_campus_admin !== true) {
          res.status(400).json({ error: 'Specify forward_to_campus_admin=true to request Campus Admin' });
          return;
        }
        const nowIso = new Date().toISOString();
        db.prepare(
          `UPDATE complaints
           SET routed_stage = 'campus_admin', forwarded_by_name = ?, forwarded_by_role = 'hod', forwarded_at = ?
           WHERE id = ?`
        ).run(req.user!.name, nowIso, id);

        pushNotification(
          'campus_admin',
          null,
          `HOD Complaint Request (#${id}): ${String(existing.location_room)}`,
          `${req.user!.name} (HOD · ${req.user!.department}) forwarded "${String(existing.title)}" photo copy to Campus Admin.`,
          'Complaints'
        );
        pushNotification(
          String(existing.reporter_role || 'faculty'),
          Number(existing.reporter_id),
          `Complaint #${id} Sent to Campus Admin`,
          `HOD (${req.user!.name}) forwarded "${String(existing.title)}" to Campus Admin.`,
          'Complaints'
        );
        logAudit(req.user!, 'HOD_FORWARD_COMPLAINT', 'Complaints', String(id), 'Routed hod -> campus_admin');
        res.json({ ok: true, routed_stage: 'campus_admin' });
        return;
      }

      if (req.user!.role === 'campus_admin' && currentStage === 'hod') {
        res.status(403).json({ error: 'Staff complaint must be requested through HOD before Campus Admin can process or dispatch it' });
        return;
      }

      if (req.user!.role === 'maintenance' && currentStage !== 'maintenance' && Number(existing.assigned_to_id || 0) !== req.user!.id) {
        res.status(403).json({ error: 'Only complaints sent by Super Admin or Campus Admin can be handled by Maintenance' });
        return;
      }

      if ((forward_to_maintenance === true || assigned_to_id) && !isDispatcher) {
        res.status(403).json({ error: 'Only Super Admin or Campus Admin can send complaint photo copies to the Maintenance department' });
        return;
      }

      if (status === 'In Progress' && req.user!.role !== 'maintenance') {
        res.status(403).json({ error: 'Only Maintenance staff can start repair work on a complaint' });
        return;
      }

      let assignedName = existing.assigned_to_name as string | null;
      let assignedId = existing.assigned_to_id as number | null;
      if (assigned_to_id) {
        const tech = db
          .prepare("SELECT id, name FROM users WHERE id = ? AND role = 'maintenance'")
          .get(Number(assigned_to_id)) as { id: number; name: string } | undefined;
        if (tech) {
          assignedId = tech.id;
          assignedName = tech.name;
        }
      }

      const nowIso = new Date().toISOString();
      const shouldDispatchToMaintenance = isDispatcher && (forward_to_maintenance === true || Boolean(assigned_to_id));
      const nextRoutedStage = shouldDispatchToMaintenance ? 'maintenance' : currentStage;
      const nextForwardedByName = shouldDispatchToMaintenance
        ? req.user!.name
        : (existing.forwarded_by_name as string | null);
      const nextForwardedByRole = shouldDispatchToMaintenance
        ? req.user!.role
        : (existing.forwarded_by_role as string | null);
      const nextForwardedAt = shouldDispatchToMaintenance
        ? nowIso
        : (existing.forwarded_at as string | null);

      let safeCompletionPhoto = existing.completion_photo_url as string | null;
      if (
        typeof completion_photo_url === 'string' &&
        (completion_photo_url.startsWith('/src/assets/') || /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(completion_photo_url))
      ) {
        safeCompletionPhoto = completion_photo_url;
      }

      const nextStatus = String(status || (assigned_to_id && existing.status === 'Open' ? 'Assigned' : existing.status));
      const resolvedAt =
        nextStatus === 'Resolved' || nextStatus === 'Closed' ? String(existing.resolved_at || nowIso) : null;

      db.prepare(
        `UPDATE complaints
         SET status = ?, priority = ?, assigned_to_id = ?, assigned_to_name = ?, routed_stage = ?, forwarded_by_name = ?, forwarded_by_role = ?, forwarded_at = ?, resolution_remarks = ?, completion_photo_url = ?, resolved_at = ?
         WHERE id = ?`
      ).run(
        nextStatus,
        String(priority || existing.priority),
        assignedId,
        assignedName,
        nextRoutedStage,
        nextForwardedByName,
        nextForwardedByRole,
        nextForwardedAt,
        resolution_remarks !== undefined ? String(resolution_remarks) : (existing.resolution_remarks as string | null),
        safeCompletionPhoto,
        resolvedAt,
        id
      );

      if (shouldDispatchToMaintenance) {
        pushNotification(
          'maintenance',
          assignedId,
          `Photo Copy Dispatched to Maintenance (#${id})`,
          `${req.user!.name} (${ROLE_LABELS[req.user!.role]}) sent "${String(existing.title)}" photo copy to Maintenance${assignedName ? ` (${assignedName})` : ''}.`,
          'Complaints'
        );
      }

      pushNotification(
        String(existing.reporter_role || 'faculty'),
        Number(existing.reporter_id),
        `Complaint #${id} Updated: ${nextStatus}`,
        `${String(existing.title)} is now ${nextStatus}${shouldDispatchToMaintenance ? ' (sent to Maintenance Dept)' : ''}.`,
        'Complaints'
      );
      logAudit(
        req.user!,
        shouldDispatchToMaintenance ? 'DISPATCH_COMPLAINT_MAINTENANCE' : 'UPDATE_COMPLAINT',
        'Complaints',
        String(id),
        `Stage=${nextRoutedStage}, Status=${nextStatus}, Assignee=${assignedName || 'Unassigned'}`
      );
      res.json({ ok: true, routed_stage: nextRoutedStage });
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

  // Super Admin only: Export full Visioncampus workspace source without platform metadata or secret/DB files
  router.get(
    '/export/clean-workspace.zip',
    requireAuth,
    requireRoles(['super_admin']),
    async (req: AuthedRequest, res) => {
      try {
        const rootDir = path.resolve(process.cwd());
        const zip = new JSZip();
        const projectRoot = zip.folder('visioncampus');
        const excludedTopDirs = new Set([
          '.aistudio',
          '.git',
          '.vercel',
          'node_modules',
          'dist',
          'build',
          'coverage',
          '__pycache__',
          '.venv',
        ]);

        const walkClean = (dir: string) => {
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const entry of entries) {
            const abs = path.resolve(dir, entry.name);
            if (!abs.startsWith(rootDir + path.sep)) continue;
            const rel = path.relative(rootDir, abs).replace(/\\/g, '/');
            if (rel.includes('aistudio')) continue;
            if (excludedTopDirs.has(entry.name)) continue;
            if (entry.name === '.DS_Store' || entry.name === '.env' || entry.name.endsWith('.pyc')) continue;
            if (/\.db($|-)/i.test(entry.name) || entry.name.endsWith('.log')) continue;

            if (entry.isDirectory()) {
              walkClean(abs);
            } else if (entry.isFile()) {
              projectRoot?.file(rel, fs.readFileSync(abs));
            }
          }
        };

        walkClean(rootDir);
        const archiveBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
        logAudit(req.user!, 'EXPORT_CLEAN_SOURCE', 'Export', 'ZIP', 'Downloaded clean Visioncampus full-stack source ZIP');
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', 'attachment; filename="visioncampus_clean_source.zip"');
        res.send(archiveBuffer);
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate clean source ZIP' });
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
    requireRoles(['super_admin', 'campus_admin', 'student']),
    (_req, res) => {
      const books = db.prepare('SELECT * FROM library_books ORDER BY title ASC').all();
      res.json({ books });
    }
  );

  router.post(
    '/library/books',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin']),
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
    requireRoles(['super_admin', 'campus_admin', 'student']),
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
    requireRoles(['super_admin', 'campus_admin', 'student']),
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

      const canAssignOther = ['super_admin', 'campus_admin'].includes(req.user!.role);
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
    requireRoles(['super_admin', 'campus_admin', 'student']),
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
      if (is_veg === false || Number(is_veg) === 0) {
        res.status(400).json({ error: 'Campus canteen serves 100% Vegetarian meals only' });
        return;
      }
      try {
        const result = db
          .prepare(
            `INSERT INTO canteen_menu (name, category, price, prep_minutes, is_veg, available, description)
             VALUES (?, ?, ?, ?, 1, 1, ?)`
          )
          .run(
            String(name).trim(),
            String(category).trim(),
            Math.max(5, Number(price)),
            Math.max(1, Number(prep_minutes || 8)),
            String(description || 'Freshly prepared pure-veg dish at the central campus canteen').trim()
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

  router.get('/canteen/wallet', requireAuth, (req: AuthedRequest, res) => {
    const row = db
      .prepare('SELECT COALESCE(wallet_balance, 0) as wallet_balance FROM users WHERE id = ?')
      .get(req.user!.id) as { wallet_balance: number } | undefined;
    const balance = Number(row?.wallet_balance ?? 0);
    const transactions = db
      .prepare('SELECT * FROM wallet_transactions WHERE user_id = ? ORDER BY id DESC LIMIT 15')
      .all(req.user!.id);
    res.json({
      wallet_balance: balance,
      credit_limit: 100,
      available_credit: Math.max(0, 100 + balance),
      due_amount: Math.max(0, -balance),
      transactions,
    });
  });

  router.post('/canteen/wallet/refund', requireAuth, (req: AuthedRequest, res) => {
    const { amount } = (req.body || {}) as { amount?: number };
    const row = db
      .prepare('SELECT id, name, COALESCE(wallet_balance, 0) as wallet_balance FROM users WHERE id = ?')
      .get(req.user!.id) as { id: number; name: string; wallet_balance: number } | undefined;
    if (!row) {
      res.status(404).json({ error: 'User account not found' });
      return;
    }

    const currentBalance = Number(row.wallet_balance ?? 0);
    const dueAmount = Math.max(0, -currentBalance);
    if (dueAmount <= 0) {
      res.status(400).json({ error: 'Your Campus Smart Wallet card is already at ₹0 with no dues to refund.' });
      return;
    }

    const requestedAmount = amount === undefined ? dueAmount : Math.floor(Number(amount));
    if (!Number.isFinite(requestedAmount) || requestedAmount <= 0 || requestedAmount > dueAmount) {
      res.status(400).json({ error: `Enter a valid refund amount between ₹1 and ₹${dueAmount}.` });
      return;
    }

    const nextBalance = currentBalance + requestedAmount;
    const now = new Date().toISOString();
    const ref = `WREF-${Math.floor(100000 + Math.random() * 899999)}`;

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE users SET wallet_balance = ? WHERE id = ?').run(nextBalance, row.id);
      db.prepare(
        `INSERT INTO wallet_transactions (user_id, tx_type, amount, balance_after, reference, description, created_at)
         VALUES (?, 'refund', ?, ?, ?, ?, ?)`
      ).run(
        row.id,
        requestedAmount,
        nextBalance,
        ref,
        `Wallet card refund settled (Balance restored to ₹${nextBalance})`,
        now
      );
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    logAudit(req.user!, 'WALLET_REFUND', 'Canteen', ref, `Refunded INR ${requestedAmount}, new balance INR ${nextBalance}`);
    res.json({
      ok: true,
      refunded_amount: requestedAmount,
      wallet_balance: nextBalance,
      available_credit: Math.max(0, 100 + nextBalance),
      due_amount: Math.max(0, -nextBalance),
    });
  });

  router.post('/canteen/orders', requireAuth, (req: AuthedRequest, res) => {
    const { items, payment_method } = req.body as {
      items?: Array<{ menu_item_id: number; quantity: number }>;
      payment_method?: string;
    };
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Select at least one canteen item to place an order' });
      return;
    }

    const userRow = db
      .prepare('SELECT id, name, roll_or_emp_id, department, COALESCE(wallet_balance, 0) as wallet_balance FROM users WHERE id = ?')
      .get(req.user!.id) as { id: number; name: string; roll_or_emp_id: string; department: string; wallet_balance: number };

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
    if (method !== 'UPI' && method !== 'Campus Wallet') {
      res.status(400).json({ error: 'Invalid payment method. Only UPI and Campus Wallet are supported.' });
      return;
    }

    const currentBalance = Number(userRow.wallet_balance ?? 0);
    const availableCredit = Math.max(0, 100 + currentBalance);
    if (method === 'Campus Wallet' && currentBalance - totalAmount < -100) {
      const pendingDue = Math.max(0, -currentBalance);
      res.status(400).json({
        error: `Campus Wallet ₹100 limit exceeded. Remaining wallet limit: ₹${availableCredit}. Please refund your ₹${pendingDue} wallet due back to ₹0 or pay via UPI.`,
      });
      return;
    }

    const now = new Date().toISOString();
    let orderId: number | bigint = 0;
    let nextBalance = currentBalance;

    db.exec('BEGIN IMMEDIATE');
    try {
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
      orderId = result.lastInsertRowid;

      if (method === 'Campus Wallet') {
        nextBalance = currentBalance - totalAmount;
        db.prepare('UPDATE users SET wallet_balance = ? WHERE id = ?').run(nextBalance, userRow.id);
        db.prepare(
          `INSERT INTO wallet_transactions (user_id, tx_type, amount, balance_after, reference, description, created_at)
           VALUES (?, 'debit', ?, ?, ?, ?, ?)`
        ).run(
          userRow.id,
          totalAmount,
          nextBalance,
          token,
          `Canteen order ${token} (${verifiedItems.length} item line${verifiedItems.length === 1 ? '' : 's'})`,
          now
        );
      }

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    logAudit(req.user!, 'PLACE_CANTEEN_ORDER', 'Canteen', token, `${verifiedItems.length} line(s), total INR ${totalAmount}, method=${method}`);
    res.status(201).json({
      id: orderId,
      pickup_token: token,
      total_amount: totalAmount,
      status: 'Placed',
      wallet_balance: nextBalance,
    });
  });

  router.patch('/canteen/orders/:id/status', requireAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM canteen_orders WHERE id = ?').get(id) as
      | { id: number; user_id: number; pickup_token: string; total_amount: number; payment_method: string; status: string }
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

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE canteen_orders SET status = ? WHERE id = ?').run(status, id);
      if (status === 'Cancelled' && existing.status !== 'Cancelled' && existing.payment_method === 'Campus Wallet') {
        const ownerRow = db
          .prepare('SELECT COALESCE(wallet_balance, 0) as wallet_balance FROM users WHERE id = ?')
          .get(existing.user_id) as { wallet_balance: number } | undefined;
        const ownerBalance = Number(ownerRow?.wallet_balance ?? 0);
        const restoredBalance = Math.min(0, ownerBalance + Number(existing.total_amount || 0));
        const refundAmt = Math.max(0, restoredBalance - ownerBalance);
        if (refundAmt > 0) {
          db.prepare('UPDATE users SET wallet_balance = ? WHERE id = ?').run(restoredBalance, existing.user_id);
          db.prepare(
            `INSERT INTO wallet_transactions (user_id, tx_type, amount, balance_after, reference, description, created_at)
             VALUES (?, 'order_cancel_refund', ?, ?, ?, ?, ?)`
          ).run(
            existing.user_id,
            refundAmt,
            restoredBalance,
            existing.pickup_token,
            `Automatic wallet credit restore for cancelled order ${existing.pickup_token}`,
            new Date().toISOString()
          );
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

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
      const creditVal = Math.max(1, Math.min(6, Math.round(Number(credits ?? 4))));
      const normalizedSem = String(semester).trim();
      const normalizedCode = String(subject_code).trim().toUpperCase();
      const normalizedSubject = String(subject_name).trim();
      const now = new Date().toISOString();

      if (req.user!.role === 'faculty') {
        if (external_marks !== undefined && external_marks !== null && external_marks !== '' && Number(external_marks) > 0) {
          res.status(403).json({
            error: 'Staff can publish internal marks only; external and final marks can only be published by HOD or Administration.',
          });
          return;
        }

        const existingEntry = db
          .prepare(
            'SELECT id, marks_stage FROM exam_results WHERE user_id = ? AND semester = ? AND UPPER(subject_code) = ?'
          )
          .get(student.id, normalizedSem, normalizedCode) as { id: number; marks_stage?: string } | undefined;

        if (existingEntry && (existingEntry.marks_stage || 'final') === 'final') {
          res.status(403).json({
            error: 'Final result for this subject is already published; staff can only publish or update internal marks.',
          });
          return;
        }

        let entryId: number;
        if (existingEntry) {
          db.prepare(
            `UPDATE exam_results
             SET subject_name = ?, credits = ?, internal_marks = ?, external_marks = 0, total_marks = ?, grade = 'INT', grade_points = 0, status = 'Internal Only', marks_stage = 'internal_only', published_by = ?, published_at = ?
             WHERE id = ?`
          ).run(normalizedSubject, creditVal, intMarks, intMarks, req.user!.name, now, existingEntry.id);
          entryId = existingEntry.id;
        } else {
          const inserted = db
            .prepare(
              `INSERT INTO exam_results (user_id, student_name, roll_or_emp_id, department, semester, subject_code, subject_name, credits, internal_marks, external_marks, total_marks, grade, grade_points, status, marks_stage, published_by, published_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'INT', 0, 'Internal Only', 'internal_only', ?, ?)`
            )
            .run(
              student.id,
              student.name,
              student.roll_or_emp_id,
              student.department,
              normalizedSem,
              normalizedCode,
              normalizedSubject,
              creditVal,
              intMarks,
              intMarks,
              req.user!.name,
              now
            );
          entryId = Number(inserted.lastInsertRowid);
        }

        pushNotification(
          'student',
          student.id,
          `Internal Marks Published: ${normalizedCode}`,
          `${normalizedSubject} (${normalizedSem}): Internal ${intMarks}/40 published by ${req.user!.name}.`,
          'Exam Results'
        );
        logAudit(
          req.user!,
          'PUBLISH_INTERNAL_MARKS',
          'Exam Results',
          String(entryId),
          `${student.roll_or_emp_id} ${normalizedCode} Internal=${intMarks}/40`
        );
        res.status(201).json({
          id: entryId,
          internal_marks: intMarks,
          total_marks: intMarks,
          grade: 'INT',
          status: 'Internal Only',
          marks_stage: 'internal_only',
        });
        return;
      }

      const extMarks = Math.max(0, Math.min(60, Math.round(Number(external_marks ?? 0))));
      const total = intMarks + extMarks;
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

      const pendingInternalRow = db
        .prepare(
          "SELECT id FROM exam_results WHERE user_id = ? AND semester = ? AND UPPER(subject_code) = ? AND COALESCE(marks_stage, 'final') = 'internal_only'"
        )
        .get(student.id, normalizedSem, normalizedCode) as { id: number } | undefined;

      let resultId: number;
      if (pendingInternalRow) {
        db.prepare(
          `UPDATE exam_results
           SET subject_name = ?, credits = ?, internal_marks = ?, external_marks = ?, total_marks = ?, grade = ?, grade_points = ?, status = ?, marks_stage = 'final', published_by = ?, published_at = ?
           WHERE id = ?`
        ).run(
          normalizedSubject,
          creditVal,
          intMarks,
          extMarks,
          total,
          grade,
          gradePoints,
          status,
          req.user!.name,
          now,
          pendingInternalRow.id
        );
        resultId = pendingInternalRow.id;
      } else {
        const result = db
          .prepare(
            `INSERT INTO exam_results (user_id, student_name, roll_or_emp_id, department, semester, subject_code, subject_name, credits, internal_marks, external_marks, total_marks, grade, grade_points, status, marks_stage, published_by, published_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'final', ?, ?)`
          )
          .run(
            student.id,
            student.name,
            student.roll_or_emp_id,
            student.department,
            normalizedSem,
            normalizedCode,
            normalizedSubject,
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
        resultId = Number(result.lastInsertRowid);
      }

      const allStudentRows = db
        .prepare("SELECT credits, grade_points FROM exam_results WHERE user_id = ? AND COALESCE(marks_stage, 'final') != 'internal_only'")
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
        `Exam Result Published: ${normalizedCode}`,
        `${normalizedSubject} (${normalizedSem}): ${total}/100 · Grade ${grade} (${status}).`,
        'Exam Results'
      );
      logAudit(req.user!, 'PUBLISH_EXAM_RESULT', 'Exam Results', String(resultId), `${student.roll_or_emp_id} ${normalizedCode} = ${total} (${grade})`);
      res.status(201).json({ id: resultId, total_marks: total, grade, status, marks_stage: 'final' });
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
          .prepare(
            `SELECT * FROM syllabus_units WHERE department = ?
             ORDER BY CASE semester_term WHEN 'Current' THEN 0 WHEN 'Previous' THEN 1 ELSE 2 END, subject_code ASC, unit_number ASC`
          )
          .all(req.user!.department);
      } else {
        units = db
          .prepare(
            `SELECT * FROM syllabus_units
             ORDER BY CASE semester_term WHEN 'Current' THEN 0 WHEN 'Previous' THEN 1 ELSE 2 END, department ASC, subject_code ASC, unit_number ASC`
          )
          .all();
      }
      res.json({ syllabusUnits: units });
    }
  );

  router.post(
    '/syllabus',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod']),
    (req: AuthedRequest, res) => {
      const { department, semester, semester_term, subject_code, subject_name, faculty_name, unit_number, unit_title, topics, lecture_hours } =
        req.body as Record<string, unknown>;
      if (!subject_code || !subject_name || !unit_title || !topics) {
        res.status(400).json({ error: 'Subject code, subject name, unit title, and topics are required' });
        return;
      }
      const normalizedTerm: 'Previous' | 'Current' | 'Upcoming' =
        semester_term === 'Previous' ? 'Previous' : semester_term === 'Upcoming' ? 'Upcoming' : 'Current';
      const defaultSem =
        normalizedTerm === 'Previous' ? 'Semester 4' : normalizedTerm === 'Upcoming' ? 'Semester 6' : 'Semester 5';
      const result = db
        .prepare(
          `INSERT INTO syllabus_units (department, semester, semester_term, subject_code, subject_name, faculty_name, unit_number, unit_title, topics, lecture_hours, status, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Upcoming', ?)`
        )
        .run(
          String(department || req.user!.department),
          String(semester || defaultSem).trim(),
          normalizedTerm,
          String(subject_code).trim().toUpperCase(),
          String(subject_name).trim(),
          String(faculty_name || req.user!.name),
          Math.max(1, Number(unit_number || 1)),
          String(unit_title).trim(),
          String(topics).trim(),
          Math.max(1, Number(lecture_hours || 8)),
          new Date().toISOString()
        );
      logAudit(req.user!, 'ADD_SYLLABUS_UNIT', 'Syllabus', String(result.lastInsertRowid), `${normalizedTerm} · ${String(subject_code)} Unit ${String(unit_number)}`);
      res.status(201).json({ id: result.lastInsertRowid, semester_term: normalizedTerm });
    }
  );

  router.patch(
    '/syllabus/:id',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod']),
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

  // ==================== FACULTY STUDY NOTES (VIEWABLE BY STUDENTS & HOD) ====================
  const SAFE_NOTE_DATA_URL_PREFIXES = [
    'data:application/pdf;base64,',
    'data:text/plain;base64,',
    'data:text/markdown;base64,',
    'data:image/png;base64,',
    'data:image/jpeg;base64,',
    'data:image/webp;base64,',
    'data:application/msword;base64,',
    'data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,',
  ];

  router.get(
    '/syllabus/notes',
    requireAuth,
    requireRoles(['super_admin', 'campus_admin', 'hod', 'faculty', 'student']),
    (req: AuthedRequest, res) => {
      const role = req.user!.role;
      const notes =
        role === 'student' || role === 'hod' || role === 'faculty'
          ? db.prepare('SELECT * FROM syllabus_notes WHERE department = ? ORDER BY id DESC').all(req.user!.department)
          : db.prepare('SELECT * FROM syllabus_notes ORDER BY id DESC').all();
      res.json({ syllabusNotes: notes });
    }
  );

  router.post(
    '/syllabus/notes',
    requireAuth,
    requireRoles(['faculty']),
    (req: AuthedRequest, res) => {
      const { semester, semester_term, subject_code, subject_name, unit_number, title, content, file_name, file_data_url } =
        req.body as {
          semester?: string;
          semester_term?: string;
          subject_code?: string;
          subject_name?: string;
          unit_number?: number | null;
          title?: string;
          content?: string;
          file_name?: string | null;
          file_data_url?: string | null;
        };

      if (!subject_code || !subject_name || !title || !content) {
        res.status(400).json({ error: 'Subject, note title, and study notes content are required' });
        return;
      }

      const normalizedTerm: 'Previous' | 'Current' | 'Upcoming' =
        semester_term === 'Previous' ? 'Previous' : semester_term === 'Upcoming' ? 'Upcoming' : 'Current';
      const defaultSem =
        normalizedTerm === 'Previous' ? 'Semester 4' : normalizedTerm === 'Upcoming' ? 'Semester 6' : 'Semester 5';

      let cleanFileName: string | null = null;
      let cleanFileUrl: string | null = null;
      if (file_data_url) {
        const rawUrl = String(file_data_url).trim();
        const allowed = SAFE_NOTE_DATA_URL_PREFIXES.some((prefix) => rawUrl.startsWith(prefix));
        if (!allowed) {
          res.status(400).json({ error: 'Unsupported attachment type. Upload PDF, TXT, MD, Word, PNG, JPG, or WEBP.' });
          return;
        }
        if (rawUrl.length > 4_500_000) {
          res.status(400).json({ error: 'Attachment is too large (max 3 MB).' });
          return;
        }
        cleanFileUrl = rawUrl;
        cleanFileName = String(file_name || 'study-notes-attachment').trim().slice(0, 140);
      }

      const parsedUnit =
        unit_number !== undefined && unit_number !== null && Number(unit_number) > 0
          ? Math.floor(Number(unit_number))
          : null;
      const now = new Date().toISOString();
      const dept = req.user!.department;
      const subjCode = String(subject_code).trim().toUpperCase();
      const subjName = String(subject_name).trim();
      const noteTitle = String(title).trim();
      const noteContent = String(content).trim();

      const result = db
        .prepare(
          `INSERT INTO syllabus_notes (department, semester, semester_term, subject_code, subject_name, unit_number, title, content, file_name, file_data_url, faculty_id, faculty_name, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          dept,
          String(semester || defaultSem).trim(),
          normalizedTerm,
          subjCode,
          subjName,
          parsedUnit,
          noteTitle,
          noteContent,
          cleanFileName,
          cleanFileUrl,
          req.user!.id,
          req.user!.name,
          now
        );

      pushNotification(
        'student',
        null,
        `New Study Notes: ${subjCode}`,
        `${req.user!.name} uploaded "${noteTitle}" for ${subjCode} (${dept}).`,
        'Syllabus'
      );
      pushNotification(
        'hod',
        null,
        `Faculty Notes Published: ${subjCode}`,
        `${req.user!.name} shared "${noteTitle}" for ${dept} students.`,
        'Syllabus'
      );

      logAudit(req.user!, 'PUBLISH_SYLLABUS_NOTE', 'Syllabus', String(result.lastInsertRowid), `${subjCode} · ${noteTitle}`);
      res.status(201).json({ id: result.lastInsertRowid });
    }
  );

  router.delete(
    '/syllabus/notes/:id',
    requireAuth,
    requireRoles(['faculty', 'super_admin', 'campus_admin']),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const existing = db.prepare('SELECT id, faculty_id, subject_code, title FROM syllabus_notes WHERE id = ?').get(id) as
        | { id: number; faculty_id: number; subject_code: string; title: string }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Study note not found' });
        return;
      }
      if (req.user!.role === 'faculty' && existing.faculty_id !== req.user!.id) {
        res.status(403).json({ error: 'You can only delete study notes you published' });
        return;
      }
      db.prepare('DELETE FROM syllabus_notes WHERE id = ?').run(id);
      logAudit(req.user!, 'DELETE_SYLLABUS_NOTE', 'Syllabus', String(id), `${existing.subject_code} · ${existing.title}`);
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
      'src/types/visioncampus.ts',
      'src/database/db.ts',
      'src/backend/apiRouter.ts',
      'src/frontend/App.tsx',
      'src/frontend/components/OverviewWorkspace.tsx',
      'src/frontend/components/CommandPalette.tsx',
      'src/frontend/components/AdminModules.tsx',
      'src/frontend/components/modules/ClassroomBookingModule.tsx',
      'src/frontend/components/modules/EventManagementModule.tsx',
      'src/frontend/components/modules/GatePassModule.tsx',
      'src/frontend/components/modules/LatecomerModule.tsx',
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
