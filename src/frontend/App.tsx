import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  BookOpenCheck,
  Briefcase,
  Building2,
  Calendar,
  CalendarDays,
  Clock,
  CreditCard,
  DoorOpen,
  FileBarChart,
  GitBranch,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Ticket,
  Users,
  UtensilsCrossed,
  Wrench,
  X,
} from 'lucide-react';
import { apiFetch, getAuthToken, refreshSessionToken, setAuthToken, setSessionExpiredHandler } from './lib/api.ts';
import { LoginPortal } from './components/LoginPortal.tsx';
import { OverviewWorkspace } from './components/OverviewWorkspace.tsx';
import { ArchitectureVisualization } from './components/ArchitectureVisualization.tsx';
import { CommandPalette } from './components/CommandPalette.tsx';
import { ReportsAuditModule, SettingsModule, UsersDepartmentsModule } from './components/AdminModules.tsx';
import { LatecomerModule } from './components/modules/LatecomerModule.tsx';
import { ClassroomBookingModule } from './components/modules/ClassroomBookingModule.tsx';
import { GatePassModule } from './components/modules/GatePassModule.tsx';
import { EventManagementModule } from './components/modules/EventManagementModule.tsx';
import { ComplaintModule } from './components/modules/ComplaintModule.tsx';
import { HallTicketModule } from './components/modules/HallTicketModule.tsx';
import { LibraryModule } from './components/modules/LibraryModule.tsx';
import { CanteenModule } from './components/modules/CanteenModule.tsx';
import { ExamResultModule } from './components/modules/ExamResultModule.tsx';
import { FeesModule } from './components/modules/FeesModule.tsx';
import { FeedbackModule } from './components/modules/FeedbackModule.tsx';
import { AcademicCalendarModule } from './components/modules/AcademicCalendarModule.tsx';
import { PlacementPrepModule } from './components/modules/PlacementPrepModule.tsx';
import { SyllabusModule } from './components/modules/SyllabusModule.tsx';
import {
  ROLE_LABELS,
  type AcademicCalendarDay,
  type AppSettings,
  type AptitudeQuestion,
  type AuditLog,
  type CampusEvent,
  type CampusNotification,
  type CanteenMenuItem,
  type CanteenOrder,
  type Classroom,
  type Complaint,
  type Department,
  type EventRegistration,
  type ExamResult,
  type FeeRecord,
  type FeedbackEntry,
  type GatePass,
  type HallBooking,
  type HallTicket,
  type LatecomerRecord,
  type LibraryBook,
  type LibraryIssue,
  type MockTestAttempt,
  type ModuleKey,
  type PlacementApplication,
  type PlacementDrive,
  type SyllabusUnit,
  type TrainingSubmission,
  type TrainingTask,
  type UserProfile,
  type UserRole,
} from '../types/visioncampus.ts';

interface NavItem {
  key: ModuleKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: UserRole[];
}

const NAV_ITEMS: NavItem[] = [
  {
    key: 'overview',
    label: 'Dashboard Overview',
    icon: LayoutDashboard,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student', 'security', 'maintenance', 'event_coordinator'],
  },
  {
    key: 'latecomers',
    label: 'Latecomer Tracking',
    icon: Clock,
    roles: ['super_admin', 'campus_admin', 'hod', 'security', 'student'],
  },
  {
    key: 'classrooms',
    label: 'Classrooms & Labs',
    icon: Building2,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student'],
  },
  {
    key: 'bookings',
    label: 'Hall Booking',
    icon: ShieldCheck,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'event_coordinator'],
  },
  {
    key: 'gate_passes',
    label: 'Gate Pass & Geo-Fence',
    icon: DoorOpen,
    roles: ['super_admin', 'campus_admin', 'hod', 'student', 'security', 'faculty'],
  },
  {
    key: 'events',
    label: 'Events & QR Pass',
    icon: CalendarDays,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student', 'event_coordinator'],
  },
  {
    key: 'complaints',
    label: 'Complaints & Repair',
    icon: Wrench,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student', 'maintenance'],
  },
  {
    key: 'hall_tickets',
    label: 'Hall Tickets',
    icon: Ticket,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student', 'security'],
  },
  {
    key: 'library',
    label: 'Campus Library',
    icon: BookOpen,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student'],
  },
  {
    key: 'canteen',
    label: 'Campus Canteen',
    icon: UtensilsCrossed,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student', 'security', 'maintenance', 'event_coordinator'],
  },
  {
    key: 'exam_results',
    label: 'Exam Results',
    icon: GraduationCap,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student'],
  },
  {
    key: 'fees',
    label: 'Fees & Receipts',
    icon: CreditCard,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student'],
  },
  {
    key: 'syllabus',
    label: 'Semester Syllabus',
    icon: BookOpenCheck,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student'],
  },
  {
    key: 'placement_prep',
    label: 'Placement & Mock Tests',
    icon: Briefcase,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student'],
  },
  {
    key: 'academic_calendar',
    label: 'Academic Calendar',
    icon: Calendar,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student', 'security', 'maintenance', 'event_coordinator'],
  },
  {
    key: 'feedback',
    label: 'Campus Feedback',
    icon: MessageSquare,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student', 'security', 'maintenance', 'event_coordinator'],
  },
  {
    key: 'users_depts',
    label: 'Users & Departments',
    icon: Users,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty'],
  },
  {
    key: 'reports_audit',
    label: 'Reports & Audit Logs',
    icon: FileBarChart,
    roles: ['super_admin', 'campus_admin', 'hod'],
  },
  {
    key: 'architecture',
    label: 'Architecture & ML Visual',
    icon: GitBranch,
    roles: ['super_admin', 'campus_admin', 'hod'],
  },
  {
    key: 'settings',
    label: 'System Settings',
    icon: Settings,
    roles: ['super_admin'],
  },
];

const DEFAULT_SETTINGS: AppSettings = {
  campus_name: 'Visioncampus Institute of Technology',
  geofence_lat: 12.9716,
  geofence_lng: 80.2431,
  geofence_radius_m: 350,
  latecomer_cutoff_time: '09:00',
  ml_auto_triage: true,
};

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [superAdminSession, setSuperAdminSession] = useState<{ token: string; user: UserProfile } | null>(null);
  const [activeModule, setActiveModule] = useState<ModuleKey>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [switchingRole, setSwitchingRole] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const lastRefreshAtRef = useRef<number>(Date.now());

  const [stats, setStats] = useState({
    totalStudents: 0,
    totalStaff: 0,
    totalDepts: 0,
    activePasses: 0,
    openComplaints: 0,
    todayLatecomers: 0,
    upcomingEvents: 0,
    pendingBookings: 0,
  });
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [notifications, setNotifications] = useState<CampusNotification[]>([]);
  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [latecomers, setLatecomers] = useState<LatecomerRecord[]>([]);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [bookings, setBookings] = useState<HallBooking[]>([]);
  const [gatePasses, setGatePasses] = useState<GatePass[]>([]);
  const [events, setEvents] = useState<CampusEvent[]>([]);
  const [registrations, setRegistrations] = useState<EventRegistration[]>([]);
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [hallTickets, setHallTickets] = useState<HallTicket[]>([]);
  const [libraryBooks, setLibraryBooks] = useState<LibraryBook[]>([]);
  const [libraryIssues, setLibraryIssues] = useState<LibraryIssue[]>([]);
  const [canteenMenu, setCanteenMenu] = useState<CanteenMenuItem[]>([]);
  const [canteenOrders, setCanteenOrders] = useState<CanteenOrder[]>([]);
  const [examResults, setExamResults] = useState<ExamResult[]>([]);
  const [fees, setFees] = useState<FeeRecord[]>([]);
  const [feedbackEntries, setFeedbackEntries] = useState<FeedbackEntry[]>([]);
  const [calendarDays, setCalendarDays] = useState<AcademicCalendarDay[]>([]);
  const [placementDrives, setPlacementDrives] = useState<PlacementDrive[]>([]);
  const [placementApplications, setPlacementApplications] = useState<PlacementApplication[]>([]);
  const [trainingTasks, setTrainingTasks] = useState<TrainingTask[]>([]);
  const [trainingSubmissions, setTrainingSubmissions] = useState<TrainingSubmission[]>([]);
  const [aptitudeQuestions, setAptitudeQuestions] = useState<AptitudeQuestion[]>([]);
  const [mockAttempts, setMockAttempts] = useState<MockTestAttempt[]>([]);
  const [syllabusUnits, setSyllabusUnits] = useState<SyllabusUnit[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  const loadWorkspaceData = useCallback(async (currentUser: UserProfile) => {
    setLoadingData(true);
    setLoadError(null);
    try {
      const canHallTickets = ['super_admin', 'campus_admin', 'hod', 'faculty', 'student', 'security'].includes(currentUser.role);
      const canAcademicServices = ['super_admin', 'campus_admin', 'hod', 'faculty', 'student'].includes(currentUser.role);

      const [
        boot,
        usersRes,
        deptsRes,
        lateRes,
        roomsRes,
        bookRes,
        passRes,
        evRes,
        regRes,
        compRes,
        menuRes,
        ordersRes,
        feedbackRes,
        calendarRes,
        htRes,
        libBooksRes,
        libIssuesRes,
        resultsRes,
        feesRes,
        placementRes,
        syllabusRes,
      ] = await Promise.all([
        apiFetch<{
          stats: typeof stats;
          settings: AppSettings;
          notifications: CampusNotification[];
        }>('/api/dashboard/bootstrap'),
        apiFetch<{ users: UserProfile[] }>('/api/users'),
        apiFetch<{ departments: Department[] }>('/api/departments'),
        apiFetch<{ latecomers: LatecomerRecord[] }>('/api/latecomers'),
        apiFetch<{ classrooms: Classroom[] }>('/api/classrooms'),
        apiFetch<{ bookings: HallBooking[] }>('/api/bookings'),
        apiFetch<{ gatePasses: GatePass[] }>('/api/gate-passes'),
        apiFetch<{ events: CampusEvent[] }>('/api/events'),
        apiFetch<{ registrations: EventRegistration[] }>('/api/event-registrations'),
        apiFetch<{ complaints: Complaint[] }>('/api/complaints'),
        apiFetch<{ menu: CanteenMenuItem[] }>('/api/canteen/menu'),
        apiFetch<{ orders: CanteenOrder[] }>('/api/canteen/orders'),
        apiFetch<{ feedbackEntries: FeedbackEntry[] }>('/api/feedback'),
        apiFetch<{ calendarDays: AcademicCalendarDay[] }>('/api/academic-calendar'),
        canHallTickets ? apiFetch<{ hallTickets: HallTicket[] }>('/api/hall-tickets') : Promise.resolve({ hallTickets: [] }),
        canAcademicServices ? apiFetch<{ books: LibraryBook[] }>('/api/library/books') : Promise.resolve({ books: [] }),
        canAcademicServices ? apiFetch<{ issues: LibraryIssue[] }>('/api/library/issues') : Promise.resolve({ issues: [] }),
        canAcademicServices ? apiFetch<{ examResults: ExamResult[] }>('/api/exam-results') : Promise.resolve({ examResults: [] }),
        canAcademicServices ? apiFetch<{ fees: FeeRecord[] }>('/api/fees') : Promise.resolve({ fees: [] }),
        canAcademicServices
          ? apiFetch<{
              drives: PlacementDrive[];
              applications: PlacementApplication[];
              tasks: TrainingTask[];
              submissions: TrainingSubmission[];
              questions: AptitudeQuestion[];
              attempts: MockTestAttempt[];
            }>('/api/placement/overview')
          : Promise.resolve({ drives: [], applications: [], tasks: [], submissions: [], questions: [], attempts: [] }),
        canAcademicServices ? apiFetch<{ syllabusUnits: SyllabusUnit[] }>('/api/syllabus') : Promise.resolve({ syllabusUnits: [] }),
      ]);

      setStats(boot.stats);
      setSettings(boot.settings);
      setNotifications(boot.notifications);
      setUsersList(usersRes.users);
      setDepartments(deptsRes.departments);
      setLatecomers(lateRes.latecomers);
      setClassrooms(roomsRes.classrooms);
      setBookings(bookRes.bookings);
      setGatePasses(passRes.gatePasses);
      setEvents(evRes.events);
      setRegistrations(regRes.registrations);
      setComplaints(compRes.complaints);
      setCanteenMenu(menuRes.menu);
      setCanteenOrders(ordersRes.orders);
      setFeedbackEntries(feedbackRes.feedbackEntries);
      setCalendarDays(calendarRes.calendarDays);
      setHallTickets(htRes.hallTickets);
      setLibraryBooks(libBooksRes.books);
      setLibraryIssues(libIssuesRes.issues);
      setExamResults(resultsRes.examResults);
      setFees(feesRes.fees);
      setPlacementDrives(placementRes.drives);
      setPlacementApplications(placementRes.applications);
      setTrainingTasks(placementRes.tasks);
      setTrainingSubmissions(placementRes.submissions);
      setAptitudeQuestions(placementRes.questions);
      setMockAttempts(placementRes.attempts);
      setSyllabusUnits(syllabusRes.syllabusUnits);

      if (['super_admin', 'campus_admin', 'hod'].includes(currentUser.role)) {
        const auditRes = await apiFetch<{ logs: AuditLog[] }>('/api/audit-logs');
        setAuditLogs(auditRes.logs);
      } else {
        setAuditLogs([]);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to synchronize workspace data');
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    setSessionExpiredHandler((message) => {
      setAuthToken(null);
      setUser(null);
      setSuperAdminSession(null);
      setLoadError(null);
      setSessionNotice(message);
    });
    return () => setSessionExpiredHandler(null);
  }, []);

  useEffect(() => {
    if (user) {
      void loadWorkspaceData(user);
    }
  }, [user, loadWorkspaceData]);

  useEffect(() => {
    if (!user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user]);

  // Keep active session and background Super Admin session fresh without interrupting work
  useEffect(() => {
    if (!user) return;
    lastRefreshAtRef.current = Date.now();

    const runSilentRefresh = async () => {
      const currentToken = getAuthToken();
      if (!currentToken) return;
      try {
        const res = await refreshSessionToken<{ token: string; user: UserProfile }>(currentToken);
        setAuthToken(res.token);
        lastRefreshAtRef.current = Date.now();
        if (res.user.role === 'super_admin') {
          setSuperAdminSession({ token: res.token, user: res.user });
        }
      } catch {
        // Trigger clean return to login if the active session is no longer valid
        setAuthToken(null);
        setUser(null);
        setSuperAdminSession(null);
        setLoadError(null);
        setSessionNotice('Your session expired or the server restarted. Please sign in again.');
        return;
      }

      if (user.role !== 'super_admin' && superAdminSession?.token) {
        try {
          const adminRes = await refreshSessionToken<{ token: string; user: UserProfile }>(superAdminSession.token);
          setSuperAdminSession({ token: adminRes.token, user: adminRes.user });
        } catch {
          setSuperAdminSession(null);
        }
      }
    };

    const intervalId = window.setInterval(() => {
      void runSilentRefresh();
    }, 25 * 60 * 1000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastRefreshAtRef.current > 20 * 60 * 1000) {
        void runSilentRefresh();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [user, superAdminSession?.token]);

  const handleAuthenticated = (token: string, profile: UserProfile) => {
    setAuthToken(token);
    setUser(profile);
    setSessionNotice(null);
    setLoadError(null);
    lastRefreshAtRef.current = Date.now();
    if (profile.role === 'super_admin') {
      setSuperAdminSession({ token, user: profile });
    } else {
      setSuperAdminSession(null);
    }
    setActiveModule('overview');
  };

  const handleSignOut = () => {
    setAuthToken(null);
    setUser(null);
    setSuperAdminSession(null);
    setLoadError(null);
    setSessionNotice(null);
    setActiveModule('overview');
  };

  const handleSwitchToAccount = async (targetEmail: string) => {
    setSwitchingRole(true);
    setLoadError(null);
    try {
      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/switch-role', {
        method: 'POST',
        body: JSON.stringify({ email: targetEmail }),
      });
      setAuthToken(res.token);
      setUser(res.user);
      lastRefreshAtRef.current = Date.now();
      setActiveModule('overview');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not switch role');
    } finally {
      setSwitchingRole(false);
    }
  };

  const handleBackToSuperAdmin = async () => {
    if (!superAdminSession) return;
    setSwitchingRole(true);
    setLoadError(null);
    try {
      const res = await refreshSessionToken<{ token: string; user: UserProfile }>(superAdminSession.token);
      setAuthToken(res.token);
      setSuperAdminSession({ token: res.token, user: res.user });
      setUser(res.user);
      lastRefreshAtRef.current = Date.now();
      setActiveModule('overview');
    } catch {
      setAuthToken(null);
      setUser(null);
      setSuperAdminSession(null);
      setSessionNotice('Your Super Admin session expired or the server restarted. Please sign in again.');
    } finally {
      setSwitchingRole(false);
    }
  };

  const handleMarkNotificationRead = async (id: number) => {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: 1 } : n)));
  };

  const handleSaveSettings = async (next: AppSettings) => {
    const res = await apiFetch<{ settings: AppSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(next),
    });
    setSettings(res.settings);
    if (user) void loadWorkspaceData(user);
  };

  if (!user) {
    return <LoginPortal onAuthenticated={handleAuthenticated} sessionNotice={sessionNotice} />;
  }

  const allowedNav = NAV_ITEMS.filter((item) => item.roles.includes(user.role));
  const activeNavItem = allowedNav.find((n) => n.key === activeModule) || allowedNav[0];
  const userInitials = user.name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  return (
    <div className="min-h-screen bg-white text-slate-900 flex">
      {/* Desktop Sidebar (256px Corporate Navigation Rail) */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-[#0B1220] text-slate-200 border-r border-slate-800/80 no-print">
        <div className="h-16 px-5 border-b border-white/[0.08] flex items-center gap-3">
          <div className="w-7 h-7 rounded-md bg-[#1E3A8A] border border-blue-400/30 flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4 text-white" />
          </div>
          <span className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap">
            Visioncampus
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {allowedNav.map((item) => {
            const Icon = item.icon;
            const active = activeNavItem.key === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveModule(item.key)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-white/10 text-white font-semibold shadow-[inset_2px_0_0_#60A5FA]'
                    : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-300' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/[0.08] space-y-3 bg-black/20">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-md bg-white/[0.08] border border-white/10 flex items-center justify-center text-xs font-semibold text-white shrink-0">
              {userInitials}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">{user.name}</div>
              <div className="text-[11px] text-blue-300 font-medium truncate">{ROLE_LABELS[user.role]}</div>
              <div className="text-[11px] font-mono text-slate-400 truncate">
                {user.department} · {user.roll_or_emp_id}
              </div>
            </div>
          </div>

          {user.role !== 'super_admin' && superAdminSession && (
            <button
              type="button"
              disabled={switchingRole}
              onClick={handleBackToSuperAdmin}
              className="w-full py-2 px-3 bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{switchingRole ? 'Returning...' : 'Back to Super Admin'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full py-2 px-3 border border-white/15 hover:bg-white/[0.08] text-xs font-medium text-slate-200 rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Switch Role / Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/60" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-64 max-w-full bg-[#0B1220] text-slate-200 h-full flex flex-col border-r border-slate-800/80 z-10">
            <div className="h-16 px-5 border-b border-white/[0.08] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-md bg-[#1E3A8A] border border-blue-400/30 flex items-center justify-center">
                  <Building2 className="w-4 h-4 text-white" />
                </div>
                <span className="font-display text-base font-bold text-white">Visioncampus</span>
              </div>
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1 text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
              {allowedNav.map((item) => {
                const Icon = item.icon;
                const active = activeNavItem.key === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setActiveModule(item.key);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-xs font-medium rounded-lg ${
                      active ? 'bg-white/10 text-white font-semibold shadow-[inset_2px_0_0_#60A5FA]' : 'text-slate-300 hover:bg-white/[0.05]'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-300' : 'text-slate-400'}`} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-white/[0.08] space-y-2 bg-black/20">
              {user.role !== 'super_admin' && superAdminSession && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleBackToSuperAdmin();
                  }}
                  className="w-full py-2 px-3 bg-[#1E3A8A] text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-2"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Super Admin</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full py-2 px-3 border border-white/15 text-xs font-medium text-slate-200 rounded-lg flex items-center justify-center gap-2"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Switch Role / Sign Out</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Corporate Top Bar */}
        <header className="h-16 bg-white/95 backdrop-blur-sm border-b border-blue-100 px-4 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-30 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-xs text-slate-500 truncate">
              <span>{settings.campus_name}</span>
              <span className="mx-2 text-slate-300">/</span>
              <span className="font-medium text-slate-600">{ROLE_LABELS[user.role]}</span>
              <span className="mx-2 text-slate-300">/</span>
              <span className="font-semibold text-slate-900">{activeNavItem.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="hidden sm:flex items-center gap-2.5 px-3 py-1.5 border border-blue-200 hover:border-[#1E3A8A] bg-[#EFF6FF] hover:bg-blue-100/70 text-xs text-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Search className="w-3.5 h-3.5 text-slate-400" />
              <span>Quick Jump</span>
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-white border border-slate-200 rounded text-slate-500">
                ⌘K
              </kbd>
            </button>
            {activeNavItem.key !== 'overview' && (
              <button
                type="button"
                onClick={() => setActiveModule('overview')}
                className="px-3 py-2 border border-slate-300 hover:bg-slate-50 text-xs font-medium text-slate-700 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Overview</span>
              </button>
            )}
            {user.role !== 'super_admin' && superAdminSession && (
              <button
                type="button"
                disabled={switchingRole}
                onClick={handleBackToSuperAdmin}
                className="px-3.5 py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{switchingRole ? 'Switching...' : 'Back to Super Admin'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadWorkspaceData(user)}
              disabled={loadingData}
              className="px-3 py-2 border border-slate-300 hover:bg-slate-50 text-xs font-medium text-slate-700 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{loadingData ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 max-w-[1440px] w-full mx-auto p-4 lg:p-8">
          {loadError && (
            <div className="mb-6 p-3.5 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-lg">
              {loadError}
            </div>
          )}

          {activeNavItem.key === 'overview' && (
            <OverviewWorkspace
              user={user}
              stats={stats}
              notifications={notifications}
              latecomers={latecomers}
              classrooms={classrooms}
              bookings={bookings}
              gatePasses={gatePasses}
              events={events}
              complaints={complaints}
              usersList={usersList}
              hallTicketsCount={hallTickets.length}
              libraryBooksCount={libraryBooks.length}
              canteenMenuCount={canteenMenu.length}
              examResultsCount={examResults.length}
              examResults={examResults}
              syllabusUnits={syllabusUnits}
              mockAttempts={mockAttempts}
              fees={fees}
              trainingTasksCount={trainingTasks.length}
              trainingCompletedCount={trainingSubmissions.filter((s) => s.user_id === user.id).length}
              calendarDaysCount={calendarDays.length}
              placementDrivesCount={placementDrives.length}
              feedbackCount={feedbackEntries.length}
              onNavigate={setActiveModule}
              onMarkNotificationRead={(id) => void handleMarkNotificationRead(id)}
              onBackToSuperAdmin={superAdminSession ? handleBackToSuperAdmin : undefined}
              onSwitchRole={(email) => void handleSwitchToAccount(email)}
            />
          )}

          {activeNavItem.key === 'latecomers' && (
            <LatecomerModule
              currentUser={user}
              latecomers={latecomers}
              usersList={usersList}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {(activeNavItem.key === 'classrooms' || activeNavItem.key === 'bookings') && (
            <ClassroomBookingModule
              mode={activeNavItem.key}
              currentUser={user}
              classrooms={classrooms}
              bookings={bookings}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {activeNavItem.key === 'gate_passes' && (
            <GatePassModule
              currentUser={user}
              gatePasses={gatePasses}
              settings={settings}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {activeNavItem.key === 'events' && (
            <EventManagementModule
              currentUser={user}
              events={events}
              registrations={registrations}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {activeNavItem.key === 'complaints' && (
            <ComplaintModule
              currentUser={user}
              complaints={complaints}
              usersList={usersList}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {activeNavItem.key === 'hall_tickets' && (
            <HallTicketModule
              currentUser={user}
              hallTickets={hallTickets}
              usersList={usersList}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {activeNavItem.key === 'library' && (
            <LibraryModule
              currentUser={user}
              books={libraryBooks}
              issues={libraryIssues}
              usersList={usersList}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {activeNavItem.key === 'canteen' && (
            <CanteenModule
              currentUser={user}
              menu={canteenMenu}
              orders={canteenOrders}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {activeNavItem.key === 'exam_results' && (
            <ExamResultModule
              currentUser={user}
              examResults={examResults}
              usersList={usersList}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {activeNavItem.key === 'fees' && (
            <FeesModule
              currentUser={user}
              fees={fees}
              usersList={usersList}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {activeNavItem.key === 'syllabus' && (
            <SyllabusModule
              currentUser={user}
              units={syllabusUnits}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {activeNavItem.key === 'placement_prep' && (
            <PlacementPrepModule
              currentUser={user}
              drives={placementDrives}
              applications={placementApplications}
              tasks={trainingTasks}
              submissions={trainingSubmissions}
              questions={aptitudeQuestions}
              attempts={mockAttempts}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {activeNavItem.key === 'academic_calendar' && (
            <AcademicCalendarModule
              currentUser={user}
              calendarDays={calendarDays}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {activeNavItem.key === 'feedback' && (
            <FeedbackModule
              currentUser={user}
              feedbackEntries={feedbackEntries}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {activeNavItem.key === 'users_depts' && (
            <UsersDepartmentsModule
              currentUser={user}
              users={usersList}
              departments={departments}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {activeNavItem.key === 'reports_audit' && (
            <ReportsAuditModule
              currentUserRole={user.role}
              auditLogs={auditLogs}
              latecomers={latecomers}
              gatePasses={gatePasses}
              complaints={complaints}
            />
          )}

          {activeNavItem.key === 'architecture' && (
            <ArchitectureVisualization currentUserRole={user.role} stats={stats} />
          )}

          {activeNavItem.key === 'settings' && (
            <SettingsModule settings={settings} onSave={handleSaveSettings} />
          )}
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        userRole={user.role}
        navItems={allowedNav}
        classrooms={classrooms}
        gatePasses={gatePasses}
        events={events}
        complaints={complaints}
        libraryBooks={libraryBooks}
        canteenMenu={canteenMenu}
        placementDrives={placementDrives}
        syllabusUnits={syllabusUnits}
        usersList={usersList}
        onNavigate={setActiveModule}
        onSwitchRole={user.role === 'super_admin' ? (email) => void handleSwitchToAccount(email) : undefined}
      />
    </div>
  );
}
