import crypto from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { trainAllModels } from '../ml-training/trainer.ts';
import type { UserRole } from '../types/visioncampus.ts';

const DB_PATH = process.env.VERCEL
  ? path.join('/tmp', 'visioncampus.db')
  : path.resolve(process.cwd(), 'visioncampus.db');
export const db = new DatabaseSync(DB_PATH);

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 2048, r: 8, p: 1 }).toString('hex');
  return `s2:${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length === 3 && parts[0] === 's2') {
    const [, salt, keyHex] = parts;
    const derived = crypto.scryptSync(password, salt, 64, { N: 2048, r: 8, p: 1 });
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  }
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function initializeDatabase() {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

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
      wallet_balance INTEGER NOT NULL DEFAULT 0,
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
      shift TEXT NOT NULL DEFAULT 'Shift 1',
      arrival_time TEXT NOT NULL,
      minutes_late INTEGER NOT NULL,
      id_card_collected INTEGER NOT NULL DEFAULT 1,
      id_card_returned INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL,
      date TEXT NOT NULL,
      logged_by TEXT NOT NULL,
      repeat_count INTEGER NOT NULL DEFAULT 1,
      monthly_late_count INTEGER NOT NULL DEFAULT 1,
      leave_penalty_applied INTEGER NOT NULL DEFAULT 0,
      entry_mode TEXT NOT NULL DEFAULT 'manual',
      scanned_id_code TEXT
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
      pass_date TEXT,
      destination TEXT,
      tracking_mode TEXT NOT NULL DEFAULT 'id_card',
      timer_minutes INTEGER NOT NULL DEFAULT 0,
      timer_started_at TEXT,
      timer_expires_at TEXT,
      home_exit_at TEXT,
      home_return_at TEXT,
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
      verified_by TEXT,
      faculty_verified_by TEXT,
      hod_verified_by TEXT,
      student_verified INTEGER NOT NULL DEFAULT 0,
      student_verification_note TEXT,
      pre_day_verified INTEGER NOT NULL DEFAULT 0,
      auto_tracked INTEGER NOT NULL DEFAULT 0,
      exit_notified INTEGER NOT NULL DEFAULT 0,
      overdue_notified INTEGER NOT NULL DEFAULT 0,
      event_id INTEGER,
      is_external_visitor INTEGER NOT NULL DEFAULT 0,
      external_college TEXT,
      visitor_roll_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      department TEXT NOT NULL,
      description TEXT NOT NULL,
      event_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      venue_room TEXT NOT NULL,
      coordinator_id INTEGER NOT NULL,
      coordinator_name TEXT NOT NULL,
      max_participants INTEGER NOT NULL,
      registration_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending HOD',
      attendance_qr_secret TEXT NOT NULL,
      banner_url TEXT NOT NULL,
      requested_by_role TEXT,
      hod_approved_by TEXT,
      coordinator_allotted_by TEXT,
      admin_approved_by TEXT,
      room_allotment_notes TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      participant_name TEXT NOT NULL,
      team_name TEXT DEFAULT '',
      department TEXT NOT NULL,
      registration_qr TEXT NOT NULL UNIQUE,
      checked_in INTEGER NOT NULL DEFAULT 0,
      checked_in_at TEXT,
      feedback_rating INTEGER,
      feedback_comment TEXT,
      certificate_code TEXT,
      is_external INTEGER NOT NULL DEFAULT 0,
      external_college TEXT,
      external_roll_id TEXT,
      created_at TEXT NOT NULL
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
      priority TEXT NOT NULL,
      ml_predicted_priority TEXT NOT NULL,
      ml_confidence REAL NOT NULL,
      photo_url TEXT,
      completion_photo_url TEXT,
      assigned_to_id INTEGER,
      assigned_to_name TEXT,
      status TEXT NOT NULL DEFAULT 'Open',
      resolution_remarks TEXT,
      reporter_role TEXT,
      routed_stage TEXT NOT NULL DEFAULT 'campus_admin',
      forwarded_by_name TEXT,
      forwarded_by_role TEXT,
      forwarded_at TEXT,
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

    CREATE TABLE IF NOT EXISTS hall_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      student_name TEXT NOT NULL,
      roll_or_emp_id TEXT NOT NULL,
      department TEXT NOT NULL,
      semester TEXT NOT NULL,
      exam_session TEXT NOT NULL,
      exam_center TEXT NOT NULL,
      hall_room TEXT NOT NULL,
      seat_number TEXT NOT NULL,
      attendance_pct REAL NOT NULL,
      eligible INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'Issued',
      qr_token TEXT NOT NULL UNIQUE,
      subjects_json TEXT NOT NULL,
      issued_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS library_books (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      isbn TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      author TEXT NOT NULL,
      category TEXT NOT NULL,
      shelf_location TEXT NOT NULL,
      total_copies INTEGER NOT NULL DEFAULT 1,
      available_copies INTEGER NOT NULL DEFAULT 1,
      published_year INTEGER NOT NULL DEFAULT 2024
    );

    CREATE TABLE IF NOT EXISTS library_issues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL,
      book_title TEXT NOT NULL,
      isbn TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      borrower_name TEXT NOT NULL,
      roll_or_emp_id TEXT NOT NULL,
      department TEXT NOT NULL,
      issued_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      returned_date TEXT,
      status TEXT NOT NULL DEFAULT 'Issued',
      issued_by TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS canteen_menu (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      price INTEGER NOT NULL,
      prep_minutes INTEGER NOT NULL DEFAULT 10,
      is_veg INTEGER NOT NULL DEFAULT 1,
      available INTEGER NOT NULL DEFAULT 1,
      description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS canteen_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      customer_name TEXT NOT NULL,
      roll_or_emp_id TEXT NOT NULL,
      department TEXT NOT NULL,
      pickup_token TEXT NOT NULL UNIQUE,
      items_json TEXT NOT NULL,
      total_amount INTEGER NOT NULL,
      payment_method TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Placed',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wallet_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      tx_type TEXT NOT NULL,
      amount INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      reference TEXT NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exam_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      student_name TEXT NOT NULL,
      roll_or_emp_id TEXT NOT NULL,
      department TEXT NOT NULL,
      semester TEXT NOT NULL,
      subject_code TEXT NOT NULL,
      subject_name TEXT NOT NULL,
      credits INTEGER NOT NULL,
      internal_marks INTEGER NOT NULL,
      external_marks INTEGER NOT NULL,
      total_marks INTEGER NOT NULL,
      grade TEXT NOT NULL,
      grade_points INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pass',
      marks_stage TEXT NOT NULL DEFAULT 'final',
      published_by TEXT NOT NULL,
      published_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fee_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      student_name TEXT NOT NULL,
      roll_or_emp_id TEXT NOT NULL,
      department TEXT NOT NULL,
      semester TEXT NOT NULL,
      fee_category TEXT NOT NULL,
      description TEXT NOT NULL,
      amount INTEGER NOT NULL,
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      payment_method TEXT,
      receipt_no TEXT,
      paid_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS feedback_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      author_name TEXT NOT NULL,
      author_role TEXT NOT NULL,
      department TEXT NOT NULL,
      category TEXT NOT NULL,
      subject_or_area TEXT NOT NULL,
      rating INTEGER NOT NULL,
      comments TEXT NOT NULL,
      is_anonymous INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Open',
      admin_response TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS academic_calendar_days (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_date TEXT NOT NULL,
      title TEXT NOT NULL,
      day_type TEXT NOT NULL,
      department TEXT NOT NULL,
      notes TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS placement_drives (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_name TEXT NOT NULL,
      role_title TEXT NOT NULL,
      ctc_lpa TEXT NOT NULL,
      min_cgpa REAL NOT NULL DEFAULT 7.0,
      max_backlogs INTEGER NOT NULL DEFAULT 0,
      drive_date TEXT NOT NULL,
      location_mode TEXT NOT NULL,
      eligible_depts TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Open',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS placement_applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      drive_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      student_name TEXT NOT NULL,
      roll_or_emp_id TEXT NOT NULL,
      department TEXT NOT NULL,
      cgpa REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'Applied',
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS training_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      track TEXT NOT NULL,
      description TEXT NOT NULL,
      due_date TEXT NOT NULL,
      points INTEGER NOT NULL DEFAULT 20,
      target_department TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS training_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      student_name TEXT NOT NULL,
      submission_note TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Completed',
      submitted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS aptitude_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      topic TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      question_text TEXT NOT NULL,
      options_json TEXT NOT NULL,
      correct_index INTEGER NOT NULL,
      explanation TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mock_test_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      student_name TEXT NOT NULL,
      roll_or_emp_id TEXT NOT NULL,
      topic_filter TEXT NOT NULL,
      total_questions INTEGER NOT NULL,
      correct_answers INTEGER NOT NULL,
      score_pct REAL NOT NULL,
      time_taken_sec INTEGER NOT NULL,
      attempted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS syllabus_units (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department TEXT NOT NULL,
      semester TEXT NOT NULL,
      semester_term TEXT NOT NULL DEFAULT 'Current',
      subject_code TEXT NOT NULL,
      subject_name TEXT NOT NULL,
      faculty_name TEXT NOT NULL,
      unit_number INTEGER NOT NULL,
      unit_title TEXT NOT NULL,
      topics TEXT NOT NULL,
      lecture_hours INTEGER NOT NULL DEFAULT 8,
      status TEXT NOT NULL DEFAULT 'Upcoming',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS syllabus_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department TEXT NOT NULL,
      semester TEXT NOT NULL,
      semester_term TEXT NOT NULL DEFAULT 'Current',
      subject_code TEXT NOT NULL,
      subject_name TEXT NOT NULL,
      unit_number INTEGER,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      file_name TEXT,
      file_data_url TEXT,
      faculty_id INTEGER NOT NULL,
      faculty_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS gate_pass_tracking_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      gate_pass_id INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      lat REAL,
      lng REAL,
      distance_meters INTEGER,
      within_campus INTEGER NOT NULL DEFAULT 1,
      note TEXT NOT NULL,
      recorded_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  ensureGatePassColumns();
  ensureLatecomerColumns();
  ensureEventColumns();
  ensureSyllabusColumns();
  ensureComplaintColumns();
  ensureExamResultColumns();
  ensureUserWalletColumns();

  const userCountRow = db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number };
  if (userCountRow.c === 0) {
    seedInitialData();
  } else {
    syncPrimaryRoleCredentials();
  }
  seedCampusExtensionModules();
  db.prepare("UPDATE canteen_orders SET payment_method = 'UPI' WHERE payment_method = 'Cash at Counter'").run();
  retrainMLFromDatabase();
}

function ensureLatecomerColumns() {
  const cols = (db.prepare('PRAGMA table_info(latecomers)').all() as Array<{ name: string }>).map((c) => c.name);
  const hadEntryMode = cols.includes('entry_mode');
  const migrations: Array<[string, string]> = [
    ['shift', "TEXT NOT NULL DEFAULT 'Shift 1'"],
    ['monthly_late_count', 'INTEGER NOT NULL DEFAULT 1'],
    ['leave_penalty_applied', 'INTEGER NOT NULL DEFAULT 0'],
    ['entry_mode', "TEXT NOT NULL DEFAULT 'manual'"],
    ['scanned_id_code', 'TEXT'],
  ];
  for (const [colName, colDef] of migrations) {
    if (!cols.includes(colName)) {
      db.exec(`ALTER TABLE latecomers ADD COLUMN ${colName} ${colDef}`);
    }
  }
  if (!hadEntryMode) {
    db.exec(`
      UPDATE latecomers
      SET entry_mode = 'scanned',
          scanned_id_code = (SELECT roll_or_emp_id FROM users u WHERE u.id = latecomers.user_id)
      WHERE role_type = 'student'
        AND user_id IS NOT NULL
        AND shift = 'Shift 1'
        AND id IN (
          SELECT l2.id FROM latecomers l2
          WHERE l2.role_type = 'student' AND (l2.id_card_collected = 1)
          ORDER BY l2.id ASC LIMIT 6
        )
    `);
  }
}

function ensureSyllabusColumns() {
  const cols = (db.prepare('PRAGMA table_info(syllabus_units)').all() as Array<{ name: string }>).map((c) => c.name);
  if (!cols.includes('semester_term')) {
    db.exec("ALTER TABLE syllabus_units ADD COLUMN semester_term TEXT NOT NULL DEFAULT 'Current'");
  }
}

function ensureGatePassColumns() {
  const cols = (db.prepare('PRAGMA table_info(gate_passes)').all() as Array<{ name: string }>).map((c) => c.name);
  const migrations: Array<[string, string]> = [
    ['pass_date', 'TEXT'],
    ['destination', 'TEXT'],
    ['tracking_mode', "TEXT NOT NULL DEFAULT 'id_card'"],
    ['timer_minutes', 'INTEGER NOT NULL DEFAULT 0'],
    ['timer_started_at', 'TEXT'],
    ['timer_expires_at', 'TEXT'],
    ['home_exit_at', 'TEXT'],
    ['home_return_at', 'TEXT'],
    ['faculty_verified_by', 'TEXT'],
    ['hod_verified_by', 'TEXT'],
    ['student_verified', 'INTEGER NOT NULL DEFAULT 0'],
    ['student_verification_note', 'TEXT'],
    ['pre_day_verified', 'INTEGER NOT NULL DEFAULT 0'],
    ['auto_tracked', 'INTEGER NOT NULL DEFAULT 0'],
    ['exit_notified', 'INTEGER NOT NULL DEFAULT 0'],
    ['overdue_notified', 'INTEGER NOT NULL DEFAULT 0'],
    ['event_id', 'INTEGER'],
    ['is_external_visitor', 'INTEGER NOT NULL DEFAULT 0'],
    ['external_college', 'TEXT'],
    ['visitor_roll_id', 'TEXT'],
  ];
  for (const [colName, colDef] of migrations) {
    if (!cols.includes(colName)) {
      db.exec(`ALTER TABLE gate_passes ADD COLUMN ${colName} ${colDef}`);
    }
  }
  db.prepare("UPDATE gate_passes SET pass_type = 'Official' WHERE pass_type IN ('Day Out', 'Home Visit', '1-Hr Personal')").run();
  db.prepare(
    `UPDATE notifications
     SET title = REPLACE(REPLACE(REPLACE(title, 'Day Out', 'Official'), 'Home Visit', 'Official'), '1-Hr Personal', 'Official'),
         message = REPLACE(REPLACE(REPLACE(message, 'Day Out', 'Official'), 'Home Visit', 'Official'), '1-Hr Personal', 'Official')
     WHERE title LIKE '%Day Out%' OR title LIKE '%Home Visit%' OR title LIKE '%1-Hr Personal%' OR message LIKE '%Day Out%' OR message LIKE '%Home Visit%' OR message LIKE '%1-Hr Personal%'`
  ).run();
}

function ensureEventColumns() {
  const cols = (db.prepare('PRAGMA table_info(events)').all() as Array<{ name: string }>).map((c) => c.name);
  const migrations: Array<[string, string]> = [
    ['requested_by_role', 'TEXT'],
    ['hod_approved_by', 'TEXT'],
    ['coordinator_allotted_by', 'TEXT'],
    ['admin_approved_by', 'TEXT'],
    ['room_allotment_notes', 'TEXT'],
  ];
  for (const [colName, colDef] of migrations) {
    if (!cols.includes(colName)) {
      db.exec(`ALTER TABLE events ADD COLUMN ${colName} ${colDef}`);
    }
  }

  const regCols = (db.prepare('PRAGMA table_info(event_registrations)').all() as Array<{ name: string }>).map((c) => c.name);
  const regMigrations: Array<[string, string]> = [
    ['is_external', 'INTEGER NOT NULL DEFAULT 0'],
    ['external_college', 'TEXT'],
    ['external_roll_id', 'TEXT'],
  ];
  for (const [colName, colDef] of regMigrations) {
    if (!regCols.includes(colName)) {
      db.exec(`ALTER TABLE event_registrations ADD COLUMN ${colName} ${colDef}`);
    }
  }
}

function ensureComplaintColumns() {
  const cols = (db.prepare('PRAGMA table_info(complaints)').all() as Array<{ name: string }>).map((c) => c.name);
  const hadRoutedStage = cols.includes('routed_stage');
  const migrations: Array<[string, string]> = [
    ['reporter_role', 'TEXT'],
    ['routed_stage', "TEXT NOT NULL DEFAULT 'campus_admin'"],
    ['forwarded_by_name', 'TEXT'],
    ['forwarded_by_role', 'TEXT'],
    ['forwarded_at', 'TEXT'],
  ];
  for (const [colName, colDef] of migrations) {
    if (!cols.includes(colName)) {
      db.exec(`ALTER TABLE complaints ADD COLUMN ${colName} ${colDef}`);
    }
  }
  if (!hadRoutedStage) {
    db.exec(`
      UPDATE complaints
      SET routed_stage = 'maintenance',
          forwarded_by_name = COALESCE(forwarded_by_name, 'Meenakshi Sundaram'),
          forwarded_by_role = COALESCE(forwarded_by_role, 'campus_admin')
      WHERE assigned_to_id IS NOT NULL
         OR status IN ('Assigned', 'In Progress', 'Resolved', 'Closed')
    `);
  }
}

function ensureExamResultColumns() {
  const cols = (db.prepare('PRAGMA table_info(exam_results)').all() as Array<{ name: string }>).map((c) => c.name);
  if (!cols.includes('marks_stage')) {
    db.exec("ALTER TABLE exam_results ADD COLUMN marks_stage TEXT NOT NULL DEFAULT 'final'");
  }
}

function ensureUserWalletColumns() {
  const cols = (db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name);
  if (!cols.includes('wallet_balance')) {
    db.exec('ALTER TABLE users ADD COLUMN wallet_balance INTEGER NOT NULL DEFAULT 0');
  }
}

function syncPrimaryRoleCredentials() {
  const updates: Array<{ oldEmail: string; newEmail: string; password: string }> = [
    { oldEmail: 'campusadmin@visioncampus.edu', newEmail: 'campusadmin001@gmail.com', password: 'Campusadmin001@2026' },
    { oldEmail: 'hod.cse@visioncampus.edu', newEmail: 'hod001@gmail.com', password: 'Hod001@2026' },
    { oldEmail: 'faculty@visioncampus.edu', newEmail: 'faculty001@gmail.com', password: 'Faculty001@2026' },
    { oldEmail: 'student@visioncampus.edu', newEmail: 'student001@gmail.com', password: 'Student001@2026' },
    { oldEmail: 'security@visioncampus.edu', newEmail: 'security001@gmail.com', password: 'Security001@2026' },
    { oldEmail: 'maintenance@visioncampus.edu', newEmail: 'maintainancestaff001@gmail.com', password: 'Maintainancestaff001@2026' },
    { oldEmail: 'events@visioncampus.edu', newEmail: 'eventcoordinator001@gmail.com', password: 'Eventcoordinator@2026' },
  ];

  const findOld = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)');
  const findNew = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)');
  const updateCreds = db.prepare('UPDATE users SET email = ?, password_hash = ? WHERE id = ?');

  for (const item of updates) {
    const existingOld = findOld.get(item.oldEmail) as { id: number } | undefined;
    if (existingOld) {
      const conflictNew = findNew.get(item.newEmail) as { id: number } | undefined;
      if (!conflictNew) {
        updateCreds.run(item.newEmail, hashPassword(item.password), existingOld.id);
      }
    }
  }
}

export function retrainMLFromDatabase() {
  const lateRows = db
    .prepare(
      `SELECT l.minutes_late, l.repeat_count, l.id_card_collected, COALESCE(u.attendance_pct, 82) as attendance_pct
       FROM latecomers l LEFT JOIN users u ON l.user_id = u.id`
    )
    .all() as Array<{ minutes_late: number; repeat_count: number; id_card_collected: number; attendance_pct: number }>;

  const complaintRows = db
    .prepare('SELECT title, description, category, location_room, priority, created_at, resolved_at FROM complaints')
    .all() as Array<{
    title: string;
    description: string;
    category: string;
    location_room: string;
    priority: 'Low' | 'Medium' | 'High' | 'Critical';
    created_at: string;
    resolved_at: string | null;
  }>;

  const eventRows = db
    .prepare(
      `SELECT e.category, e.max_participants, e.event_date, COUNT(r.id) as registered_count
       FROM events e LEFT JOIN event_registrations r ON e.id = r.event_id
       GROUP BY e.id`
    )
    .all() as Array<{ category: string; max_participants: number; event_date: string; registered_count: number }>;

  return trainAllModels(lateRows, complaintRows, eventRows);
}

function seedInitialData() {
  const now = new Date().toISOString();
  const demoPassHash = hashPassword('Vision@2026');

  const seedUsers: Array<{
    name: string;
    email: string;
    password?: string;
    role: UserRole;
    department: string;
    roll_or_emp_id: string;
    phone: string;
    semester_or_designation: string;
    attendance_pct: number;
    gpa: number;
  }> = [
    {
      name: 'Dr. Vikramaditya Rao',
      email: 'superadmin@visioncampus.edu',
      password: 'Vision@2026',
      role: 'super_admin',
      department: 'Administration',
      roll_or_emp_id: 'EMP-SA-001',
      phone: '+91 98400 11001',
      semester_or_designation: 'Director & System Chancellor',
      attendance_pct: 99,
      gpa: 0,
    },
    {
      name: 'Meenakshi Sundaram',
      email: 'campusadmin001@gmail.com',
      password: 'Campusadmin001@2026',
      role: 'campus_admin',
      department: 'Administration',
      roll_or_emp_id: 'EMP-CA-004',
      phone: '+91 98400 11002',
      semester_or_designation: 'Chief Campus Operations Officer',
      attendance_pct: 98,
      gpa: 0,
    },
    {
      name: 'Dr. Kavitha Subramanian',
      email: 'hod001@gmail.com',
      password: 'Hod001@2026',
      role: 'hod',
      department: 'CSE',
      roll_or_emp_id: 'EMP-CSE-012',
      phone: '+91 98400 11003',
      semester_or_designation: 'Professor & HOD - CSE',
      attendance_pct: 97,
      gpa: 0,
    },
    {
      name: 'Prof. Arjun Deshmukh',
      email: 'faculty001@gmail.com',
      password: 'Faculty001@2026',
      role: 'faculty',
      department: 'CSE',
      roll_or_emp_id: 'EMP-CSE-039',
      phone: '+91 98400 11004',
      semester_or_designation: 'Associate Professor (AI & Systems)',
      attendance_pct: 95,
      gpa: 0,
    },
    {
      name: 'Aarav Sharma',
      email: 'student001@gmail.com',
      password: 'Student001@2026',
      role: 'student',
      department: 'CSE',
      roll_or_emp_id: '24CSE1042',
      phone: '+91 98400 11005',
      semester_or_designation: 'B.Tech Semester 5',
      attendance_pct: 86.5,
      gpa: 8.92,
    },
    {
      name: 'Inspector Rajesh Nair',
      email: 'security001@gmail.com',
      password: 'Security001@2026',
      role: 'security',
      department: 'Campus Security',
      roll_or_emp_id: 'SEC-GATE-02',
      phone: '+91 98400 11006',
      semester_or_designation: 'Main Gate Chief Security Officer',
      attendance_pct: 99,
      gpa: 0,
    },
    {
      name: 'Suresh Babu M.',
      email: 'maintainancestaff001@gmail.com',
      password: 'Maintainancestaff001@2026',
      role: 'maintenance',
      department: 'Facilities & Maintenance',
      roll_or_emp_id: 'MNT-HVAC-07',
      phone: '+91 98400 11007',
      semester_or_designation: 'Senior Electrical & HVAC Technician',
      attendance_pct: 96,
      gpa: 0,
    },
    {
      name: 'Ananya Krishnan',
      email: 'eventcoordinator001@gmail.com',
      password: 'Eventcoordinator@2026',
      role: 'event_coordinator',
      department: 'CSE',
      roll_or_emp_id: 'EVT-SAC-03',
      phone: '+91 98400 11008',
      semester_or_designation: 'Student Activities & Event Lead',
      attendance_pct: 93,
      gpa: 9.1,
    },
    // Additional realistic campus directory members
    {
      name: 'Diya Menon',
      email: 'diya.menon@visioncampus.edu',
      role: 'student',
      department: 'CSE',
      roll_or_emp_id: '24CSE1018',
      phone: '+91 98400 11009',
      semester_or_designation: 'B.Tech Semester 5',
      attendance_pct: 73.2,
      gpa: 7.85,
    },
    {
      name: 'Rohan Kulkarni',
      email: 'rohan.k@visioncampus.edu',
      role: 'student',
      department: 'ECE',
      roll_or_emp_id: '24ECE2015',
      phone: '+91 98400 11010',
      semester_or_designation: 'B.Tech Semester 5',
      attendance_pct: 91.4,
      gpa: 8.65,
    },
    {
      name: 'Sneha Patel',
      email: 'sneha.p@visioncampus.edu',
      role: 'student',
      department: 'CSE',
      roll_or_emp_id: '24CSE1056',
      phone: '+91 98400 11011',
      semester_or_designation: 'B.Tech Semester 3',
      attendance_pct: 69.5,
      gpa: 7.4,
    },
    {
      name: 'Dr. Ramesh Iyengar',
      email: 'hod.ece@visioncampus.edu',
      role: 'hod',
      department: 'ECE',
      roll_or_emp_id: 'EMP-ECE-008',
      phone: '+91 98400 11012',
      semester_or_designation: 'Professor & HOD - ECE',
      attendance_pct: 97,
      gpa: 0,
    },
    {
      name: 'Karthik V.',
      email: 'karthik.mnt@visioncampus.edu',
      role: 'maintenance',
      department: 'Facilities & Maintenance',
      roll_or_emp_id: 'MNT-IT-11',
      phone: '+91 98400 11013',
      semester_or_designation: 'AV & Network Technician',
      attendance_pct: 95,
      gpa: 0,
    },
  ];

  const insertUser = db.prepare(
    `INSERT INTO users (name, email, password_hash, role, department, roll_or_emp_id, phone, semester_or_designation, attendance_pct, gpa, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`
  );
  for (const u of seedUsers) {
    insertUser.run(
      u.name,
      u.email,
      u.password ? hashPassword(u.password) : demoPassHash,
      u.role,
      u.department,
      u.roll_or_emp_id,
      u.phone,
      u.semester_or_designation,
      u.attendance_pct,
      u.gpa,
      now
    );
  }

  // Departments
  const insertDept = db.prepare(
    `INSERT INTO departments (code, name, hod_user_id, building, student_count, faculty_count) VALUES (?, ?, ?, ?, ?, ?)`
  );
  insertDept.run('CSE', 'Computer Science & Engineering', 3, 'Turing Block A', 480, 28);
  insertDept.run('ECE', 'Electronics & Communication Engg.', 12, 'Maxwell Block B', 360, 22);
  insertDept.run('MECH', 'Mechanical Engineering', null, 'Carnot Workshop Block', 290, 18);
  insertDept.run('MBA', 'School of Management', null, 'Executive Block D', 180, 14);

  // Classrooms & Halls
  const insertRoom = db.prepare(
    `INSERT INTO classrooms (room_code, building, floor, room_type, capacity, facilities, department, status, current_schedule)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const rooms = [
    ['CSE-201', 'Turing Block A', '2nd Floor', 'Classroom', 68, '4K Laser Projector, Smart Podium, Dual AC, WiFi-6', 'CSE', 'Occupied', '09:00–11:00 · CS301 Distributed Systems (Prof. Arjun)'],
    ['CSE-LAB-304', 'Turing Block A', '3rd Floor', 'Laboratory', 60, '60x RTX Workstations, Dual Gigabit Fiber, UPS, AC', 'CSE', 'Available', 'Next: 14:00 · Deep Learning Lab'],
    ['CSE-104', 'Turing Block A', '1st Floor', 'Classroom', 72, 'Ceiling Projector, PA Audio, Whiteboard', 'CSE', 'Maintenance', 'Projector HDMI & Lamp Inspection'],
    ['SEM-HALL-A', 'Turing Block A', 'Ground Floor', 'Seminar Hall', 180, 'Dual Projection, Acoustic Paneling, Live Stream Rig', 'CSE', 'Available', 'Open for afternoon slot'],
    ['MAIN-AUDI', 'Central Academic Complex', 'Ground Floor', 'Auditorium', 500, 'Dolby Array Audio, Stage Lighting, 4K LED Wall', 'Administration', 'Occupied', '10:00–16:00 · AI Research Symposium Rehearsal'],
    ['ECE-LAB-102', 'Maxwell Block B', '1st Floor', 'Laboratory', 45, 'DSO Oscilloscopes, FPGA Kits, ESD Benches', 'ECE', 'Available', 'Open until 13:30'],
    ['ECE-209', 'Maxwell Block B', '2nd Floor', 'Classroom', 64, 'Projector, Smart Board, AC', 'ECE', 'Occupied', '09:30–11:30 · Signal Processing'],
    ['MECH-CAD-01', 'Carnot Workshop Block', '1st Floor', 'Laboratory', 50, 'SolidWorks CAD Terminals, 3D Printers', 'MECH', 'Available', 'Open all morning'],
    ['MBA-401', 'Executive Block D', '4th Floor', 'Seminar Hall', 90, 'Video Conferencing, Tiered Seating, Dual Screens', 'MBA', 'Available', 'Available for Faculty Booking'],
  ];
  for (const r of rooms) insertRoom.run(...r);

  // Latecomer Records (Shift 1 = 08:20 cutoff, Shift 2 = 13:00 cutoff, 6th repeat in month = 1 day leave)
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const dayOffset = (d: number) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
  const insertLate = db.prepare(
    `INSERT INTO latecomers (user_id, person_name, role_type, department, shift, arrival_time, minutes_late, id_card_collected, id_card_returned, reason, date, logged_by, repeat_count, monthly_late_count, leave_penalty_applied, entry_mode, scanned_id_code)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  // Sneha Patel (CSE) -> 6 late arrivals in current month -> triggers 1 Day Leave on 6th day
  insertLate.run(11, 'Sneha Patel', 'student', 'CSE', 'Shift 1', '08:48', 28, 1, 0, 'ID Card Scanned at Main Gate (6th late in month -> 1 Day Leave)', today, 'Inspector Rajesh Nair', 6, 6, 1, 'scanned', '24CSE1056');
  insertLate.run(11, 'Sneha Patel', 'student', 'CSE', 'Shift 1', '08:42', 22, 1, 1, 'ID Card Scanned at Gate · Two-wheeler puncture', yesterday, 'Inspector Rajesh Nair', 5, 5, 0, 'scanned', '24CSE1056');
  insertLate.run(11, 'Sneha Patel', 'student', 'CSE', 'Shift 2', '13:18', 18, 1, 1, 'Afternoon lab traffic delay', dayOffset(2), 'Inspector Rajesh Nair', 4, 4, 0, 'manual', null);
  insertLate.run(11, 'Sneha Patel', 'student', 'CSE', 'Shift 1', '08:35', 15, 1, 1, 'ID Card Scanned · Morning metro signal delay', dayOffset(3), 'Inspector Rajesh Nair', 3, 3, 0, 'scanned', '24CSE1056');
  insertLate.run(11, 'Sneha Patel', 'student', 'CSE', 'Shift 1', '08:31', 11, 1, 1, 'Heavy rain commute', dayOffset(4), 'Inspector Rajesh Nair', 2, 2, 0, 'manual', null);
  insertLate.run(11, 'Sneha Patel', 'student', 'CSE', 'Shift 1', '08:29', 9, 1, 1, 'Hostel bus delay', dayOffset(5), 'Inspector Rajesh Nair', 1, 1, 0, 'manual', null);

  // Diya Menon (CSE) -> 5 late arrivals in month (next late triggers 1 Day Leave)
  insertLate.run(9, 'Diya Menon', 'student', 'CSE', 'Shift 1', '08:46', 26, 1, 0, 'ID Card Scanned · Suburban metro delay near Tambaram', today, 'Inspector Rajesh Nair', 5, 5, 0, 'scanned', '24CSE1018');
  insertLate.run(9, 'Diya Menon', 'student', 'CSE', 'Shift 2', '13:22', 22, 1, 1, 'Delayed afternoon shift arrival', yesterday, 'Inspector Rajesh Nair', 4, 4, 0, 'manual', null);
  insertLate.run(5, 'Aarav Sharma', 'student', 'CSE', 'Shift 1', '08:34', 14, 1, 1, 'ID Card Scanned · Traffic congestion at main junction', today, 'Inspector Rajesh Nair', 1, 1, 0, 'scanned', '24CSE1042');
  insertLate.run(10, 'Rohan Kulkarni', 'student', 'ECE', 'Shift 2', '13:19', 19, 1, 1, 'ID Card Scanned · Rain delay before Shift 2', yesterday, 'Inspector Rajesh Nair', 2, 2, 0, 'scanned', '24ECE2015');
  insertLate.run(4, 'Prof. Arjun Deshmukh', 'staff', 'CSE', 'Shift 1', '08:32', 12, 0, 0, 'University exam paper transit', today, 'Dr. Vikramaditya Rao', 1, 1, 0, 'manual', null);

  // Hall Bookings
  const nextWeek = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const insertBooking = db.prepare(
    `INSERT INTO hall_bookings (room_id, room_code, requested_by_id, requested_by_name, department, purpose, booking_date, start_time, end_time, expected_attendees, status, reviewed_by, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertBooking.run(4, 'SEM-HALL-A', 4, 'Prof. Arjun Deshmukh', 'CSE', 'Distributed Systems Guest Lecture by Cloud Architect', nextWeek, '14:00', '16:30', 140, 'Pending', null, 'Requires dual wireless lapel mics', now);
  insertBooking.run(5, 'MAIN-AUDI', 8, 'Ananya Krishnan', 'CSE', 'National AI & Robotics Engineering Symposium 2026', nextWeek, '09:30', '17:00', 420, 'Approved', 'Meenakshi Sundaram', 'Full AV & livestream setup confirmed', now);
  insertBooking.run(9, 'MBA-401', 3, 'Dr. Kavitha Subramanian', 'CSE', 'Department Industry Advisory Board Review', today, '15:00', '17:00', 45, 'HOD Approved', 'Dr. Kavitha Subramanian', 'Awaiting final campus admin sign-off', now);

  // Gate Passes (Multi-Stage Approval + Campus Geo-Fence Auto-Tracker + External Event Visitor QR)
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const timerStartRecent = new Date(Date.now() - 18 * 60000).toISOString();
  const timerEndOneHr = new Date(Date.now() + 42 * 60000).toISOString();
  const insertPass = db.prepare(
    `INSERT INTO gate_passes (user_id, student_name, department, pass_type, reason, pass_date, destination, tracking_mode, timer_minutes, timer_started_at, timer_expires_at, home_exit_at, home_return_at, departure_time, expected_return, actual_exit_time, actual_return_time, qr_token, status, exit_lat, exit_lng, return_lat, return_lng, geofence_verified, verified_by, faculty_verified_by, hod_verified_by, student_verified, student_verification_note, pre_day_verified, auto_tracked, event_id, is_external_visitor, external_college, visitor_roll_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertPass.run(5, 'Aarav Sharma', 'CSE', 'Inter-College', 'Inter-College AI Hackathon Participation — Pre-Day Verified Auto-Tracked Pass', tomorrow, 'Anna University CEG Campus, Chennai', 'geofence', 510, null, null, null, null, '09:00', '17:30', null, null, 'VC-GP-2026-8841A', 'Approved', null, null, null, null, 1, 'Meenakshi Sundaram', 'Prof. Arjun Deshmukh', 'Dr. Kavitha Subramanian', 1, 'ID 24CSE1042 & 87% attendance verified prior to travel day', 1, 0, null, 0, null, null, now);
  insertPass.run(9, 'Diya Menon', 'CSE', 'Medical', 'Urgent medical prescription & pharmacy pickup', today, 'Campus Pharmacy & Clinic', 'geofence', 90, timerStartRecent, timerEndOneHr, null, null, '10:30', '12:00', '10:35', null, 'VC-GP-2026-8842B', 'Exited', 12.9718, 80.2432, null, null, 1, 'Inspector Rajesh Nair', 'Prof. Arjun Deshmukh', 'Dr. Kavitha Subramanian', 1, 'Verified in person at department', 0, 0, null, 0, null, null, now);
  insertPass.run(10, 'Rohan Kulkarni', 'ECE', 'Official', 'IEEE Robotics Component Procurement', today, 'Guindy Electronics Hub', 'geofence', 240, null, null, null, null, '11:00', '15:00', '11:05', '15:42', 'VC-GP-2026-8843C', 'Late Return', 12.9717, 80.2430, 12.9719, 80.2431, 1, 'Inspector Rajesh Nair', 'Prof. Arjun Deshmukh', 'Dr. Kavitha Subramanian', 1, 'Lab procurement verified', 0, 1, null, 0, null, null, now);
  insertPass.run(11, 'Sneha Patel', 'CSE', 'Inter-College', 'National Cloud Computing Ideathon at PSG Tech', tomorrow, 'PSG College of Technology, Coimbatore', 'geofence', 480, null, null, null, null, '08:30', '16:30', null, null, 'VC-GP-2026-8844D', 'Pending HOD', null, null, null, null, 0, null, 'Prof. Arjun Deshmukh', null, 0, null, 0, 0, null, 0, null, null, now);
  insertPass.run(2, 'Karthik Subramanian', 'External', 'External Event Visitor', 'Event #1 Participant Gate Entry (National AI & Robotics Engineering Symposium 2026)', today, 'MAIN-AUDI · Visioncampus', 'geofence', 450, null, null, null, null, '09:30', '17:00', null, null, 'VC-EXT-2026-EVT1A', 'Approved', null, null, null, null, 1, 'Meenakshi Sundaram', null, null, 1, 'External college participant verified via Event #1', 1, 0, 1, 1, 'NIT Trichy', 'NITT-24CS089', now);

  // Events
  const eventDate1 = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const eventDate2 = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const eventDate3 = new Date(Date.now() - 4 * 86400000).toISOString().slice(0, 10);
  const insertEvent = db.prepare(
    `INSERT INTO events (title, category, department, description, event_date, start_time, end_time, venue_room, coordinator_id, coordinator_name, max_participants, registration_type, status, attendance_qr_secret, banner_url, requested_by_role, hod_approved_by, coordinator_allotted_by, admin_approved_by, room_allotment_notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertEvent.run(
    'National AI & Robotics Engineering Symposium 2026',
    'Technical',
    'CSE',
    'Flagship technical symposium featuring keynote talks on autonomous systems, hands-on edge ML labs, and inter-college paper presentations.',
    eventDate1,
    '09:30',
    '17:00',
    'MAIN-AUDI',
    8,
    'Ananya Krishnan',
    450,
    'Both',
    'Approved',
    'VC-EVT-ATT-AI2026',
    '/src/assets/images/event_tech_symposium_1796705170441.jpg',
    'event_coordinator',
    'Dr. Kavitha Subramanian',
    'Ananya Krishnan',
    'Meenakshi Sundaram',
    'MAIN-AUDI allotted with dual projection & audio rig',
    now
  );
  insertEvent.run(
    'Solstice Amphitheater Cultural & Music Night',
    'Cultural',
    'Administration',
    'Annual evening campus cultural showcase with student bands, classical fusion ensembles, and stage lighting production.',
    eventDate2,
    '17:30',
    '21:30',
    'Open Air Amphitheater',
    8,
    'Ananya Krishnan',
    600,
    'Individual',
    'Pending Admin',
    'VC-EVT-ATT-CULT26',
    '/src/assets/images/event_cultural_fest_1796705169056.jpg',
    'event_coordinator',
    null,
    'Ananya Krishnan',
    null,
    'Awaiting Campus Admin permission',
    now
  );
  insertEvent.run(
    'Full-Stack Cloud & Security Bootcamp',
    'Workshop',
    'CSE',
    'Practical 4-hour workshop on Zero-Trust APIs, SQLite optimization, and containerized deployments.',
    eventDate3,
    '10:00',
    '14:00',
    'SEM-HALL-A',
    8,
    'Ananya Krishnan',
    160,
    'Individual',
    'Completed',
    'VC-EVT-ATT-CLOUD26',
    '/src/assets/images/campus_quad_banner_1796705168903.jpg',
    'event_coordinator',
    'Dr. Kavitha Subramanian',
    'Ananya Krishnan',
    'Meenakshi Sundaram',
    'Completed in SEM-HALL-A',
    now
  );
  insertEvent.run(
    'Applied Embedded Systems & IoT Colloquium',
    'Seminar',
    'CSE',
    'Faculty-led technical seminar requesting HOD permission and coordinator room & timing allotment.',
    eventDate2,
    '11:00',
    '13:00',
    'Pending Coordinator Allotment',
    4,
    'Prof. Arjun Deshmukh',
    120,
    'Individual',
    'Pending HOD',
    'VC-EVT-ATT-IOT26',
    '/src/assets/images/event_tech_symposium_1796705170441.jpg',
    'faculty',
    null,
    null,
    null,
    null,
    now
  );

  // Event Registrations
  const insertReg = db.prepare(
    `INSERT INTO event_registrations (event_id, user_id, participant_name, team_name, department, registration_qr, checked_in, checked_in_at, feedback_rating, feedback_comment, certificate_code, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertReg.run(1, 5, 'Aarav Sharma', 'TensorForge', 'CSE', 'VC-REG-1-5-TF01', 0, null, null, null, null, now);
  insertReg.run(1, 9, 'Diya Menon', 'TensorForge', 'CSE', 'VC-REG-1-9-TF01', 0, null, null, null, null, now);
  insertReg.run(1, 10, 'Rohan Kulkarni', 'SiliconWave', 'ECE', 'VC-REG-1-10-SW02', 0, null, null, null, null, now);
  insertReg.run(3, 5, 'Aarav Sharma', '', 'CSE', 'VC-REG-3-5-CLOUD', 1, eventDate3 + 'T10:04:00Z', 5, 'Hands-on security labs were super practical.', 'CERT-VC-2026-0051', now);
  insertReg.run(3, 10, 'Rohan Kulkarni', '', 'ECE', 'VC-REG-3-10-CLOUD', 1, eventDate3 + 'T10:12:00Z', 4, 'Great deployment walkthrough.', 'CERT-VC-2026-0052', now);

  // Complaints (with ML triage predictions + generated photos + Campus Admin / Maintenance routing)
  const insertComp = db.prepare(
    `INSERT INTO complaints (reporter_id, reporter_name, reporter_role, department, category, location_room, title, description, priority, ml_predicted_priority, ml_confidence, photo_url, completion_photo_url, assigned_to_id, assigned_to_name, status, routed_stage, forwarded_by_name, forwarded_by_role, forwarded_at, resolution_remarks, created_at, resolved_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertComp.run(
    4,
    'Prof. Arjun Deshmukh',
    'faculty',
    'CSE',
    'HVAC / AC',
    'CSE-LAB-304',
    'Ceiling AC duct condensation dripping above workstation row 2',
    'Heavy water droplets forming on LAB-AC-3 vent grille directly above developer workstations.',
    'High',
    'High',
    91.4,
    '/src/assets/images/complaint_lab_ac_1796705169240.jpg',
    null,
    7,
    'Suresh Babu M.',
    'In Progress',
    'maintenance',
    'Meenakshi Sundaram',
    'campus_admin',
    now,
    'Drain pan line unclogged; inspecting evaporator coil insulation.',
    now,
    null
  );
  insertComp.run(
    5,
    'Aarav Sharma',
    'student',
    'CSE',
    'IT & Network',
    'CSE-104',
    'Ceiling projector showing amber lamp warning & loose HDMI cable',
    'Epson classroom projector has blinking lamp indicator and dangling HDMI lead near whiteboard.',
    'High',
    'High',
    88.7,
    '/src/assets/images/complaint_projector_1796705170331.jpg',
    null,
    13,
    'Karthik V.',
    'Assigned',
    'maintenance',
    'Dr. Vikramaditya Rao',
    'super_admin',
    now,
    null,
    now,
    null
  );
  insertComp.run(
    3,
    'Dr. Kavitha Subramanian',
    'hod',
    'CSE',
    'Electrical',
    'CSE-201',
    'Main circuit breaker sparking on lab feeder line',
    'Intermittent sparks and burning odor noticed when heavy UPS rack turns on.',
    'Critical',
    'Critical',
    96.2,
    '/src/assets/images/complaint_lab_ac_1796705169240.jpg',
    null,
    null,
    null,
    'Open',
    'campus_admin',
    null,
    null,
    null,
    null,
    now,
    null
  );
  insertComp.run(
    10,
    'Rohan Kulkarni',
    'student',
    'ECE',
    'Furniture',
    'ECE-209',
    'Three student desk hinges loose in back row',
    'Writing arm hinges wobbling on benches 14-16.',
    'Low',
    'Low',
    84.5,
    null,
    null,
    7,
    'Suresh Babu M.',
    'Resolved',
    'maintenance',
    'Meenakshi Sundaram',
    'campus_admin',
    yesterday,
    'Replaced M6 bolts and tightened all bench hinges.',
    yesterday,
    now
  );

  // Notifications
  const insertNotif = db.prepare(
    `INSERT INTO notifications (target_role, target_user_id, title, message, category, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)`
  );
  insertNotif.run('all', null, 'ML Model Retraining Complete', 'Repeat Latecomer & Complaint Priority models refreshed on latest campus SQLite logs.', 'System', now);
  insertNotif.run('security', null, 'Late Return Alert: Rohan Kulkarni', 'Pass VC-GP-2026-8843C returned 42 minutes past expected window.', 'Gate Pass', now);
  insertNotif.run('maintenance', null, 'Critical Electrical Ticket Assigned', 'Main circuit breaker sparking in CSE-201 flagged Critical (96.2% ML confidence).', 'Maintenance', now);
  insertNotif.run('student', 5, 'Gate Pass Approved', 'Your Inter-College gate pass VC-GP-2026-8841A is approved. QR pass ready for Main Gate scan.', 'Gate Pass', now);

  // Audit Logs
  const insertAudit = db.prepare(
    `INSERT INTO audit_logs (actor_id, actor_name, actor_role, action, module, target_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertAudit.run(1, 'Dr. Vikramaditya Rao', 'super_admin', 'SYSTEM_BOOT_SEED', 'System', 'DB-INIT', 'Initialized Visioncampus SQLite schema and 8 role accounts', now);
  insertAudit.run(2, 'Meenakshi Sundaram', 'campus_admin', 'APPROVE_HALL_BOOKING', 'Hall Booking', 'HB-2', 'Approved MAIN-AUDI for National AI Symposium 2026', now);
  insertAudit.run(6, 'Inspector Rajesh Nair', 'security', 'VERIFY_GATE_EXIT', 'Gate Pass', 'VC-GP-2026-8842B', 'Verified geo-fence exit within 38m of Main Gate', now);

  // App Settings (Geo-fencing & ML thresholds)
  const insertSet = db.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)`);
  insertSet.run('campus_name', 'Visioncampus Institute of Technology', now);
  insertSet.run('geofence_lat', '12.9716', now);
  insertSet.run('geofence_lng', '80.2431', now);
  insertSet.run('geofence_radius_m', '350', now);
  insertSet.run('latecomer_cutoff_time', '08:20', now);
  insertSet.run('ml_auto_triage', 'true', now);
}

function seedCampusExtensionModules() {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const dueSoon = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
  const issuedAgo = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
  const pastDue = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  const oldIssued = new Date(Date.now() - 16 * 86400000).toISOString().slice(0, 10);

  const findUser = db.prepare(
    'SELECT id, name, roll_or_emp_id, department, semester_or_designation, attendance_pct FROM users WHERE LOWER(email) = LOWER(?)'
  );
  const aarav = findUser.get('student001@gmail.com') as
    | { id: number; name: string; roll_or_emp_id: string; department: string; semester_or_designation: string; attendance_pct: number }
    | undefined;
  const diya = findUser.get('diya.menon@visioncampus.edu') as
    | { id: number; name: string; roll_or_emp_id: string; department: string; semester_or_designation: string; attendance_pct: number }
    | undefined;
  const rohan = findUser.get('rohan.k@visioncampus.edu') as
    | { id: number; name: string; roll_or_emp_id: string; department: string; semester_or_designation: string; attendance_pct: number }
    | undefined;
  const sneha = findUser.get('sneha.p@visioncampus.edu') as
    | { id: number; name: string; roll_or_emp_id: string; department: string; semester_or_designation: string; attendance_pct: number }
    | undefined;

  const htCount = (db.prepare('SELECT COUNT(*) as c FROM hall_tickets').get() as { c: number }).c;
  if (htCount === 0 && aarav) {
    const examDate1 = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    const examDate2 = new Date(Date.now() + 12 * 86400000).toISOString().slice(0, 10);
    const examDate3 = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
    const examDate4 = new Date(Date.now() + 16 * 86400000).toISOString().slice(0, 10);

    const cseSubjects = [
      { subject_code: 'CS501', subject_name: 'Distributed Systems & Cloud Computing', exam_date: examDate1, session_time: '09:30–12:30', room_code: 'CSE-201', seat_number: 'A-14' },
      { subject_code: 'CS502', subject_name: 'Machine Learning & Neural Networks', exam_date: examDate2, session_time: '09:30–12:30', room_code: 'CSE-201', seat_number: 'A-14' },
      { subject_code: 'CS503', subject_name: 'Database Internals & Query Optimization', exam_date: examDate3, session_time: '09:30–12:30', room_code: 'SEM-HALL-A', seat_number: 'B-08' },
      { subject_code: 'CS504', subject_name: 'Compiler Design & Formal Languages', exam_date: examDate4, session_time: '09:30–12:30', room_code: 'CSE-201', seat_number: 'A-14' },
    ];
    const eceSubjects = [
      { subject_code: 'EC501', subject_name: 'Digital Signal Processing', exam_date: examDate1, session_time: '09:30–12:30', room_code: 'ECE-209', seat_number: 'E-11' },
      { subject_code: 'EC502', subject_name: 'VLSI & Embedded Systems', exam_date: examDate2, session_time: '09:30–12:30', room_code: 'ECE-209', seat_number: 'E-11' },
      { subject_code: 'EC503', subject_name: 'Microcontrollers & Real-Time OS', exam_date: examDate3, session_time: '09:30–12:30', room_code: 'ECE-LAB-102', seat_number: 'E-11' },
    ];

    const insertHt = db.prepare(
      `INSERT INTO hall_tickets (user_id, student_name, roll_or_emp_id, department, semester, exam_session, exam_center, hall_room, seat_number, attendance_pct, eligible, status, qr_token, subjects_json, issued_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertHt.run(
      aarav.id,
      aarav.name,
      aarav.roll_or_emp_id,
      aarav.department,
      'Semester 5',
      'End Semester Examinations · Nov/Dec 2026',
      'Turing Block A · Main Exam Wing',
      'CSE-201',
      'A-14',
      aarav.attendance_pct,
      1,
      'Issued',
      `VC-HT-2026-${aarav.roll_or_emp_id}`,
      JSON.stringify(cseSubjects),
      'Dr. Kavitha Subramanian',
      now
    );
    if (diya) {
      insertHt.run(
        diya.id,
        diya.name,
        diya.roll_or_emp_id,
        diya.department,
        'Semester 5',
        'End Semester Examinations · Nov/Dec 2026',
        'Turing Block A · Main Exam Wing',
        'CSE-201',
        'A-09',
        diya.attendance_pct,
        0,
        'Held',
        `VC-HT-2026-${diya.roll_or_emp_id}`,
        JSON.stringify(cseSubjects),
        'Dr. Kavitha Subramanian',
        now
      );
    }
    if (rohan) {
      insertHt.run(
        rohan.id,
        rohan.name,
        rohan.roll_or_emp_id,
        rohan.department,
        'Semester 5',
        'End Semester Examinations · Nov/Dec 2026',
        'Maxwell Block B · ECE Exam Wing',
        'ECE-209',
        'E-11',
        rohan.attendance_pct,
        1,
        'Issued',
        `VC-HT-2026-${rohan.roll_or_emp_id}`,
        JSON.stringify(eceSubjects),
        'Dr. Ramesh Iyengar',
        now
      );
    }
    if (sneha) {
      insertHt.run(
        sneha.id,
        sneha.name,
        sneha.roll_or_emp_id,
        sneha.department,
        'Semester 3',
        'End Semester Examinations · Nov/Dec 2026',
        'Turing Block A · Main Exam Wing',
        'CSE-104',
        'C-22',
        sneha.attendance_pct,
        0,
        'Held',
        `VC-HT-2026-${sneha.roll_or_emp_id}`,
        JSON.stringify(cseSubjects.slice(0, 3)),
        'Dr. Kavitha Subramanian',
        now
      );
    }
  }

  const bookCount = (db.prepare('SELECT COUNT(*) as c FROM library_books').get() as { c: number }).c;
  if (bookCount === 0) {
    const insertBook = db.prepare(
      `INSERT INTO library_books (isbn, title, author, category, shelf_location, total_copies, available_copies, published_year)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertBook.run('978-1449373320', 'Designing Data-Intensive Applications', 'Martin Kleppmann', 'Computer Science', 'Rack CS-04 · Shelf B', 6, 4, 2022);
    insertBook.run('978-0262046305', 'Introduction to Algorithms (4th Ed.)', 'Cormen, Leiserson, Rivest, Stein', 'Computer Science', 'Rack CS-01 · Shelf A', 10, 8, 2022);
    insertBook.run('978-0134685991', 'Pattern Recognition and Machine Learning', 'Christopher M. Bishop', 'Computer Science', 'Rack CS-07 · Shelf C', 5, 4, 2021);
    insertBook.run('978-0132126953', 'Computer Networking: A Top-Down Approach', 'James Kurose & Keith Ross', 'Computer Science', 'Rack CS-03 · Shelf A', 8, 7, 2023);
    insertBook.run('978-0131988422', 'Discrete-Time Signal Processing', 'Alan V. Oppenheim', 'Electronics', 'Rack EC-02 · Shelf B', 6, 5, 2020);
    insertBook.run('978-0073380681', 'CMOS VLSI Design: A Circuits Perspective', 'Neil Weste & David Harris', 'Electronics', 'Rack EC-05 · Shelf A', 4, 4, 2021);
    insertBook.run('978-0980232790', 'Introduction to Linear Algebra (6th Ed.)', 'Gilbert Strang', 'Mathematics', 'Rack MA-01 · Shelf A', 9, 8, 2023);
    insertBook.run('978-1591846444', 'Lean Startup & Technology Operations', 'Eric Ries', 'Management', 'Rack MG-02 · Shelf D', 4, 4, 2021);
  }

  const issueCount = (db.prepare('SELECT COUNT(*) as c FROM library_issues').get() as { c: number }).c;
  if (issueCount === 0 && aarav) {
    const b1 = db.prepare('SELECT id, title, isbn FROM library_books WHERE isbn = ?').get('978-1449373320') as { id: number; title: string; isbn: string } | undefined;
    const b2 = db.prepare('SELECT id, title, isbn FROM library_books WHERE isbn = ?').get('978-0134685991') as { id: number; title: string; isbn: string } | undefined;
    const b3 = db.prepare('SELECT id, title, isbn FROM library_books WHERE isbn = ?').get('978-0131988422') as { id: number; title: string; isbn: string } | undefined;
    const insertIssue = db.prepare(
      `INSERT INTO library_issues (book_id, book_title, isbn, user_id, borrower_name, roll_or_emp_id, department, issued_date, due_date, returned_date, status, issued_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    if (b1) {
      insertIssue.run(b1.id, b1.title, b1.isbn, aarav.id, aarav.name, aarav.roll_or_emp_id, aarav.department, issuedAgo, dueSoon, null, 'Issued', 'Central Library Desk');
    }
    if (b2 && diya) {
      insertIssue.run(b2.id, b2.title, b2.isbn, diya.id, diya.name, diya.roll_or_emp_id, diya.department, oldIssued, pastDue, null, 'Overdue', 'Central Library Desk');
    }
    if (b3 && rohan) {
      insertIssue.run(b3.id, b3.title, b3.isbn, rohan.id, rohan.name, rohan.roll_or_emp_id, rohan.department, oldIssued, today, today, 'Returned', 'Central Library Desk');
    }
  }

  const menuCount = (db.prepare('SELECT COUNT(*) as c FROM canteen_menu').get() as { c: number }).c;
  if (menuCount === 0) {
    const insertMenu = db.prepare(
      `INSERT INTO canteen_menu (name, category, price, prep_minutes, is_veg, available, description)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    insertMenu.run('Masala Dosa & Sambar', 'Breakfast', 55, 8, 1, 1, 'Crisp fermented rice crepe served with coconut chutney and hot lentil sambar');
    insertMenu.run('Idli Vada Combo (3 pcs)', 'Breakfast', 45, 5, 1, 1, 'Steamed rice cakes with crispy medu vada and two chutneys');
    insertMenu.run('Poha & Masala Chai', 'Breakfast', 40, 6, 1, 1, 'Flattened spiced rice topped with peanuts and lemon alongside ginger chai');
    insertMenu.run('South Indian Executive Thali', 'Meals', 95, 10, 1, 1, 'Steamed rice, chapati, sambar, rasam, two curries, curd, and sweet');
    insertMenu.run('Paneer Tikka Rice Bowl', 'Meals', 120, 12, 1, 1, 'Char-grilled cottage cheese cubes over jeera rice and makhani gravy');
    insertMenu.run('Grilled Paneer Sandwich Meal', 'Meals', 115, 12, 1, 1, 'Herb-grilled cottage cheese & roasted veggies on multigrain bread with wedges');
    insertMenu.run('Veg Hakka Noodles & Manchurian', 'Meals', 110, 12, 1, 1, 'Wok-tossed noodles with crisp vegetable manchurian balls');
    insertMenu.run('Samosa Plate (2 pcs)', 'Snacks', 30, 4, 1, 1, 'Flaky pastry stuffed with spiced potatoes and green peas');
    insertMenu.run('Paneer Kathi Roll', 'Snacks', 75, 8, 1, 1, 'Whole-wheat wrap filled with spiced paneer, onion slaw, and mint sauce');
    insertMenu.run('Filter Coffee', 'Beverages', 25, 3, 1, 1, 'Traditional South Indian brass-decoction frothy coffee');
    insertMenu.run('Cold Mango Lassi', 'Beverages', 50, 4, 1, 1, 'Chilled Alphonso mango yogurt smoothie');
    insertMenu.run('Fresh Lime Mint Cooler', 'Beverages', 35, 3, 1, 1, 'Sparkling lemon cooler with crushed mint leaves');
  } else {
    db.prepare(
      `UPDATE canteen_menu
       SET name = 'Grilled Paneer Sandwich Meal',
           price = 115,
           is_veg = 1,
           description = 'Herb-grilled cottage cheese & roasted veggies on multigrain bread with wedges'
       WHERE LOWER(name) LIKE '%chicken%'`
    ).run();
    db.exec('UPDATE canteen_menu SET is_veg = 1 WHERE is_veg != 1');
  }

  const orderCount = (db.prepare('SELECT COUNT(*) as c FROM canteen_orders').get() as { c: number }).c;
  if (orderCount === 0 && aarav) {
    const itemsA = db.prepare('SELECT id, name, price FROM canteen_menu LIMIT 2').all() as Array<{ id: number; name: string; price: number }>;
    if (itemsA.length >= 2) {
      const insertOrder = db.prepare(
        `INSERT INTO canteen_orders (user_id, customer_name, roll_or_emp_id, department, pickup_token, items_json, total_amount, payment_method, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const order1Items = [
        { menu_item_id: itemsA[0].id, name: itemsA[0].name, price: itemsA[0].price, quantity: 1 },
        { menu_item_id: itemsA[1].id, name: itemsA[1].name, price: itemsA[1].price, quantity: 1 },
      ];
      insertOrder.run(
        aarav.id,
        aarav.name,
        aarav.roll_or_emp_id,
        aarav.department,
        'CAN-2041',
        JSON.stringify(order1Items),
        itemsA[0].price + itemsA[1].price,
        'UPI',
        'Ready',
        now
      );
      if (rohan) {
        const order2Items = [{ menu_item_id: itemsA[0].id, name: itemsA[0].name, price: itemsA[0].price, quantity: 2 }];
        insertOrder.run(
          rohan.id,
          rohan.name,
          rohan.roll_or_emp_id,
          rohan.department,
          'CAN-2042',
          JSON.stringify(order2Items),
          itemsA[0].price * 2,
          'Campus Wallet',
          'Preparing',
          now
        );
      }
    }
  }

  const hasSemesterResult = db.prepare('SELECT COUNT(*) as c FROM exam_results WHERE user_id = ? AND semester = ?');
  const insertResult = db.prepare(
    `INSERT INTO exam_results (user_id, student_name, roll_or_emp_id, department, semester, subject_code, subject_name, credits, internal_marks, external_marks, total_marks, grade, grade_points, status, marks_stage, published_by, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'final', ?, ?)`
  );

  const seedMissingSemesters = (
    student: { id: number; name: string; roll_or_emp_id: string; department: string } | undefined,
    publishedBy: string,
    rows: Array<[string, string, string, number, number, number, string, number, 'Pass' | 'Backlog']>
  ) => {
    if (!student) return;
    let added = false;
    const checkedSems = new Map<string, boolean>();
    for (const [sem, code, subj, cred, intM, extM, grade, gp, st] of rows) {
      if (!checkedSems.has(sem)) {
        const cnt = (hasSemesterResult.get(student.id, sem) as { c: number }).c;
        checkedSems.set(sem, cnt === 0);
      }
      if (checkedSems.get(sem)) {
        insertResult.run(
          student.id,
          student.name,
          student.roll_or_emp_id,
          student.department,
          sem,
          code,
          subj,
          cred,
          intM,
          extM,
          intM + extM,
          grade,
          gp,
          st,
          publishedBy,
          now
        );
        added = true;
      }
    }
    if (added) {
      const agg = db
        .prepare("SELECT credits, grade_points FROM exam_results WHERE user_id = ? AND COALESCE(marks_stage, 'final') != 'internal_only'")
        .all(student.id) as Array<{ credits: number; grade_points: number }>;
      const totalCreds = agg.reduce((s, r) => s + Number(r.credits || 0), 0);
      const totalPts = agg.reduce((s, r) => s + Number(r.credits || 0) * Number(r.grade_points || 0), 0);
      if (totalCreds > 0) {
        db.prepare('UPDATE users SET gpa = ? WHERE id = ?').run(Number((totalPts / totalCreds).toFixed(2)), student.id);
      }
    }
  };

  seedMissingSemesters(aarav, 'Dr. Kavitha Subramanian', [
    ['Semester 1', 'MA101', 'Engineering Mathematics I', 4, 34, 51, 'A+', 9, 'Pass'],
    ['Semester 1', 'CS101', 'Problem Solving & C Programming', 4, 36, 54, 'O', 10, 'Pass'],
    ['Semester 1', 'PH101', 'Engineering Physics', 3, 31, 46, 'A', 8, 'Pass'],
    ['Semester 1', 'EE101', 'Basic Electrical Engineering', 3, 33, 48, 'A+', 9, 'Pass'],
    ['Semester 2', 'MA201', 'Engineering Mathematics II', 4, 35, 52, 'A+', 9, 'Pass'],
    ['Semester 2', 'CS201', 'Object-Oriented Programming in Java', 4, 37, 55, 'O', 10, 'Pass'],
    ['Semester 2', 'CS202', 'Computer Organization & Architecture', 4, 32, 49, 'A+', 9, 'Pass'],
    ['Semester 2', 'EC201', 'Digital Electronics & Logic Design', 3, 31, 45, 'A', 8, 'Pass'],
    ['Semester 3', 'CS301', 'Data Structures & Algorithms', 4, 36, 55, 'O', 10, 'Pass'],
    ['Semester 3', 'CS302', 'Digital Logic & Microprocessors', 4, 33, 47, 'A+', 9, 'Pass'],
    ['Semester 3', 'MA301', 'Discrete Mathematics & Probability', 4, 31, 44, 'A', 8, 'Pass'],
    ['Semester 4', 'CS401', 'Operating Systems Architecture', 4, 37, 54, 'O', 10, 'Pass'],
    ['Semester 4', 'CS402', 'Computer Networks & Security', 4, 35, 51, 'A+', 9, 'Pass'],
    ['Semester 4', 'CS403', 'Design & Analysis of Algorithms', 4, 34, 49, 'A+', 9, 'Pass'],
    ['Semester 4', 'CS404', 'Theory of Computation', 3, 32, 46, 'A', 8, 'Pass'],
  ]);

  seedMissingSemesters(diya, 'Dr. Kavitha Subramanian', [
    ['Semester 1', 'MA101', 'Engineering Mathematics I', 4, 28, 43, 'A', 8, 'Pass'],
    ['Semester 1', 'CS101', 'Problem Solving & C Programming', 4, 31, 47, 'A', 8, 'Pass'],
    ['Semester 1', 'PH101', 'Engineering Physics', 3, 27, 41, 'B+', 7, 'Pass'],
    ['Semester 2', 'MA201', 'Engineering Mathematics II', 4, 29, 44, 'A', 8, 'Pass'],
    ['Semester 2', 'CS201', 'Object-Oriented Programming in Java', 4, 32, 48, 'A+', 9, 'Pass'],
    ['Semester 2', 'CS202', 'Computer Organization & Architecture', 4, 28, 42, 'A', 8, 'Pass'],
    ['Semester 3', 'CS301', 'Data Structures & Algorithms', 4, 30, 45, 'A', 8, 'Pass'],
    ['Semester 3', 'CS302', 'Digital Logic & Microprocessors', 4, 27, 40, 'B+', 7, 'Pass'],
    ['Semester 3', 'MA301', 'Discrete Mathematics & Probability', 4, 28, 43, 'A', 8, 'Pass'],
    ['Semester 4', 'CS401', 'Operating Systems Architecture', 4, 29, 44, 'A', 8, 'Pass'],
    ['Semester 4', 'CS403', 'Design & Analysis of Algorithms', 4, 22, 16, 'F', 0, 'Backlog'],
  ]);

  seedMissingSemesters(rohan, 'Dr. Ramesh Iyengar', [
    ['Semester 1', 'MA101', 'Engineering Mathematics I', 4, 33, 49, 'A+', 9, 'Pass'],
    ['Semester 1', 'EC101', 'Circuit Theory & Network Analysis', 4, 34, 51, 'A+', 9, 'Pass'],
    ['Semester 1', 'PH101', 'Engineering Physics', 3, 30, 46, 'A', 8, 'Pass'],
    ['Semester 2', 'MA201', 'Engineering Mathematics II', 4, 32, 48, 'A+', 9, 'Pass'],
    ['Semester 2', 'EC201', 'Electronic Devices & Circuits', 4, 35, 52, 'A+', 9, 'Pass'],
    ['Semester 2', 'EC202', 'Signals & Linear Systems', 4, 31, 47, 'A', 8, 'Pass'],
    ['Semester 3', 'EC301', 'Digital System Design', 4, 34, 50, 'A+', 9, 'Pass'],
    ['Semester 3', 'EC302', 'Control Systems Engineering', 4, 32, 46, 'A', 8, 'Pass'],
    ['Semester 3', 'MA302', 'Probability & Random Processes', 4, 31, 45, 'A', 8, 'Pass'],
    ['Semester 4', 'EC401', 'Analog & Digital Communication', 4, 36, 52, 'A+', 9, 'Pass'],
    ['Semester 4', 'EC402', 'Electromagnetic Fields & Waves', 4, 33, 49, 'A+', 9, 'Pass'],
  ]);

  seedMissingSemesters(sneha, 'Dr. Kavitha Subramanian', [
    ['Semester 1', 'MA101', 'Engineering Mathematics I', 4, 28, 44, 'A', 8, 'Pass'],
    ['Semester 1', 'CS101', 'Problem Solving & C Programming', 4, 30, 46, 'A', 8, 'Pass'],
    ['Semester 1', 'PH101', 'Engineering Physics', 3, 26, 40, 'B+', 7, 'Pass'],
    ['Semester 2', 'MA201', 'Engineering Mathematics II', 4, 29, 43, 'A', 8, 'Pass'],
    ['Semester 2', 'CS201', 'Object-Oriented Programming in Java', 4, 31, 47, 'A', 8, 'Pass'],
    ['Semester 2', 'CS202', 'Computer Organization & Architecture', 4, 27, 41, 'B+', 7, 'Pass'],
  ]);

  // Fees Payment Records
  const feeCount = (db.prepare('SELECT COUNT(*) as c FROM fee_records').get() as { c: number }).c;
  if (feeCount === 0 && aarav) {
    const dueNext = new Date(Date.now() + 12 * 86400000).toISOString().slice(0, 10);
    const duePast = new Date(Date.now() - 4 * 86400000).toISOString().slice(0, 10);
    const insertFee = db.prepare(
      `INSERT INTO fee_records (user_id, student_name, roll_or_emp_id, department, semester, fee_category, description, amount, due_date, status, payment_method, receipt_no, paid_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertFee.run(aarav.id, aarav.name, aarav.roll_or_emp_id, aarav.department, 'Semester 5', 'Tuition Fee', 'B.Tech Odd Semester Tuition & Academic Portal Fee', 48500, today, 'Paid', 'UPI', 'VC-RCP-2026-4410', now, now);
    insertFee.run(aarav.id, aarav.name, aarav.roll_or_emp_id, aarav.department, 'Semester 5', 'Exam & Lab Fee', 'End Semester Examination Registration & Cloud Lab Fee', 3200, dueNext, 'Pending', null, null, null, now);
    insertFee.run(aarav.id, aarav.name, aarav.roll_or_emp_id, aarav.department, 'Semester 5', 'Hostel & Transport', 'Campus Shuttle & Hostel Maintenance Charge', 14500, dueNext, 'Pending', null, null, null, now);
    if (diya) {
      insertFee.run(diya.id, diya.name, diya.roll_or_emp_id, diya.department, 'Semester 5', 'Tuition Fee', 'B.Tech Odd Semester Tuition Fee', 48500, duePast, 'Overdue', null, null, null, now);
      insertFee.run(diya.id, diya.name, diya.roll_or_emp_id, diya.department, 'Semester 5', 'Exam & Lab Fee', 'Semester 5 Lab & Assessment Fee', 3200, dueNext, 'Pending', null, null, null, now);
    }
    if (rohan) {
      insertFee.run(rohan.id, rohan.name, rohan.roll_or_emp_id, rohan.department, 'Semester 5', 'Tuition Fee', 'B.Tech ECE Odd Semester Tuition Fee', 48500, today, 'Paid', 'Campus Card', 'VC-RCP-2026-4412', now, now);
      insertFee.run(rohan.id, rohan.name, rohan.roll_or_emp_id, rohan.department, 'Semester 5', 'Exam & Lab Fee', 'VLSI Lab & Exam Fee', 3500, dueNext, 'Pending', null, null, null, now);
    }
  }

  // Feedback Entries
  const fbCount = (db.prepare('SELECT COUNT(*) as c FROM feedback_entries').get() as { c: number }).c;
  if (fbCount === 0 && aarav) {
    const insertFb = db.prepare(
      `INSERT INTO feedback_entries (user_id, author_name, author_role, department, category, subject_or_area, rating, comments, is_anonymous, status, admin_response, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertFb.run(aarav.id, aarav.name, 'student', 'CSE', 'Course & Faculty', 'CS501 Distributed Systems', 5, 'Live consensus protocol walkthroughs and system design labs helped clarify Raft and Paxos.', 0, 'Reviewed', 'Thank you — shared with Prof. Arjun Deshmukh.', now);
    insertFb.run(aarav.id, 'Anonymous Student', 'student', 'CSE', 'Labs & Infrastructure', 'CSE-LAB-304 Workstations', 4, 'GPU workstations run smoothly; additional power strips near row 3 would help laptops.', 1, 'Action Taken', 'Maintenance scheduled 6 extra surge strips in row 3.', now);
    if (rohan) {
      insertFb.run(rohan.id, rohan.name, 'student', 'ECE', 'Canteen & Hostel', 'Main Campus Canteen', 5, 'Digital pickup tokens reduced lunch queue wait times drastically.', 0, 'Open', null, now);
    }
  }

  // Academic Calendar (Holidays & Working Days for current month)
  const calCount = (db.prepare('SELECT COUNT(*) as c FROM academic_calendar_days').get() as { c: number }).c;
  if (calCount === 0) {
    const ym = today.slice(0, 7);
    const insertCal = db.prepare(
      `INSERT INTO academic_calendar_days (event_date, title, day_type, department, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    const calEntries: Array<[string, string, string, string, string, string]> = [
      [`${ym}-01`, 'Regular Academic Instruction', 'Working Day', 'All', 'Full timetable classes & lab practicals', 'Academic Office'],
      [`${ym}-05`, 'Placement Aptitude Mock Drive', 'Working Day', 'All', 'Mandatory 1st-hour aptitude assessment in respective blocks', 'Placement Cell'],
      [`${ym}-06`, 'Saturday Working (Monday Timetable)', 'Working Day', 'All', 'Compensatory instruction day following Monday schedule', 'Academic Office'],
      [`${ym}-10`, 'Internal Assessment Test II', 'Exam Day', 'All', 'Morning session 09:30–11:30 across academic wings', 'Exam Cell'],
      [`${ym}-11`, 'Internal Assessment Test II', 'Exam Day', 'All', 'Core engineering theory papers', 'Exam Cell'],
      [`${ym}-13`, 'Second Saturday Holiday', 'Holiday', 'All', 'Campus academic offices closed', 'Administration'],
      [`${ym}-15`, 'National AI & Robotics Symposium', 'Campus Event', 'CSE', 'Main Auditorium technical showcase & project expo', 'Event Desk'],
      [`${ym}-18`, 'Model Practical Examinations', 'Exam Day', 'All', 'Department lab viva and system tests', 'Exam Cell'],
      [`${ym}-20`, 'Project Review & Syllabus Sign-Off', 'Working Day', 'All', 'Final unit coverage & lab record certification', 'Academic Office'],
      [`${ym}-24`, 'Winter Recess Eve (Half-Day)', 'Working Day', 'All', 'Classes conclude at 13:00', 'Academic Office'],
      [`${ym}-25`, 'Christmas Public Holiday', 'Holiday', 'All', 'National gazetted holiday — campus closed', 'Administration'],
      [`${ym}-26`, 'Winter Academic Break', 'Holiday', 'All', 'Year-end institutional recess', 'Administration'],
      [`${ym}-27`, 'Winter Academic Break', 'Holiday', 'All', 'Year-end institutional recess', 'Administration'],
    ];
    for (const [d, title, dtype, dept, notes, by] of calEntries) {
      insertCal.run(d, title, dtype, dept, notes, by, now);
    }
  }

  // Placement Drives & Applications
  const driveCount = (db.prepare('SELECT COUNT(*) as c FROM placement_drives').get() as { c: number }).c;
  if (driveCount === 0) {
    const d1 = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
    const d2 = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10);
    const d3 = new Date(Date.now() + 22 * 86400000).toISOString().slice(0, 10);
    const insertDrive = db.prepare(
      `INSERT INTO placement_drives (company_name, role_title, ctc_lpa, min_cgpa, max_backlogs, drive_date, location_mode, eligible_depts, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertDrive.run('Zoho Corporation', 'Member Technical Staff (Full Stack)', '8.4 LPA', 7.5, 0, d1, 'On-Campus', 'CSE, ECE', 'Open', now);
    insertDrive.run('TCS Digital & Prime', 'Systems & AI Engineer', '7.0 – 9.0 LPA', 7.0, 0, d2, 'Hybrid', 'CSE, ECE, MECH', 'Open', now);
    insertDrive.run('Qualcomm India', 'Embedded & VLSI Firmware Intern', '11.5 LPA', 8.0, 0, d3, 'Virtual', 'ECE, CSE', 'Open', now);
    insertDrive.run('Freshworks', 'Associate Software Engineer', '9.5 LPA', 7.5, 0, d3, 'On-Campus', 'CSE', 'Open', now);

    if (aarav) {
      db.prepare(
        `INSERT INTO placement_applications (drive_id, user_id, student_name, roll_or_emp_id, department, cgpa, status, applied_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(1, aarav.id, aarav.name, aarav.roll_or_emp_id, aarav.department, 8.92, 'Shortlisted', now);
    }
  }

  // Training & Homework Tasks
  const taskCount = (db.prepare('SELECT COUNT(*) as c FROM training_tasks').get() as { c: number }).c;
  if (taskCount === 0) {
    const due3 = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const due6 = new Date(Date.now() + 6 * 86400000).toISOString().slice(0, 10);
    const due9 = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
    const insertTask = db.prepare(
      `INSERT INTO training_tasks (title, track, description, due_date, points, target_department, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertTask.run('HW 01: Sliding Window & Two-Pointer Problems (8 Qs)', 'DSA & Coding', 'Solve 8 medium array/string sliding window problems and submit complexity analysis.', due3, 25, 'All', 'Prof. Arjun Deshmukh', now);
    insertTask.run('Aptitude Drill: Time, Speed, Distance & Ratios', 'Aptitude', 'Complete 20 timed quantitative problems and verify shortcuts before Friday mock.', due6, 20, 'All', 'Placement Training Cell', now);
    insertTask.run('HW 02: SQL Joins, Indexing & Query Plans', 'Homework', 'Write normalized queries with EXPLAIN output for campus library and order schemas.', due6, 25, 'CSE', 'Dr. Kavitha Subramanian', now);
    insertTask.run('Mock Interview Prep: Behavioral STAR Stories', 'Soft Skills & HR', 'Draft 3 structured STAR project narratives covering conflict resolution and ownership.', due9, 15, 'All', 'Placement Training Cell', now);

    if (aarav) {
      db.prepare(
        `INSERT INTO training_submissions (task_id, user_id, student_name, submission_note, status, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(1, aarav.id, aarav.name, 'Completed all 8 sliding window problems with O(N) solutions.', 'Reviewed', now);
    }
  }

  // Aptitude & Placement Mock Test Questions
  const qCount = (db.prepare('SELECT COUNT(*) as c FROM aptitude_questions').get() as { c: number }).c;
  if (qCount === 0) {
    const insertQ = db.prepare(
      `INSERT INTO aptitude_questions (topic, difficulty, question_text, options_json, correct_index, explanation)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    const questions: Array<[string, string, string, string[], number, string]> = [
      ['Quantitative', 'Easy', 'A train 150 m long passes a telegraph pole in 12 seconds. What is its speed in km/h?', ['36 km/h', '45 km/h', '48 km/h', '54 km/h'], 1, 'Speed = 150/12 = 12.5 m/s. Multiply by 18/5 => 45 km/h.'],
      ['Quantitative', 'Medium', 'If 12 workers complete a software rollout in 15 days, how many workers are needed to finish it in 10 days?', ['16 workers', '18 workers', '20 workers', '24 workers'], 1, 'Total work = 12 × 15 = 180 worker-days. For 10 days: 180 / 10 = 18 workers.'],
      ['Quantitative', 'Medium', 'A student scores 25% more in Semester 4 than Semester 3. By what percentage is Semester 3 lower than Semester 4?', ['20%', '22.5%', '25%', '18%'], 0, 'If Sem 3 = 100, Sem 4 = 125. Difference = 25/125 = 20%.'],
      ['Logical Reasoning', 'Easy', 'Find the next number in the series: 3, 7, 15, 31, 63, ?', ['95', '125', '127', '131'], 2, 'Each term is (previous × 2) + 1 => 63 × 2 + 1 = 127.'],
      ['Logical Reasoning', 'Medium', 'In a code language, CAMPUS is written as DBNQVT. How is LIBRARY written?', ['MJCSBSZ', 'MJCSBTZ', 'MJBSCZ', 'NKDTCTA'], 0, 'Each letter shifts +1 forward in the alphabet: L->M, I->J, B->C, R->S, A->B, R->S, Y->Z.'],
      ['Logical Reasoning', 'Medium', 'Pointing to a photograph, Arjun said, "She is the daughter of my grandfather\'s only son." How is she related to Arjun?', ['Cousin', 'Sister', 'Aunt', 'Mother'], 1, 'Grandfather\'s only son is Arjun\'s father; his daughter is Arjun\'s sister.'],
      ['Technical & CS', 'Easy', 'Which data structure gives O(1) average time complexity for key-value lookup?', ['Binary Search Tree', 'Linked List', 'Hash Table', 'Max Heap'], 2, 'Hash tables compute array index directly via hash function for O(1) average lookup.'],
      ['Technical & CS', 'Medium', 'What is the worst-case time complexity of Merge Sort on an array of n elements?', ['O(n)', 'O(n log n)', 'O(n²)', 'O(log n)'], 1, 'Merge sort always divides in half and merges in linear time => Θ(n log n) in all cases.'],
      ['Technical & CS', 'Medium', 'In SQL, which clause filters grouped aggregate rows after GROUP BY is applied?', ['WHERE', 'HAVING', 'ORDER BY', 'DISTINCT'], 1, 'WHERE filters individual rows before grouping; HAVING filters groups after GROUP BY.'],
      ['Technical & CS', 'Hard', 'Which HTTP status code specifically indicates the request succeeded and a new resource was created?', ['200 OK', '201 Created', '204 No Content', '302 Found'], 1, '201 Created confirms successful resource creation on POST requests.'],
      ['Verbal', 'Easy', 'Choose the word closest in meaning to "CONCISE":', ['Verbose', 'Succinct', 'Ambiguous', 'Redundant'], 1, 'Succinct means brief and clearly expressed, matching concise.'],
      ['Verbal', 'Medium', 'Identify the grammatically correct sentence:', ['Neither of the students have submitted.', 'Neither of the students has submitted.', 'Neither of the student has submitted.', 'Neither students has submitted.'], 1, '"Neither" takes a singular verb ("has") with a plural noun after "of the".'],
    ];
    for (const [topic, diff, text, opts, idx, exp] of questions) {
      insertQ.run(topic, diff, text, JSON.stringify(opts), idx, exp);
    }

    if (aarav) {
      const insertAtt = db.prepare(
        `INSERT INTO mock_test_attempts (user_id, student_name, roll_or_emp_id, topic_filter, total_questions, correct_answers, score_pct, time_taken_sec, attempted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      insertAtt.run(aarav.id, aarav.name, aarav.roll_or_emp_id, 'All Topics', 6, 5, 83.3, 215, new Date(Date.now() - 4 * 86400000).toISOString());
      insertAtt.run(aarav.id, aarav.name, aarav.roll_or_emp_id, 'Technical & CS', 4, 4, 100.0, 142, new Date(Date.now() - 2 * 86400000).toISOString());
    }
  }

  // Semester Syllabus Units (Previous = Semester 4, Current = Semester 5, Upcoming = Semester 6)
  const insertSyl = db.prepare(
    `INSERT INTO syllabus_units (department, semester, semester_term, subject_code, subject_name, faculty_name, unit_number, unit_title, topics, lecture_hours, status, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const sylCount = (db.prepare('SELECT COUNT(*) as c FROM syllabus_units').get() as { c: number }).c;
  if (sylCount === 0) {
    const currentUnits: Array<[string, string, string, string, string, string, number, string, string, number, string]> = [
      ['CSE', 'Semester 5', 'Current', 'CS501', 'Distributed Systems & Cloud Computing', 'Prof. Arjun Deshmukh', 1, 'System Models & Logical Clocks', 'Lamport timestamps, Vector clocks, Global snapshots, Chandy-Lamport', 9, 'Completed'],
      ['CSE', 'Semester 5', 'Current', 'CS501', 'Distributed Systems & Cloud Computing', 'Prof. Arjun Deshmukh', 2, 'Consensus & Replication', 'Raft leader election, Paxos overview, Quorum reads/writes', 10, 'Completed'],
      ['CSE', 'Semester 5', 'Current', 'CS501', 'Distributed Systems & Cloud Computing', 'Prof. Arjun Deshmukh', 3, 'Distributed Storage & Sharding', 'Consistent hashing, LSM trees, CAP theorem trade-offs', 9, 'In Progress'],
      ['CSE', 'Semester 5', 'Current', 'CS501', 'Distributed Systems & Cloud Computing', 'Prof. Arjun Deshmukh', 4, 'Microservices & Fault Tolerance', 'Circuit breakers, Idempotency, Event-driven queues', 8, 'Upcoming'],

      ['CSE', 'Semester 5', 'Current', 'CS502', 'Machine Learning & Neural Networks', 'Dr. Kavitha Subramanian', 1, 'Supervised Linear & Logistic Models', 'Gradient descent, Regularization (L1/L2), Precision-Recall', 9, 'Completed'],
      ['CSE', 'Semester 5', 'Current', 'CS502', 'Machine Learning & Neural Networks', 'Dr. Kavitha Subramanian', 2, 'Trees, Ensembles & SVMs', 'Decision trees, Gini impurity, Random Forests, Kernel trick', 10, 'Completed'],
      ['CSE', 'Semester 5', 'Current', 'CS502', 'Machine Learning & Neural Networks', 'Dr. Kavitha Subramanian', 3, 'Neural Networks & Backpropagation', 'Activations, BatchNorm, Adam optimizer, CNN architectures', 10, 'Completed'],
      ['CSE', 'Semester 5', 'Current', 'CS502', 'Machine Learning & Neural Networks', 'Dr. Kavitha Subramanian', 4, 'Unsupervised Clustering & Dimensionality', 'K-Means, DBSCAN, PCA, Evaluation silhouettes', 8, 'In Progress'],

      ['CSE', 'Semester 5', 'Current', 'CS503', 'Database Internals & Query Optimization', 'Prof. Arjun Deshmukh', 1, 'B+ Trees & Buffer Pool Management', 'Page layouts, Slotted pages, LRU/Clock eviction', 8, 'Completed'],
      ['CSE', 'Semester 5', 'Current', 'CS503', 'Database Internals & Query Optimization', 'Prof. Arjun Deshmukh', 2, 'Transactions & Concurrency Control', 'ACID, 2PL, Deadlock detection, MVCC snapshot isolation', 9, 'Completed'],
      ['CSE', 'Semester 5', 'Current', 'CS503', 'Database Internals & Query Optimization', 'Prof. Arjun Deshmukh', 3, 'Write-Ahead Logging & Recovery', 'ARIES recovery, Steal/No-Force, Checkpointing', 8, 'Upcoming'],

      ['CSE', 'Semester 5', 'Current', 'CS504', 'Compiler Design & Formal Languages', 'Dr. Kavitha Subramanian', 1, 'Lexical & Syntax Analysis', 'DFA minimization, LL(1) & LR(1) parsing tables', 9, 'Completed'],
      ['CSE', 'Semester 5', 'Current', 'CS504', 'Compiler Design & Formal Languages', 'Dr. Kavitha Subramanian', 2, 'Semantic Analysis & Intermediate Code', 'ASTs, Three-address code, Type checking', 9, 'In Progress'],
      ['CSE', 'Semester 5', 'Current', 'CS504', 'Compiler Design & Formal Languages', 'Dr. Kavitha Subramanian', 3, 'Code Optimization & Register Allocation', 'SSA form, Dead code elimination, Graph coloring', 8, 'Upcoming'],

      ['ECE', 'Semester 5', 'Current', 'EC501', 'Digital Signal Processing', 'Dr. Ramesh Iyengar', 1, 'Discrete Fourier Transform & FFT', 'Radix-2 DIT/DIF FFT, Circular convolution', 9, 'Completed'],
      ['ECE', 'Semester 5', 'Current', 'EC501', 'Digital Signal Processing', 'Dr. Ramesh Iyengar', 2, 'IIR & FIR Filter Design', 'Butterworth, Chebyshev, Windowing techniques', 10, 'In Progress'],
    ];
    for (const u of currentUnits) {
      insertSyl.run(...u, now);
    }
  }

  const prevCount = (db.prepare("SELECT COUNT(*) as c FROM syllabus_units WHERE semester_term = 'Previous'").get() as { c: number }).c;
  if (prevCount === 0) {
    const previousUnits: Array<[string, string, string, string, string, string, number, string, string, number, string]> = [
      ['CSE', 'Semester 4', 'Previous', 'CS401', 'Operating Systems & Kernel Architecture', 'Prof. Arjun Deshmukh', 1, 'Process Scheduling & Threads', 'CPU scheduling, Multithreading models, Context switching', 9, 'Completed'],
      ['CSE', 'Semester 4', 'Previous', 'CS401', 'Operating Systems & Kernel Architecture', 'Prof. Arjun Deshmukh', 2, 'Memory Management & Virtual Memory', 'Paging, TLB, Page replacement algorithms, Thrashing', 10, 'Completed'],
      ['CSE', 'Semester 4', 'Previous', 'CS401', 'Operating Systems & Kernel Architecture', 'Prof. Arjun Deshmukh', 3, 'Synchronization & File Systems', 'Mutexes, Semaphores, Deadlock avoidance, Ext4 inodes', 9, 'Completed'],

      ['CSE', 'Semester 4', 'Previous', 'CS402', 'Computer Networks & TCP/IP', 'Dr. Kavitha Subramanian', 1, 'Data Link & MAC Protocols', 'Framing, Ethernet, Switching, Error detection CRC', 8, 'Completed'],
      ['CSE', 'Semester 4', 'Previous', 'CS402', 'Computer Networks & TCP/IP', 'Dr. Kavitha Subramanian', 2, 'Network Layer & Routing', 'IPv4/IPv6 addressing, OSPF, BGP, Subnetting', 10, 'Completed'],
      ['CSE', 'Semester 4', 'Previous', 'CS402', 'Computer Networks & TCP/IP', 'Dr. Kavitha Subramanian', 3, 'Transport & Application Protocols', 'TCP congestion control, TLS handshake, HTTP/2 & DNS', 9, 'Completed'],

      ['ECE', 'Semester 4', 'Previous', 'EC401', 'Microprocessors & Embedded Systems', 'Dr. Ramesh Iyengar', 1, 'ARM Cortex-M Architecture', 'Registers, Instruction pipeline, Memory-mapped I/O', 9, 'Completed'],
      ['ECE', 'Semester 4', 'Previous', 'EC401', 'Microprocessors & Embedded Systems', 'Dr. Ramesh Iyengar', 2, 'Interrupts, Timers & Serial Buses', 'NVIC, PWM, UART, SPI, I2C peripheral interfacing', 10, 'Completed'],
    ];
    for (const u of previousUnits) {
      insertSyl.run(...u, now);
    }
  }

  const upcomingCount = (db.prepare("SELECT COUNT(*) as c FROM syllabus_units WHERE semester_term = 'Upcoming'").get() as { c: number }).c;
  if (upcomingCount === 0) {
    const upcomingUnits: Array<[string, string, string, string, string, string, number, string, string, number, string]> = [
      ['CSE', 'Semester 6', 'Upcoming', 'CS601', 'Cloud Security & Cryptography', 'Dr. Kavitha Subramanian', 1, 'Symmetric & Public-Key Cryptography', 'AES-GCM, RSA, Elliptic Curve Cryptography, Key exchange', 9, 'Upcoming'],
      ['CSE', 'Semester 6', 'Upcoming', 'CS601', 'Cloud Security & Cryptography', 'Dr. Kavitha Subramanian', 2, 'Zero-Trust IAM & Web Security', 'OAuth 2.0, OIDC, JWT verification, RBAC policies', 9, 'Upcoming'],
      ['CSE', 'Semester 6', 'Upcoming', 'CS601', 'Cloud Security & Cryptography', 'Dr. Kavitha Subramanian', 3, 'Container & Kubernetes Hardening', 'Supply chain signing, Network policies, Secret rotation', 8, 'Upcoming'],

      ['CSE', 'Semester 6', 'Upcoming', 'CS602', 'Generative AI & Natural Language Systems', 'Prof. Arjun Deshmukh', 1, 'Transformers & Attention Mechanisms', 'Self-attention, Positional encodings, Tokenization', 10, 'Upcoming'],
      ['CSE', 'Semester 6', 'Upcoming', 'CS602', 'Generative AI & Natural Language Systems', 'Prof. Arjun Deshmukh', 2, 'Retrieval-Augmented Generation & Agents', 'Vector indexing, Chunking, Tool calling, Guardrails', 9, 'Upcoming'],

      ['ECE', 'Semester 6', 'Upcoming', 'EC601', 'VLSI Design & System-on-Chip', 'Dr. Ramesh Iyengar', 1, 'CMOS Logic & Timing Closure', 'Static timing analysis, Clock skew, Low-power synthesis', 9, 'Upcoming'],
      ['ECE', 'Semester 6', 'Upcoming', 'EC601', 'VLSI Design & System-on-Chip', 'Dr. Ramesh Iyengar', 2, 'FPGA Prototyping & SoC Buses', 'AXI4 interconnect, RTL verification, Hardware-software co-design', 10, 'Upcoming'],
    ];
    for (const u of upcomingUnits) {
      insertSyl.run(...u, now);
    }
  }

  const notesCount = (db.prepare('SELECT COUNT(*) as c FROM syllabus_notes').get() as { c: number }).c;
  if (notesCount === 0) {
    const cseFaculty = db
      .prepare("SELECT id, name FROM users WHERE role = 'faculty' AND department = 'CSE' ORDER BY id ASC LIMIT 1")
      .get() as { id: number; name: string } | undefined;
    const eceFaculty = db
      .prepare("SELECT id, name FROM users WHERE role = 'faculty' AND department = 'ECE' ORDER BY id ASC LIMIT 1")
      .get() as { id: number; name: string } | undefined;

    const insertNote = db.prepare(
      `INSERT INTO syllabus_notes (department, semester, semester_term, subject_code, subject_name, unit_number, title, content, file_name, file_data_url, faculty_id, faculty_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)`
    );

    const facId = cseFaculty?.id ?? 4;
    const facName = cseFaculty?.name ?? 'Prof. Arjun Deshmukh';

    const starterNotes: Array<[string, string, string, string, string, number | null, string, string, number, string]> = [
      [
        'CSE',
        'Semester 5',
        'Current',
        'CS501',
        'Distributed Systems & Cloud Computing',
        1,
        'Vector Clocks & Lamport Timestamps — Lecture Summary',
        '1. Logical Clocks: Lamport timestamps guarantee causal ordering (A -> B => L(A) < L(B)), though the converse does not hold.\n2. Vector Clocks: Each node maintains an N-element array V_i. Comparing V(a) and V(b) detects both causality and concurrent events.\n3. Chandy-Lamport Global Snapshot: Uses marker messages along FIFO channels to record consistent cuts without halting distributed processes.',
        facId,
        facName,
      ],
      [
        'CSE',
        'Semester 5',
        'Current',
        'CS501',
        'Distributed Systems & Cloud Computing',
        2,
        'Raft Leader Election & Log Replication Cheat Sheet',
        '• States: Follower, Candidate, Leader.\n• Safety Property: Only candidates with an up-to-date log (last log term, then last log index) can win election.\n• Commit Rule: A leader commits an entry from its current term once replicated on a majority quorum of followers.',
        facId,
        facName,
      ],
      [
        'CSE',
        'Semester 5',
        'Current',
        'CS503',
        'Database Internals & Query Optimization',
        2,
        'MVCC Snapshot Isolation & Two-Phase Locking Notes',
        '1. Strict 2PL holds all exclusive locks until transaction commit/abort, avoiding cascading rollbacks.\n2. MVCC creates row versions tagged with xmin/xmax transaction IDs so readers never block writers and writers never block readers.\n3. Write Skew anomaly can still occur under Snapshot Isolation unless Serializable Snapshot Isolation (SSI) is enforced.',
        facId,
        facName,
      ],
      [
        'ECE',
        'Semester 5',
        'Current',
        'EC501',
        'Digital Signal Processing',
        1,
        'Radix-2 Cooley-Tukey FFT Butterfly Derivation',
        '• Complexity drops from O(N^2) in direct DFT to O(N log2 N) via divide-and-conquer splitting into even and odd indexed subsequences.\n• Key twiddle factor symmetry: W_N^(k + N/2) = -W_N^k.\n• Remember bit-reversal permutation order at the input stage for Decimation-in-Time (DIT) FFT.',
        eceFaculty?.id ?? facId,
        eceFaculty?.name ?? 'Dr. Ramesh Iyengar',
      ],
    ];

    for (const n of starterNotes) {
      insertNote.run(...n, now);
    }
  }

  const gpLogCount = (db.prepare('SELECT COUNT(*) as c FROM gate_pass_tracking_logs').get() as { c: number }).c;
  if (gpLogCount === 0) {
    const passesToLog = db
      .prepare("SELECT id, student_name, status, actual_exit_time, actual_return_time, exit_lat, exit_lng, return_lat, return_lng, verified_by FROM gate_passes WHERE status IN ('Exited', 'Checked In', 'Returned', 'Late Return')")
      .all() as Array<{
      id: number;
      student_name: string;
      status: string;
      actual_exit_time: string | null;
      actual_return_time: string | null;
      exit_lat: number | null;
      exit_lng: number | null;
      return_lat: number | null;
      return_lng: number | null;
      verified_by: string | null;
    }>;
    const insertGpLog = db.prepare(
      `INSERT INTO gate_pass_tracking_logs (gate_pass_id, event_type, lat, lng, distance_meters, within_campus, note, recorded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const p of passesToLog) {
      insertGpLog.run(
        p.id,
        p.status === 'Checked In' ? 'qr_entry' : 'qr_exit',
        p.exit_lat ?? 12.9716,
        p.exit_lng ?? 80.2431,
        15,
        1,
        p.status === 'Checked In'
          ? `Gate entry QR verified at ${p.actual_exit_time || 'gate'}`
          : `Campus gate exit recorded at ${p.actual_exit_time || 'departure'}`,
        p.verified_by || 'Main Gate Security',
        now
      );
      if (p.actual_return_time) {
        insertGpLog.run(
          p.id,
          'qr_return',
          p.return_lat ?? 12.9716,
          p.return_lng ?? 80.2431,
          10,
          1,
          `Campus return verified at ${p.actual_return_time} (${p.status})`,
          p.verified_by || 'Main Gate Security',
          now
        );
      }
    }
  }

  const extRegCount = (db.prepare('SELECT COUNT(*) as c FROM event_registrations WHERE COALESCE(is_external, 0) = 1').get() as { c: number }).c;
  if (extRegCount === 0) {
    const firstApprovedEvt = db.prepare("SELECT id FROM events WHERE status = 'Approved' ORDER BY id ASC LIMIT 1").get() as { id: number } | undefined;
    if (firstApprovedEvt) {
      db.prepare(
        `INSERT OR IGNORE INTO event_registrations (event_id, user_id, participant_name, team_name, department, registration_qr, checked_in, checked_in_at, certificate_code, is_external, external_college, external_roll_id, created_at)
         VALUES (?, 0, 'Karthik Subramanian', 'NIT-Coders', 'CSE (External)', 'VC-REG-EXT-EVT1A', 1, ?, 'CERT-VC-2026-EXT1', 1, 'NIT Trichy', 'NITT-24CS089', ?)`
      ).run(firstApprovedEvt.id, now, now);
    }
  }
}

