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
  | 'users_depts'
  | 'reports_audit'
  | 'architecture'
  | 'settings';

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
  arrival_time: string;
  minutes_late: number;
  id_card_collected: number;
  id_card_returned: number;
  reason: string;
  date: string;
  logged_by: string;
  repeat_count: number;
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
  department: string;
  pass_type: 'Day Out' | 'Home Visit' | 'Medical' | 'Official';
  reason: string;
  departure_time: string;
  expected_return: string;
  actual_exit_time: string | null;
  actual_return_time: string | null;
  qr_token: string;
  qr_data_url?: string;
  status: 'Pending' | 'Approved' | 'Rejected' | 'Exited' | 'Returned' | 'Late Return';
  exit_lat: number | null;
  exit_lng: number | null;
  return_lat: number | null;
  return_lng: number | null;
  geofence_verified: number;
  verified_by: string | null;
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
  status: 'Draft' | 'Pending HOD' | 'Pending Admin' | 'Approved' | 'Rejected' | 'Completed';
  attendance_qr_secret: string;
  attendance_qr_url?: string;
  banner_url: string;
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
