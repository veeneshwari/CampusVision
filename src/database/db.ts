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
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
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
      verified_by TEXT,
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
  `);

  const userCountRow = db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number };
  if (userCountRow.c === 0) {
    seedInitialData();
  }
  syncPrimaryRoleCredentials();
  retrainMLFromDatabase();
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

  // Latecomer Records
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const insertLate = db.prepare(
    `INSERT INTO latecomers (user_id, person_name, role_type, department, arrival_time, minutes_late, id_card_collected, id_card_returned, reason, date, logged_by, repeat_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertLate.run(9, 'Diya Menon', 'student', 'CSE', '09:28', 28, 1, 0, 'Suburban metro delay near Tambaram', today, 'Inspector Rajesh Nair', 4);
  insertLate.run(11, 'Sneha Patel', 'student', 'CSE', '09:37', 37, 1, 0, 'Bus breakdown on Outer Ring Road', today, 'Inspector Rajesh Nair', 5);
  insertLate.run(5, 'Aarav Sharma', 'student', 'CSE', '09:14', 14, 1, 1, 'Traffic congestion at main junction', today, 'Inspector Rajesh Nair', 1);
  insertLate.run(10, 'Rohan Kulkarni', 'student', 'ECE', '09:19', 19, 1, 1, 'Rain delay', yesterday, 'Inspector Rajesh Nair', 2);
  insertLate.run(9, 'Diya Menon', 'student', 'CSE', '09:32', 32, 1, 1, 'Overslept morning alarm', yesterday, 'Meenakshi Sundaram', 3);
  insertLate.run(11, 'Sneha Patel', 'student', 'CSE', '09:42', 42, 1, 1, 'Two-wheeler puncture', yesterday, 'Meenakshi Sundaram', 4);

  // Hall Bookings
  const nextWeek = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const insertBooking = db.prepare(
    `INSERT INTO hall_bookings (room_id, room_code, requested_by_id, requested_by_name, department, purpose, booking_date, start_time, end_time, expected_attendees, status, reviewed_by, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertBooking.run(4, 'SEM-HALL-A', 4, 'Prof. Arjun Deshmukh', 'CSE', 'Distributed Systems Guest Lecture by Cloud Architect', nextWeek, '14:00', '16:30', 140, 'Pending', null, 'Requires dual wireless lapel mics', now);
  insertBooking.run(5, 'MAIN-AUDI', 8, 'Ananya Krishnan', 'CSE', 'National AI & Robotics Engineering Symposium 2026', nextWeek, '09:30', '17:00', 420, 'Approved', 'Meenakshi Sundaram', 'Full AV & livestream setup confirmed', now);
  insertBooking.run(9, 'MBA-401', 3, 'Dr. Kavitha Subramanian', 'CSE', 'Department Industry Advisory Board Review', today, '15:00', '17:00', 45, 'HOD Approved', 'Dr. Kavitha Subramanian', 'Awaiting final campus admin sign-off', now);

  // Gate Passes (Geo-fenced QR)
  const insertPass = db.prepare(
    `INSERT INTO gate_passes (user_id, student_name, department, pass_type, reason, departure_time, expected_return, actual_exit_time, actual_return_time, qr_token, status, exit_lat, exit_lng, return_lat, return_lng, geofence_verified, verified_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertPass.run(5, 'Aarav Sharma', 'CSE', 'Day Out', 'Bank KYC verification & academic textbook pickup', '13:30', '17:30', null, null, 'VC-GP-2026-8841A', 'Approved', null, null, null, null, 0, 'Dr. Kavitha Subramanian', now);
  insertPass.run(9, 'Diya Menon', 'CSE', 'Medical', 'Dental clinic appointment at Apollo City Center', '10:30', '14:00', '10:35', null, 'VC-GP-2026-8842B', 'Exited', 12.9718, 80.2432, null, null, 1, 'Inspector Rajesh Nair', now);
  insertPass.run(10, 'Rohan Kulkarni', 'ECE', 'Official', 'IEEE Robotics Component Procurement', '11:00', '15:00', '11:05', '15:42', 'VC-GP-2026-8843C', 'Late Return', 12.9717, 80.2430, 12.9719, 80.2431, 1, 'Inspector Rajesh Nair', now);
  insertPass.run(11, 'Sneha Patel', 'CSE', 'Home Visit', 'Family function weekend travel', '16:00', '20:00', null, null, 'VC-GP-2026-8844D', 'Pending', null, null, null, null, 0, null, now);

  // Events
  const eventDate1 = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const eventDate2 = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const eventDate3 = new Date(Date.now() - 4 * 86400000).toISOString().slice(0, 10);
  const insertEvent = db.prepare(
    `INSERT INTO events (title, category, department, description, event_date, start_time, end_time, venue_room, coordinator_id, coordinator_name, max_participants, registration_type, status, attendance_qr_secret, banner_url, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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

  // Complaints (with ML triage predictions + generated photos)
  const insertComp = db.prepare(
    `INSERT INTO complaints (reporter_id, reporter_name, department, category, location_room, title, description, priority, ml_predicted_priority, ml_confidence, photo_url, completion_photo_url, assigned_to_id, assigned_to_name, status, resolution_remarks, created_at, resolved_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertComp.run(
    4,
    'Prof. Arjun Deshmukh',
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
    'Drain pan line unclogged; inspecting evaporator coil insulation.',
    now,
    null
  );
  insertComp.run(
    5,
    'Aarav Sharma',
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
    null,
    now,
    null
  );
  insertComp.run(
    3,
    'Dr. Kavitha Subramanian',
    'CSE',
    'Electrical',
    'CSE-201',
    'Main circuit breaker sparking on lab feeder line',
    'Intermittent sparks and burning odor noticed when heavy UPS rack turns on.',
    'Critical',
    'Critical',
    96.2,
    null,
    null,
    7,
    'Suresh Babu M.',
    'Open',
    null,
    now,
    null
  );
  insertComp.run(
    10,
    'Rohan Kulkarni',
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
  insertNotif.run('student', 5, 'Gate Pass Approved', 'Your Day Out gate pass VC-GP-2026-8841A is approved. QR pass ready for Main Gate scan.', 'Gate Pass', now);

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
  insertSet.run('latecomer_cutoff_time', '09:00', now);
  insertSet.run('ml_auto_triage', 'true', now);
}
