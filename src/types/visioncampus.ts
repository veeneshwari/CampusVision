export type UserRole =
  | 'super_admin'
  | 'campus_admin'
  | 'hod'
  | 'faculty'
  | 'student'
  | 'security'
  | 'maintenance'
  | 'event_coordinator';

export const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: 'Super Admin',
  campus_admin: 'Campus Administrator',
  hod: 'Head of Department (HOD)',
  faculty: 'Faculty / Staff',
  student: 'Student',
  security: 'Security Personnel',
  maintenance: 'Maintenance Staff',
  event_coordinator: 'Event Coordinator',
};

export type ModuleKey =
  | 'overview'
  | 'latecomers'
  | 'classrooms'
  | 'bookings'
  | 'gate_passes'
  | 'events'
  | 'complaints'
  | 'library'
  | 'canteen'
  | 'exam_results'
  | 'syllabus'
  | 'users_depts';

export interface UserProfile {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  department: string;
  roll_or_emp_id: string;
  phone: string;
  semester_or_designation: string;
  attendance_pct: number;
  gpa: number;
  status: 'active' | 'inactive';
  wallet_balance?: number;
  created_at: string;
}

export interface Department {
  id: number;
  code: string;
  name: string;
  hod_user_id: number | null;
  hod_name?: string;
  building: string;
  student_count: number;
  faculty_count: number;
}

export interface LatecomerRecord {
  id: number;
  user_id: number | null;
  person_name: string;
  role_type: 'student' | 'staff';
  department: string;
  shift?: 'Shift 1' | 'Shift 2';
  arrival_time: string;
  minutes_late: number;
  id_card_collected: number;
  id_card_returned: number;
  reason: string;
  date: string;
  logged_by: string;
  repeat_count: number;
  monthly_late_count?: number;
  leave_penalty_applied?: number;
  leave_days_deducted?: number;
  entry_mode?: 'scanned' | 'manual';
  scanned_id_code?: string | null;
  roll_or_emp_id?: string | null;
  ml_risk_score?: number;
  ml_risk_tier?: 'Low' | 'Moderate' | 'High';
}

export interface Classroom {
  id: number;
  room_code: string;
  building: string;
  floor: string;
  room_type: 'Classroom' | 'Laboratory' | 'Seminar Hall' | 'Auditorium';
  capacity: number;
  facilities: string;
  department: string;
  status: 'Available' | 'Occupied' | 'Maintenance';
  current_schedule: string;
}

export interface HallBooking {
  id: number;
  room_id: number;
  room_code: string;
  requested_by_id: number;
  requested_by_name: string;
  department: string;
  purpose: string;
  booking_date: string;
  start_time: string;
  end_time: string;
  expected_attendees: number;
  status: 'Pending' | 'HOD Approved' | 'Approved' | 'Rejected' | 'Cancelled';
  reviewed_by: string | null;
  notes: string;
  created_at: string;
}

export interface GatePass {
  id: number;
  user_id: number;
  student_name: string;
  roll_or_emp_id?: string;
  phone?: string;
  department: string;
  pass_type: 'Medical' | 'Official' | 'Inter-College' | 'External Event Visitor';
  reason: string;
  pass_date?: string;
  destination?: string | null;
  tracking_mode?: 'id_card' | 'geofence';
  timer_minutes?: number;
  timer_started_at?: string | null;
  timer_expires_at?: string | null;
  home_exit_at?: string | null;
  home_return_at?: string | null;
  departure_time: string;
  expected_return: string;
  actual_exit_time: string | null;
  actual_return_time: string | null;
  qr_token: string;
  qr_data_url?: string;
  status:
    | 'Pending'
    | 'Pending Faculty'
    | 'Pending HOD'
    | 'Pending Campus Admin'
    | 'Approved'
    | 'Rejected'
    | 'Exited'
    | 'Checked In'
    | 'Returned'
    | 'Late Return';
  exit_lat: number | null;
  exit_lng: number | null;
  return_lat: number | null;
  return_lng: number | null;
  geofence_verified: number;
  verified_by: string | null;
  faculty_verified_by?: string | null;
  hod_verified_by?: string | null;
  student_verified?: number;
  student_verification_note?: string | null;
  pre_day_verified?: number;
  auto_tracked?: number;
  event_id?: number | null;
  event_title?: string | null;
  is_external_visitor?: number;
  external_college?: string | null;
  visitor_roll_id?: string | null;
  tracking_logs?: GatePassTrackingLog[];
  created_at: string;
}

export interface GatePassTrackingLog {
  id: number;
  gate_pass_id: number;
  event_type: 'qr_exit' | 'qr_return' | 'qr_entry' | 'geofence_exit' | 'geofence_return' | 'gps_ping' | 'auto_tracker';
  lat: number | null;
  lng: number | null;
  distance_meters: number | null;
  within_campus: number;
  note: string;
  recorded_by: string;
  created_at: string;
}

export interface CampusEvent {
  id: number;
  title: string;
  category: 'Technical' | 'Cultural' | 'Workshop' | 'Sports' | 'Seminar';
  department: string;
  description: string;
  event_date: string;
  start_time: string;
  end_time: string;
  venue_room: string;
  coordinator_id: number;
  coordinator_name: string;
  max_participants: number;
  registration_type: 'Individual' | 'Team' | 'Both';
  status: 'Draft' | 'Pending HOD' | 'Pending Coordinator' | 'Pending Admin' | 'Approved' | 'Rejected' | 'Completed';
  attendance_qr_secret: string;
  attendance_qr_url?: string;
  banner_url: string;
  requested_by_role?: string | null;
  hod_approved_by?: string | null;
  coordinator_allotted_by?: string | null;
  admin_approved_by?: string | null;
  room_allotment_notes?: string | null;
  registered_count?: number;
  checked_in_count?: number;
  ml_predicted_turnout?: number;
  created_at: string;
}

export interface EventRegistration {
  id: number;
  event_id: number;
  event_title?: string;
  user_id: number;
  participant_name: string;
  team_name: string;
  department: string;
  registration_qr: string;
  qr_data_url?: string;
  checked_in: number;
  checked_in_at: string | null;
  feedback_rating: number | null;
  feedback_comment: string | null;
  certificate_code: string | null;
  is_external?: number;
  external_college?: string | null;
  external_roll_id?: string | null;
  created_at: string;
}

export interface Complaint {
  id: number;
  reporter_id: number;
  reporter_name: string;
  department: string;
  category: 'Electrical' | 'Plumbing' | 'IT & Network' | 'HVAC / AC' | 'Furniture' | 'Civil / Infrastructure';
  location_room: string;
  title: string;
  description: string;
  priority: 'Low' | 'Medium' | 'High' | 'Critical';
  ml_predicted_priority: 'Low' | 'Medium' | 'High' | 'Critical';
  ml_confidence: number;
  ml_est_hours?: number;
  photo_url: string | null;
  completion_photo_url: string | null;
  assigned_to_id: number | null;
  assigned_to_name: string | null;
  status: 'Open' | 'Assigned' | 'In Progress' | 'Resolved' | 'Closed';
  resolution_remarks: string | null;
  reporter_role?: string | null;
  routed_stage?: 'hod' | 'campus_admin' | 'maintenance';
  forwarded_by_name?: string | null;
  forwarded_by_role?: string | null;
  forwarded_at?: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface CampusNotification {
  id: number;
  target_role: string;
  target_user_id: number | null;
  title: string;
  message: string;
  category: string;
  is_read: number;
  created_at: string;
}

export interface AuditLog {
  id: number;
  actor_id: number | null;
  actor_name: string;
  actor_role: string;
  action: string;
  module: string;
  target_id: string;
  details: string;
  created_at: string;
}

export interface MLModelSummary {
  model_name: string;
  algorithm: string;
  dataset_size: number;
  accuracy_or_r2: number;
  metric_label: string;
  metrics: Record<string, unknown>;
  last_trained_at: string;
}

export interface AppSettings {
  campus_name: string;
  geofence_lat: number;
  geofence_lng: number;
  geofence_radius_m: number;
  latecomer_cutoff_time: string;
  ml_auto_triage: boolean;
}

export interface HallTicketSubject {
  subject_code: string;
  subject_name: string;
  exam_date: string;
  session_time: string;
  room_code: string;
  seat_number: string;
}

export interface HallTicket {
  id: number;
  user_id: number;
  student_name: string;
  roll_or_emp_id: string;
  department: string;
  semester: string;
  exam_session: string;
  exam_center: string;
  hall_room: string;
  seat_number: string;
  attendance_pct: number;
  eligible: number;
  status: 'Issued' | 'Held';
  qr_token: string;
  qr_data_url?: string;
  subjects: HallTicketSubject[];
  issued_by: string;
  created_at: string;
}

export interface LibraryBook {
  id: number;
  isbn: string;
  title: string;
  author: string;
  category: 'Computer Science' | 'Electronics' | 'Mathematics' | 'Management' | 'Reference';
  shelf_location: string;
  total_copies: number;
  available_copies: number;
  published_year: number;
}

export interface LibraryIssue {
  id: number;
  book_id: number;
  book_title: string;
  isbn: string;
  user_id: number;
  borrower_name: string;
  roll_or_emp_id: string;
  department: string;
  issued_date: string;
  due_date: string;
  returned_date: string | null;
  status: 'Issued' | 'Returned' | 'Overdue';
  issued_by: string;
}

export interface CanteenMenuItem {
  id: number;
  name: string;
  category: 'Breakfast' | 'Meals' | 'Snacks' | 'Beverages';
  price: number;
  prep_minutes: number;
  is_veg: number;
  available: number;
  description: string;
}

export interface CanteenOrderItem {
  menu_item_id: number;
  name: string;
  price: number;
  quantity: number;
}

export interface CanteenOrder {
  id: number;
  user_id: number;
  customer_name: string;
  roll_or_emp_id: string;
  department: string;
  pickup_token: string;
  items: CanteenOrderItem[];
  total_amount: number;
  payment_method: 'Campus Wallet' | 'UPI';
  status: 'Placed' | 'Preparing' | 'Ready' | 'Picked Up' | 'Cancelled';
  created_at: string;
}

export interface WalletTransaction {
  id: number;
  user_id: number;
  tx_type: 'debit' | 'refund' | 'order_cancel_refund';
  amount: number;
  balance_after: number;
  reference: string;
  description: string;
  created_at: string;
}

export interface ExamResult {
  id: number;
  user_id: number;
  student_name: string;
  roll_or_emp_id: string;
  department: string;
  semester: string;
  subject_code: string;
  subject_name: string;
  credits: number;
  internal_marks: number;
  external_marks: number;
  total_marks: number;
  grade: 'O' | 'A+' | 'A' | 'B+' | 'B' | 'C' | 'F' | 'INT';
  grade_points: number;
  status: 'Pass' | 'Backlog' | 'Internal Only';
  marks_stage?: 'internal_only' | 'final';
  published_by: string;
  published_at: string;
}

export interface FeeRecord {
  id: number;
  user_id: number;
  student_name: string;
  roll_or_emp_id: string;
  department: string;
  semester: string;
  fee_category: 'Tuition Fee' | 'Exam & Lab Fee' | 'Hostel & Transport' | 'Library & Misc';
  description: string;
  amount: number;
  due_date: string;
  status: 'Pending' | 'Paid' | 'Overdue';
  payment_method: string | null;
  receipt_no: string | null;
  paid_at: string | null;
  created_at: string;
}

export interface FeedbackEntry {
  id: number;
  user_id: number;
  author_name: string;
  author_role: string;
  department: string;
  category: 'Course & Faculty' | 'Labs & Infrastructure' | 'Canteen & Hostel' | 'Library & Portal';
  subject_or_area: string;
  rating: number;
  comments: string;
  is_anonymous: number;
  status: 'Open' | 'Reviewed' | 'Action Taken';
  admin_response: string | null;
  created_at: string;
}

export interface AcademicCalendarDay {
  id: number;
  event_date: string;
  title: string;
  day_type: 'Working Day' | 'Holiday' | 'Exam Day' | 'Campus Event';
  department: string;
  notes: string;
  created_by: string;
  created_at: string;
}

export interface PlacementDrive {
  id: number;
  company_name: string;
  role_title: string;
  ctc_lpa: string;
  min_cgpa: number;
  max_backlogs: number;
  drive_date: string;
  location_mode: 'On-Campus' | 'Virtual' | 'Hybrid';
  eligible_depts: string;
  status: 'Open' | 'Closed' | 'Completed';
  created_at: string;
}

export interface PlacementApplication {
  id: number;
  drive_id: number;
  user_id: number;
  student_name: string;
  roll_or_emp_id: string;
  department: string;
  cgpa: number;
  status: 'Applied' | 'Shortlisted' | 'Selected';
  applied_at: string;
}

export interface TrainingTask {
  id: number;
  title: string;
  track: 'Aptitude' | 'DSA & Coding' | 'System Design' | 'Soft Skills & HR' | 'Homework';
  description: string;
  due_date: string;
  points: number;
  target_department: string;
  created_by: string;
  created_at: string;
}

export interface TrainingSubmission {
  id: number;
  task_id: number;
  user_id: number;
  student_name: string;
  submission_note: string;
  status: 'Completed' | 'Reviewed';
  submitted_at: string;
}

export interface AptitudeQuestion {
  id: number;
  topic: 'Quantitative' | 'Logical Reasoning' | 'Verbal' | 'Technical & CS';
  difficulty: 'Easy' | 'Medium' | 'Hard';
  question_text: string;
  options: string[];
  correct_index?: number;
  explanation?: string;
}

export interface MockTestAttempt {
  id: number;
  user_id: number;
  student_name: string;
  roll_or_emp_id: string;
  topic_filter: string;
  total_questions: number;
  correct_answers: number;
  score_pct: number;
  time_taken_sec: number;
  attempted_at: string;
}

export interface SyllabusUnit {
  id: number;
  department: string;
  semester: string;
  semester_term?: 'Previous' | 'Current' | 'Upcoming';
  subject_code: string;
  subject_name: string;
  faculty_name: string;
  unit_number: number;
  unit_title: string;
  topics: string;
  lecture_hours: number;
  status: 'Completed' | 'In Progress' | 'Upcoming';
  updated_at: string;
}

export interface SyllabusNote {
  id: number;
  department: string;
  semester: string;
  semester_term: 'Previous' | 'Current' | 'Upcoming';
  subject_code: string;
  subject_name: string;
  unit_number: number | null;
  title: string;
  content: string;
  file_name: string | null;
  file_data_url: string | null;
  faculty_id: number;
  faculty_name: string;
  created_at: string;
}


