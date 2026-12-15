import React from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock,
  DoorOpen,
  FileCheck,
  Shield,
  Users,
  Wrench,
} from 'lucide-react';
import {
  ROLE_LABELS,
  type CampusEvent,
  type CampusNotification,
  type Classroom,
  type Complaint,
  type ExamResult,
  type GatePass,
  type HallBooking,
  type LatecomerRecord,
  type ModuleKey,
  type SyllabusUnit,
  type UserProfile,
} from '../../types/visioncampus.ts';
import {
  DonutBreakdownChart,
  TrendLineChart,
  VerticalBarChart,
  type BarDatum,
  type DonutSegment,
} from './DashboardCharts.tsx';
import { LatecomerModule } from './modules/LatecomerModule.tsx';

interface OverviewProps {
  user: UserProfile;
  stats: {
    totalStudents: number;
    totalStaff: number;
    totalDepts: number;
    activePasses: number;
    openComplaints: number;
    todayLatecomers: number;
    upcomingEvents: number;
    pendingBookings: number;
  };
  notifications: CampusNotification[];
  latecomers: LatecomerRecord[];
  classrooms: Classroom[];
  bookings: HallBooking[];
  gatePasses: GatePass[];
  events: CampusEvent[];
  complaints: Complaint[];
  usersList: UserProfile[];
  libraryBooksCount?: number;
  canteenMenuCount?: number;
  examResultsCount?: number;
  examResults?: ExamResult[];
  syllabusUnits?: SyllabusUnit[];
  onNavigate: (mod: ModuleKey) => void;
  onRefresh?: () => void;
  onMarkNotificationRead: (id: number) => void;
}

export const OverviewWorkspace: React.FC<OverviewProps> = ({
  user,
  stats,
  notifications,
  latecomers,
  classrooms,
  bookings,
  gatePasses,
  events,
  complaints,
  usersList,
  libraryBooksCount = 0,
  canteenMenuCount = 0,
  examResultsCount = 0,
  examResults = [],
  syllabusUnits = [],
  onNavigate,
  onRefresh,
  onMarkNotificationRead,
}) => {
  const deptStudents = usersList.filter((u) => u.role === 'student' && (user.role !== 'hod' || u.department === user.department));
  const deptFaculty = usersList.filter((u) => u.role === 'faculty' && (user.role !== 'hod' || u.department === user.department));
  const pendingApprovalsBookings = bookings.filter((b) => b.status === 'Pending' || b.status === 'HOD Approved');
  const pendingPasses = gatePasses.filter((g) =>
    ['Pending', 'Pending Faculty', 'Pending HOD', 'Pending Campus Admin', 'Exited', 'Checked In', 'Late Return'].includes(g.status)
  );
  const activeComplaints = complaints.filter((c) => c.status !== 'Resolved' && c.status !== 'Closed');
  const repeatLatecomers = latecomers.filter((l) => (l.ml_risk_score ?? 0) >= 60 || l.repeat_count >= 3);
  const scannedLatecomersCount = latecomers.filter((l) => l.entry_mode === 'scanned').length;
  const manualLatecomersCount = latecomers.length - scannedLatecomersCount;

  const roleSummaryMap: Record<string, { headline: string; subtitle: string; primaryAction: { label: string; target: ModuleKey } }> = {
    super_admin: {
      headline: 'University Administration Overview',
      subtitle: 'Complete institutional oversight across departments, staff and student accounts, campus facilities, and daily operations.',
      primaryAction: { label: 'Manage Users & Departments', target: 'users_depts' },
    },
    campus_admin: {
      headline: 'Daily Campus Operations Desk',
      subtitle: 'Coordinate morning attendance logs, seminar hall reservations, gate passes, maintenance dispatches, and event approvals.',
      primaryAction: { label: 'Review Hall Bookings', target: 'bookings' },
    },
    hod: {
      headline: `${user.department} Department Workspace`,
      subtitle: 'Follow student attendance standing, faculty schedules, department latecomers, room reservations, and lab maintenance.',
      primaryAction: { label: 'Review Latecomer Report', target: 'latecomers' },
    },
    faculty: {
      headline: 'Faculty & Teaching Staff Portal',
      subtitle: 'Book seminar halls through HOD & Campus Admin, submit facility requests, publish internal marks, and follow department events.',
      primaryAction: { label: 'Book Seminar Hall', target: 'bookings' },
    },
    student: {
      headline: `Good day, ${user.name}`,
      subtitle: `${user.roll_or_emp_id} · ${user.department} · ${user.semester_or_designation} · Attendance ${user.attendance_pct}% · GPA ${user.gpa}`,
      primaryAction: { label: 'Apply for Gate Pass', target: 'gate_passes' },
    },
    security: {
      headline: 'Main Gate & Entry Log Desk',
      subtitle: 'Verify student and staff QR gate passes, check campus perimeter bounds, and manage confiscated ID cards.',
      primaryAction: { label: 'Open Gate Pass Scanner', target: 'gate_passes' },
    },
    maintenance: {
      headline: 'Facilities & Repair Work Queue',
      subtitle: 'Review assigned maintenance tickets by urgency, record repair notes, and upload completion photos.',
      primaryAction: { label: 'Open Repair Queue', target: 'complaints' },
    },
    event_coordinator: {
      headline: 'Student Activities & Event Desk',
      subtitle: 'Organize campus events, reserve auditoriums, manage team sign-ups, check in attendees via QR, and issue certificates.',
      primaryAction: { label: 'Manage Events & QR', target: 'events' },
    },
  };

  const banner = roleSummaryMap[user.role] || roleSummaryMap.student;

  const kpis = (() => {
    switch (user.role) {
      case 'student':
        return [
          { label: 'Attendance Standing', value: `${user.attendance_pct}%`, sub: '75% minimum required', icon: CheckCircle2 },
          { label: 'My Gate Passes', value: String(gatePasses.length), sub: `${gatePasses.filter((g) => g.status === 'Approved').length} approved for exit`, icon: DoorOpen },
          { label: 'Upcoming Events', value: String(events.filter((e) => e.status === 'Approved').length), sub: 'Registration open', icon: CalendarDays },
          { label: 'Academic CGPA', value: user.gpa.toFixed(2), sub: `${examResultsCount} published exam records`, icon: FileCheck },
        ];
      case 'security':
        return [
          { label: 'Active Gate Passes', value: String(gatePasses.filter((g) => g.status === 'Approved' || g.status === 'Exited').length), sub: 'Ready at Main Gate', icon: Shield },
          { label: 'Late Returns', value: String(gatePasses.filter((g) => g.status === 'Late Return').length), sub: 'Past expected return', icon: AlertTriangle },
          { label: 'Late Arrivals Logged', value: String(latecomers.length), sub: `${scannedLatecomersCount} ID Scanned (Auto) · ${manualLatecomersCount} Manual`, icon: Clock },
          { label: 'Campus Perimeter', value: '350 m', sub: 'Main Gate boundary radius', icon: DoorOpen },
        ];
      case 'maintenance':
        return [
          { label: 'Open Repair Tickets', value: String(activeComplaints.length), sub: `${complaints.filter((c) => c.priority === 'Critical' && c.status !== 'Resolved').length} marked Critical`, icon: Wrench },
          { label: 'Work In Progress', value: String(complaints.filter((c) => c.status === 'In Progress').length), sub: 'Technicians on-site', icon: Clock },
          { label: 'Completed Repairs', value: String(complaints.filter((c) => c.status === 'Resolved' || c.status === 'Closed').length), sub: 'Closed with notes', icon: CheckCircle2 },
          { label: 'High Priority Queue', value: String(complaints.filter((c) => (c.priority === 'High' || c.priority === 'Critical') && c.status !== 'Resolved').length), sub: 'Requires prompt dispatch', icon: AlertTriangle },
        ];
      case 'event_coordinator':
        return [
          { label: 'Scheduled Events', value: String(events.length), sub: `${events.filter((e) => e.status === 'Approved').length} approved & published`, icon: CalendarDays },
          { label: 'Total Sign-Ups', value: String(events.reduce((a, b) => a + (b.registered_count || 0), 0)), sub: 'Individual & team entries', icon: Users },
          { label: 'Venue Bookings', value: String(bookings.length), sub: `${pendingApprovalsBookings.length} awaiting approval`, icon: Building2 },
          { label: 'Checked-In Attendees', value: String(events.reduce((a, b) => a + (b.checked_in_count || 0), 0)), sub: 'Verified by QR pass', icon: CheckCircle2 },
        ];
      case 'hod':
        return [
          { label: `${user.department} Students`, value: String(deptStudents.length), sub: `${deptFaculty.length} faculty members`, icon: Users },
          { label: 'Dept. Late Arrivals', value: String(latecomers.length), sub: `${scannedLatecomersCount} ID Scanned · ${manualLatecomersCount} Manual`, icon: Clock },
          { label: 'Pending Approvals', value: String(pendingApprovalsBookings.length + events.filter((e) => e.status === 'Pending HOD' || e.status === 'Pending Coordinator').length), sub: 'Hall & event requests', icon: FileCheck },
          { label: 'Dept. Open Issues', value: String(activeComplaints.length), sub: 'Lab & classroom repairs', icon: Wrench },
        ];
      default:
        return [
          { label: 'Students & Staff', value: `${stats.totalStudents} / ${stats.totalStaff}`, sub: `${stats.totalDepts} academic departments`, icon: Users },
          { label: 'Latecomers Today', value: String(stats.todayLatecomers), sub: `${scannedLatecomersCount} ID Scanned · ${manualLatecomersCount} Manual`, icon: Clock },
          { label: 'Active Gate Passes', value: String(stats.activePasses), sub: `${stats.pendingBookings} hall bookings pending`, icon: DoorOpen },
          { label: 'Open Maintenance', value: String(stats.openComplaints), sub: `${stats.upcomingEvents} upcoming events`, icon: Wrench },
        ];
    }
  })();

  return (
    <div className="space-y-6">
      {/* Top Role Executive Header */}
      <div className="bg-[#1E3A8A] border border-[#1E3A8A] rounded-xl shadow-[0_2px_8px_rgba(30,58,138,0.16)] p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 text-white">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-blue-200">
            {ROLE_LABELS[user.role]} · {user.department} · {user.roll_or_emp_id}
          </div>
          <h1 className="font-display text-2xl font-bold text-white mt-1">
            {banner.headline}
          </h1>
          <p className="text-sm text-blue-100 mt-1 max-w-3xl">
            {banner.subtitle}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate(banner.primaryAction.target)}
            className="px-4 py-2.5 bg-white hover:bg-blue-50 text-[#1E3A8A] text-xs font-semibold rounded-lg transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
          >
            <span>{banner.primaryAction.label}</span>
            <ArrowUpRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Unified Divided 4-Column Executive KPI Bar */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-blue-200">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <div key={k.label} className="p-5 hover:bg-blue-100/50 transition-colors">
              <div className="flex items-center justify-between text-slate-600">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">{k.label}</span>
                <div className="w-7 h-7 rounded-md bg-white border border-blue-200 flex items-center justify-center">
                  <Icon className="w-3.5 h-3.5 text-[#1E3A8A]" />
                </div>
              </div>
              <div className="font-display text-2xl font-bold text-slate-900 mt-2.5 tabular-nums">
                {k.value}
              </div>
              <div className="text-xs text-slate-600 mt-1">{k.sub}</div>
            </div>
          );
        })}
      </div>

      {/* Role-Specific Analytics Charts (All 8 Dashboards) */}
      {(() => {
        if (user.role === 'super_admin') {
          const moduleBarData: BarDatum[] = [
            { label: 'Latecomers', value: latecomers.length, color: '#1E3A8A', hint: 'Arrival logs' },
            { label: 'Rooms', value: classrooms.length, color: '#334155', hint: 'Campus spaces' },
            { label: 'Bookings', value: bookings.length, color: '#0F766E', hint: 'Hall requests' },
            { label: 'Gate Pass', value: gatePasses.length, color: '#15803D', hint: 'Issued passes' },
            { label: 'Events', value: events.length, color: '#B45309', hint: 'Campus events' },
            { label: 'Tickets', value: complaints.length, color: '#B91C1C', hint: 'Facility issues' },
          ];
          const prioritySegments: DonutSegment[] = [
            { label: 'Critical', value: complaints.filter((c) => c.priority === 'Critical').length, color: '#B91C1C' },
            { label: 'High', value: complaints.filter((c) => c.priority === 'High').length, color: '#B45309' },
            { label: 'Medium', value: complaints.filter((c) => c.priority === 'Medium').length, color: '#1E3A8A' },
            { label: 'Low', value: complaints.filter((c) => c.priority === 'Low').length, color: '#64748B' },
          ];
          return (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <VerticalBarChart
                title="Campus Activity by Module"
                subtitle="Current record volume across all six operational areas"
                data={moduleBarData}
                unit=" items"
              />
              <DonutBreakdownChart
                title="Maintenance Ticket Severity"
                subtitle="Open and resolved facility requests grouped by urgency"
                centerLabel="Tickets"
                segments={prioritySegments}
              />
            </div>
          );
        }

        if (user.role === 'campus_admin') {
          const deptNames = Array.from(
            new Set([...latecomers.map((l) => l.department), ...complaints.map((c) => c.department), 'CSE', 'ECE', 'MECH', 'MBA'])
          ).slice(0, 5);
          const deptLoad: BarDatum[] = deptNames.map((dept) => ({
            label: dept,
            value: latecomers.filter((l) => l.department === dept).length,
            secondaryValue: complaints.filter((c) => c.department === dept).length,
            color: '#1E3A8A',
            secondaryColor: '#B45309',
            hint: 'Latecomers / Tickets',
          }));
          const roomSegments: DonutSegment[] = [
            { label: 'Available', value: classrooms.filter((r) => r.status === 'Available').length, color: '#15803D' },
            { label: 'Occupied', value: classrooms.filter((r) => r.status === 'Occupied').length, color: '#1E3A8A' },
            { label: 'Maintenance', value: classrooms.filter((r) => r.status === 'Maintenance').length, color: '#B91C1C' },
          ];
          return (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <VerticalBarChart
                title="Departmental Latecomers & Tickets"
                subtitle="Daily operational volume across academic blocks"
                data={deptLoad}
                primaryLegend="Latecomers"
                secondaryLegend="Complaints"
              />
              <DonutBreakdownChart
                title="Classroom & Hall Availability"
                subtitle="Current status across lecture rooms, labs, and auditoriums"
                centerLabel="Rooms"
                segments={roomSegments}
              />
            </div>
          );
        }

        if (user.role === 'hod') {
          const studentChart: BarDatum[] = deptStudents.slice(0, 6).map((s) => ({
            label: s.name.split(' ')[0],
            value: Math.round(s.attendance_pct),
            color: s.attendance_pct < 75 ? '#B91C1C' : '#1E3A8A',
            hint: `GPA ${s.gpa.toFixed(2)}`,
          }));
          const riskSegments: DonutSegment[] = [
            { label: 'High Risk', value: latecomers.filter((l) => l.ml_risk_tier === 'High').length, color: '#B91C1C' },
            { label: 'Moderate Risk', value: latecomers.filter((l) => l.ml_risk_tier === 'Moderate').length, color: '#B45309' },
            { label: 'Low Risk', value: latecomers.filter((l) => l.ml_risk_tier === 'Low').length, color: '#15803D' },
          ];
          return (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <VerticalBarChart
                title={`${user.department} Student Attendance Standing`}
                subtitle="Attendance percentage compared against the 75% minimum requirement"
                data={studentChart}
                unit="%"
                thresholdValue={75}
                thresholdLabel="75% Min"
              />
              <DonutBreakdownChart
                title={`${user.department} Punctuality Risk Profile`}
                subtitle="Repeat late-arrival assessment across recent logs"
                centerLabel="Records"
                segments={riskSegments}
              />
            </div>
          );
        }

        if (user.role === 'faculty') {
          const deptModuleLoad: BarDatum[] = [
            { label: 'Bookings', value: bookings.length, color: '#1E3A8A', hint: 'Hall requests' },
            { label: 'Passes', value: gatePasses.length, color: '#15803D', hint: 'Gate passes' },
            { label: 'Events', value: events.length, color: '#B45309', hint: 'Dept events' },
            { label: 'Tickets', value: complaints.length, color: '#B91C1C', hint: 'Complaints' },
            { label: 'Marks', value: examResultsCount, color: '#0F766E', hint: 'Published marks' },
            { label: 'Syllabus', value: syllabusUnits.length, color: '#334155', hint: 'Units' },
          ];
          const bookingMix: DonutSegment[] = [
            { label: 'Approved Bookings', value: bookings.filter((b) => b.status === 'Approved').length, color: '#15803D' },
            { label: 'Pending Approvals', value: bookings.filter((b) => b.status === 'Pending' || b.status === 'HOD Approved').length, color: '#B45309' },
            { label: 'Open Complaints', value: activeComplaints.length, color: '#B91C1C' },
            { label: 'Resolved Tickets', value: complaints.length - activeComplaints.length, color: '#64748B' },
          ];
          return (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <VerticalBarChart
                title="Department Operations Volume"
                subtitle="Active records across bookings, gate passes, events, tickets, marks, and syllabus"
                data={deptModuleLoad}
                unit=" items"
              />
              <DonutBreakdownChart
                title="Hall Requests & Reported Issues"
                subtitle="Status of your hall reservations and facility tickets"
                centerLabel="Items"
                segments={bookingMix}
              />
            </div>
          );
        }

        if (user.role === 'student') {
          const att = Math.round(user.attendance_pct);
          const weeklyPoints = [
            { label: 'Wk 1', value: Math.min(100, att + 6) },
            { label: 'Wk 2', value: Math.min(100, att + 4) },
            { label: 'Wk 3', value: Math.min(100, att + 2) },
            { label: 'Wk 4', value: Math.max(60, att - 2) },
            { label: 'Wk 5', value: Math.max(60, att - 1) },
            { label: 'Current', value: att },
          ];

          // Group finalized exam results by semester to compute SGPA trajectory
          const semMap = new Map<string, { pts: number; credits: number }>();
          for (const er of examResults) {
            if (er.marks_stage === 'internal_only') continue;
            const cur = semMap.get(er.semester) || { pts: 0, credits: 0 };
            cur.pts += er.grade_points * er.credits;
            cur.credits += er.credits;
            semMap.set(er.semester, cur);
          }
          const sgpaPoints =
            semMap.size >= 2
              ? Array.from(semMap.entries())
                  .sort(([a], [b]) => {
                    const na = Number(a.match(/\d+/)?.[0] ?? 999);
                    const nb = Number(b.match(/\d+/)?.[0] ?? 999);
                    return na - nb || a.localeCompare(b);
                  })
                  .map(([sem, agg]) => ({
                    label: sem.replace('Semester ', 'Sem '),
                    value: Math.round((agg.pts / Math.max(1, agg.credits)) * 100) / 100,
                  }))
              : [
                  { label: 'Sem 1', value: Math.max(6.2, Number((user.gpa - 0.6).toFixed(2))) },
                  { label: 'Sem 2', value: Math.max(6.5, Number((user.gpa - 0.35).toFixed(2))) },
                  { label: 'Sem 3', value: Math.max(6.8, Number((user.gpa - 0.15).toFixed(2))) },
                  { label: 'Current', value: Number(user.gpa.toFixed(2)) },
                ];

          // Subject marks breakdown from published exam results
          const subjectScoreBars: BarDatum[] = examResults.slice(0, 6).map((er) => ({
            label: er.subject_code,
            value: er.total_marks,
            color: er.total_marks >= 85 ? '#15803D' : er.total_marks >= 60 ? '#1E3A8A' : '#B91C1C',
            hint: `${er.subject_name} · Grade ${er.grade}`,
          }));

          // Current semester syllabus subjects & planned lecture hours (no coverage %)
          const currentUnits = syllabusUnits.filter((u) => !u.semester_term || u.semester_term === 'Current');
          const sylSubjectMap = new Map<string, { name: string; hours: number; units: number }>();
          for (const unit of currentUnits) {
            const entry = sylSubjectMap.get(unit.subject_code) || { name: unit.subject_name, hours: 0, units: 0 };
            entry.hours += Number(unit.lecture_hours || 0);
            entry.units += 1;
            sylSubjectMap.set(unit.subject_code, entry);
          }
          const syllabusBars: BarDatum[] = Array.from(sylSubjectMap.entries()).slice(0, 6).map(([code, info]) => ({
            label: code,
            value: info.hours,
            color: '#1E3A8A',
            hint: `${info.name} · ${info.units} units`,
          }));

          return (
            <div className="space-y-6">
              {/* Row 1: Attendance & SGPA Academic Trajectory */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <TrendLineChart
                  title="Semester Attendance Trend"
                  subtitle="Weekly attendance standing compared against the 75% exam threshold"
                  points={weeklyPoints}
                  thresholdValue={75}
                  thresholdLabel="75% Required"
                />
                <TrendLineChart
                  title="Semester SGPA Academic Trajectory"
                  subtitle={`Cumulative CGPA ${user.gpa.toFixed(2)} / 10 across evaluated semesters`}
                  points={sgpaPoints}
                  unit=""
                  maxCap={10}
                  thresholdValue={7.5}
                  thresholdLabel="7.5 Distinction"
                />
              </div>

              {/* Row 2: Subject Marks & Current Semester Syllabus */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <VerticalBarChart
                  title="Subject Exam Marks Breakdown"
                  subtitle="Latest published subject totals out of 100"
                  data={subjectScoreBars}
                  unit=" pts"
                  thresholdValue={40}
                  thresholdLabel="Pass 40"
                />
                <VerticalBarChart
                  title="Current Semester Syllabus Subjects"
                  subtitle="Planned lecture hours per subject (Current, Previous & Upcoming available)"
                  data={syllabusBars}
                  unit=" hrs"
                />
              </div>
            </div>
          );
        }

        if (user.role === 'security') {
          const gateBars: BarDatum[] = [
            { label: 'Pending', value: gatePasses.filter((g) => g.status === 'Pending').length, color: '#B45309' },
            { label: 'Approved', value: gatePasses.filter((g) => g.status === 'Approved').length, color: '#1E3A8A' },
            { label: 'Exited', value: gatePasses.filter((g) => g.status === 'Exited').length, color: '#0F766E' },
            { label: 'Returned', value: gatePasses.filter((g) => g.status === 'Returned').length, color: '#15803D' },
            { label: 'Late Return', value: gatePasses.filter((g) => g.status === 'Late Return').length, color: '#B91C1C' },
          ];
          const idCardSegments: DonutSegment[] = [
            { label: 'Held at Gate', value: latecomers.filter((l) => l.id_card_collected === 1 && l.id_card_returned === 0).length, color: '#B45309' },
            { label: 'ID Returned', value: latecomers.filter((l) => l.id_card_returned === 1).length, color: '#15803D' },
            { label: 'No Hold', value: latecomers.filter((l) => l.id_card_collected === 0).length, color: '#64748B' },
          ];
          return (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <VerticalBarChart
                title="Gate Pass Status Breakdown"
                subtitle="Passes tracked across entry, exit, and overdue return windows"
                data={gateBars}
                unit=" passes"
              />
              <DonutBreakdownChart
                title="Confiscated ID Card Custody"
                subtitle="Campus ID cards currently held at the security desk vs. returned"
                centerLabel="Logs"
                segments={idCardSegments}
              />
            </div>
          );
        }

        if (user.role === 'maintenance') {
          const categories = ['Electrical', 'HVAC / AC', 'IT & Network', 'Plumbing', 'Furniture'];
          const catBars: BarDatum[] = categories.map((cat) => {
            const items = complaints.filter((c) => c.category === cat);
            const avgEta = items.length
              ? Math.round((items.reduce((a, b) => a + (b.ml_est_hours ?? 8), 0) / items.length) * 10) / 10
              : 0;
            return {
              label: cat.split(' ')[0],
              value: items.length,
              secondaryValue: Math.round(avgEta),
              color: '#1E3A8A',
              secondaryColor: '#B45309',
              hint: `Est. ${avgEta}h repair`,
            };
          });
          const statusSegments: DonutSegment[] = [
            { label: 'Open', value: complaints.filter((c) => c.status === 'Open').length, color: '#B91C1C' },
            { label: 'Assigned', value: complaints.filter((c) => c.status === 'Assigned').length, color: '#B45309' },
            { label: 'In Progress', value: complaints.filter((c) => c.status === 'In Progress').length, color: '#1E3A8A' },
            { label: 'Resolved', value: complaints.filter((c) => c.status === 'Resolved' || c.status === 'Closed').length, color: '#15803D' },
          ];
          return (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <VerticalBarChart
                title="Tickets & Estimated Repair Hours"
                subtitle="Workload and typical turnaround hours by maintenance trade"
                data={catBars}
                primaryLegend="Ticket Count"
                secondaryLegend="Est. Hours"
              />
              <DonutBreakdownChart
                title="Repair Queue Status"
                subtitle="Current progress across assigned campus maintenance tickets"
                centerLabel="Tickets"
                segments={statusSegments}
              />
            </div>
          );
        }

        // event_coordinator
        const eventForecastBars: BarDatum[] = events.map((ev) => ({
          label: ev.title.split(' ').slice(0, 2).join(' '),
          value: ev.ml_predicted_turnout ?? ev.max_participants,
          secondaryValue: ev.registered_count ?? 0,
          color: '#1E3A8A',
          secondaryColor: '#B45309',
          hint: `Capacity ${ev.max_participants}`,
        }));
        const eventStatusSegments: DonutSegment[] = [
          { label: 'Approved', value: events.filter((e) => e.status === 'Approved').length, color: '#15803D' },
          { label: 'Pending Approval', value: events.filter((e) => e.status === 'Pending HOD' || e.status === 'Pending Coordinator' || e.status === 'Pending Admin').length, color: '#B45309' },
          { label: 'Completed', value: events.filter((e) => e.status === 'Completed').length, color: '#1E3A8A' },
        ];
        return (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <VerticalBarChart
              title="Expected Turnout vs. Current Sign-Ups"
              subtitle="Projected attendance compared with confirmed participant registrations"
              data={eventForecastBars}
              primaryLegend="Expected Turnout"
              secondaryLegend="Registered"
            />
            <DonutBreakdownChart
              title="Event Schedule Status"
              subtitle="Approval and completion status across campus events"
              centerLabel="Events"
              segments={eventStatusSegments}
            />
          </div>
        );
      })()}

      {/* Role-Specific Action Panels & Live Queues */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 space-y-6">
          {(user.role === 'hod' || user.role === 'faculty' || user.role === 'campus_admin' || user.role === 'super_admin') && (
            <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
              <div className="flex items-center justify-between pb-3 mb-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    {user.role === 'hod' ? `${user.department} Student Attendance & Standing` : 'Student Attendance & Punctuality Watch'}
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Academic attendance, GPA, and repeat lateness risk assessment
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('latecomers')}
                  className="text-xs font-semibold text-[#1E3A8A] hover:underline cursor-pointer"
                >
                  Open Latecomer Log
                </button>
              </div>
              <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                      <th className="py-2.5 px-3 font-semibold">Student</th>
                      <th className="py-2.5 px-3 font-semibold">Roll No</th>
                      <th className="py-2.5 px-3 font-semibold">Dept</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Attendance</th>
                      <th className="py-2.5 px-3 font-semibold text-right">GPA</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Repeat Risk</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-blue-100">
                    {deptStudents.slice(0, 6).map((st) => {
                      const lateRec = latecomers.find((l) => l.user_id === st.id || l.person_name === st.name);
                      const risk = lateRec?.ml_risk_score ?? (st.attendance_pct < 75 ? 68.4 : 18.2);
                      const tier = risk >= 65 ? 'High' : risk >= 35 ? 'Moderate' : 'Low';
                      return (
                        <tr key={st.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-3 font-medium text-slate-900">{st.name}</td>
                          <td className="py-3 px-3 font-mono text-slate-600">{st.roll_or_emp_id}</td>
                          <td className="py-3 px-3 text-slate-600">{st.department}</td>
                          <td className={`py-3 px-3 text-right font-mono tabular-nums ${st.attendance_pct < 75 ? 'text-red-700 font-semibold' : 'text-slate-700'}`}>
                            {st.attendance_pct.toFixed(1)}%
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                            {st.gpa.toFixed(2)}
                          </td>
                          <td className={`py-3 px-3 text-right font-mono tabular-nums font-medium ${tier === 'High' ? 'text-red-700' : tier === 'Moderate' ? 'text-amber-700' : 'text-emerald-700'}`}>
                            {tier} ({risk.toFixed(0)}%)
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {user.role === 'security' && (
            <div className="space-y-4">
              <LatecomerModule
                currentUser={user}
                latecomers={latecomers}
                usersList={usersList}
                onRefresh={() => onRefresh?.()}
              />
            </div>
          )}

          {/* Active Operational Queues (Flat Divided Panel, No Nested Card Boxes) */}
          {!['security', 'maintenance', 'event_coordinator'].includes(user.role) && (
          <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] overflow-hidden">
            <div className="px-5 py-4 border-b border-blue-200 flex items-center justify-between bg-blue-100/60">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Recent Campus Requests
              </h2>
              <span className="text-xs text-slate-600">Updated from campus desk</span>
            </div>

            <div
              className={
                user.role === 'student'
                  ? 'grid grid-cols-1'
                  : 'grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-blue-200'
              }
            >
              {user.role !== 'student' && (
                <div className="p-5">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-semibold text-[#1E3A8A]">Maintenance Tickets</span>
                    <button type="button" onClick={() => onNavigate('complaints')} className="text-xs font-semibold text-[#1E3A8A] hover:underline cursor-pointer">
                      View all
                    </button>
                  </div>
                  <ul className="space-y-3">
                    {activeComplaints.slice(0, 3).map((c) => (
                      <li key={c.id} className="text-xs border-b border-blue-200/70 pb-2.5 last:border-0 last:pb-0">
                        <div className="font-medium text-slate-900 truncate">{c.title}</div>
                        <div className="text-slate-600 mt-0.5 flex items-center justify-between">
                          <span>{c.location_room} · {c.status}</span>
                          <span className={`font-semibold ${c.priority === 'Critical' ? 'text-red-700' : c.priority === 'High' ? 'text-amber-700' : 'text-slate-700'}`}>
                            {c.priority}
                          </span>
                        </div>
                      </li>
                    ))}
                    {activeComplaints.length === 0 && (
                      <li className="text-xs text-slate-600">No open maintenance tickets.</li>
                    )}
                  </ul>
                </div>
              )}

              <div className="p-5">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-semibold text-[#1E3A8A]">Gate Passes</span>
                  <button type="button" onClick={() => onNavigate('gate_passes')} className="text-xs font-semibold text-[#1E3A8A] hover:underline cursor-pointer">
                    Manage
                  </button>
                </div>
                <ul className="space-y-3">
                  {pendingPasses.slice(0, 3).map((g) => (
                    <li key={g.id} className="text-xs border-b border-blue-200/70 pb-2.5 last:border-0 last:pb-0">
                      <div className="font-medium text-slate-900 truncate">
                        {g.student_name} · {g.pass_type}
                      </div>
                      <div className="text-slate-600 mt-0.5 flex items-center justify-between">
                        <span className="font-mono">{g.qr_token}</span>
                        <span className={`font-semibold ${g.status === 'Late Return' ? 'text-red-700' : g.status === 'Exited' ? 'text-amber-700' : 'text-slate-700'}`}>
                          {g.status}
                        </span>
                      </div>
                    </li>
                  ))}
                  {pendingPasses.length === 0 && (
                    <li className="text-xs text-slate-600">No pending gate passes.</li>
                  )}
                </ul>
              </div>
            </div>
          </div>
          )}

          {/* Campus Modules Quick Navigation Grid */}
          <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
            <h2 className="font-display text-sm font-semibold text-slate-900 mb-3">
              Operational &amp; Student Services Modules
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {[
                { key: 'latecomers' as ModuleKey, title: 'Latecomer Tracking', meta: `${scannedLatecomersCount} ID Scanned · ${manualLatecomersCount} Manual Entry`, roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'security', 'student'] },
                { key: 'classrooms' as ModuleKey, title: 'Classroom & Lab Info', meta: `${classrooms.length} rooms listed`, roles: ['super_admin', 'campus_admin'] },
                { key: 'bookings' as ModuleKey, title: 'Hall Booking', meta: `${bookings.length} schedule requests`, roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'event_coordinator'] },
                { key: 'gate_passes' as ModuleKey, title: 'ID Gate Pass & OD Letter', meta: `${gatePasses.length} passes issued`, roles: ['super_admin', 'campus_admin', 'hod', 'student', 'security', 'faculty'] },
                { key: 'events' as ModuleKey, title: 'College Events & QR', meta: `${events.length} scheduled events`, roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student', 'security', 'event_coordinator'] },
                { key: 'complaints' as ModuleKey, title: 'Complaint Resolution', meta: `${complaints.length} facility tickets`, roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'security', 'event_coordinator', 'maintenance'] },
                { key: 'library' as ModuleKey, title: 'Campus Library', meta: `${libraryBooksCount} catalog titles`, roles: ['super_admin', 'campus_admin', 'student'] },
                { key: 'canteen' as ModuleKey, title: 'Campus Canteen', meta: `${canteenMenuCount} menu items`, roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student', 'security', 'maintenance', 'event_coordinator'] },
                { key: 'exam_results' as ModuleKey, title: 'Exam Results', meta: `${examResultsCount} subject records`, roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student'] },
                { key: 'syllabus' as ModuleKey, title: 'Semester Syllabus', meta: 'Current · Previous · Upcoming semesters', roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student'] },
              ]
                .filter((m) => m.roles.includes(user.role))
                .map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => onNavigate(m.key)}
                    className="text-left p-3.5 bg-white border border-blue-200 hover:border-[#1E3A8A] hover:bg-blue-50/60 rounded-lg transition-colors cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-slate-900">{m.title}</div>
                    <div className="text-[11px] text-slate-600 mt-1 tabular-nums">{m.meta}</div>
                  </button>
                ))}
            </div>
          </div>
        </div>

        {/* Right 4 Columns: Notifications + Upcoming Campus Schedule */}
        <div className="lg:col-span-4 space-y-6">
          <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
            <div className="flex items-center justify-between border-b border-blue-200 pb-3 mb-3">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#1E3A8A]" />
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Notifications &amp; Notices
                </h2>
              </div>
              <span className="text-xs font-mono text-[#1E3A8A] font-medium tabular-nums">
                {notifications.filter((n) => !n.is_read).length} unread
              </span>
            </div>
            <div className="divide-y divide-blue-200/70 max-h-80 overflow-y-auto pr-1">
              {notifications.map((n) => (
                <div
                  key={n.id}
                  className={`py-3 first:pt-0 last:pb-0 text-xs ${n.is_read ? 'text-slate-600' : 'text-slate-900'}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className={`font-semibold ${n.is_read ? 'text-slate-700' : 'text-slate-900'}`}>{n.title}</span>
                    {!n.is_read && (
                      <button
                        type="button"
                        onClick={() => onMarkNotificationRead(n.id)}
                        className="text-[11px] font-semibold text-[#1E3A8A] hover:underline shrink-0 cursor-pointer"
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                  <p className="mt-1 leading-relaxed">{n.message}</p>
                  <div className="mt-1.5 text-[11px] text-slate-500">
                    {n.category} · {new Date(n.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
            <div className="flex items-center justify-between border-b border-blue-200 pb-3 mb-3">
              <div className="flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-[#1E3A8A]" />
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Upcoming Events &amp; Hall Schedule
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('events')}
                className="text-xs font-semibold text-[#1E3A8A] hover:underline cursor-pointer"
              >
                View Events
              </button>
            </div>
            <div className="divide-y divide-blue-200/70">
              {events.slice(0, 3).map((ev) => (
                <div key={ev.id} className="py-3 first:pt-0 last:pb-0 text-xs">
                  <div className="font-semibold text-slate-900 truncate">{ev.title}</div>
                  <div className="text-slate-600 mt-0.5">
                    {ev.event_date} · {ev.start_time}–{ev.end_time} · {ev.venue_room}
                  </div>
                  <div className="text-[11px] text-[#1E3A8A] font-semibold mt-0.5">
                    {ev.status} · {ev.registered_count ?? 0} registered
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
