import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  BookOpenCheck,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock,
  DoorOpen,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  UtensilsCrossed,
  Wrench,
  X,
} from 'lucide-react';
import { apiFetch, getAuthToken, refreshSessionToken, setAuthToken, setSessionExpiredHandler } from './lib/api.ts';
import { LoginPortal } from './components/LoginPortal.tsx';
import { OverviewWorkspace } from './components/OverviewWorkspace.tsx';
import { CommandPalette } from './components/CommandPalette.tsx';
import { UsersDepartmentsModule } from './components/AdminModules.tsx';
import { LatecomerModule } from './components/modules/LatecomerModule.tsx';
import { ClassroomBookingModule } from './components/modules/ClassroomBookingModule.tsx';
import { GatePassModule } from './components/modules/GatePassModule.tsx';
import { EventManagementModule } from './components/modules/EventManagementModule.tsx';
import { ComplaintModule } from './components/modules/ComplaintModule.tsx';
import { LibraryModule } from './components/modules/LibraryModule.tsx';
import { CanteenModule } from './components/modules/CanteenModule.tsx';
import { ExamResultModule } from './components/modules/ExamResultModule.tsx';
import { SyllabusModule } from './components/modules/SyllabusModule.tsx';
import {
  ROLE_LABELS,
  type AppSettings,
  type CampusEvent,
  type CampusNotification,
  type CanteenMenuItem,
  type CanteenOrder,
  type Classroom,
  type Complaint,
  type Department,
  type EventRegistration,
  type ExamResult,
  type GatePass,
  type HallBooking,
  type LatecomerRecord,
  type LibraryBook,
  type LibraryIssue,
  type ModuleKey,
  type SyllabusNote,
  type SyllabusUnit,
  type UserProfile,
  type UserRole,
  type WalletTransaction,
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
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'security', 'student'],
  },
  {
    key: 'classrooms',
    label: 'Classrooms & Labs',
    icon: Building2,
    roles: ['super_admin', 'campus_admin'],
  },
  {
    key: 'bookings',
    label: 'Hall Booking',
    icon: ShieldCheck,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'event_coordinator'],
  },
  {
    key: 'gate_passes',
    label: 'ID Gate Pass & OD Letter',
    icon: DoorOpen,
    roles: ['super_admin', 'campus_admin', 'hod', 'student', 'security', 'faculty'],
  },
  {
    key: 'events',
    label: 'Events & QR Pass',
    icon: CalendarDays,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student', 'security', 'event_coordinator'],
  },
  {
    key: 'complaints',
    label: 'Complaints & Repair',
    icon: Wrench,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'security', 'event_coordinator', 'maintenance'],
  },
  {
    key: 'library',
    label: 'Campus Library',
    icon: BookOpen,
    roles: ['super_admin', 'campus_admin', 'student'],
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
    key: 'syllabus',
    label: 'Semester Syllabus',
    icon: BookOpenCheck,
    roles: ['super_admin', 'campus_admin', 'hod', 'faculty', 'student'],
  },
  {
    key: 'users_depts',
    label: 'Users & Departments',
    icon: Users,
    roles: ['super_admin', 'campus_admin'],
  },
];

const DEFAULT_SETTINGS: AppSettings = {
  campus_name: 'Visioncampus Institute of Technology',
  geofence_lat: 12.9716,
  geofence_lng: 80.2431,
  geofence_radius_m: 350,
  latecomer_cutoff_time: '08:20',
  ml_auto_triage: true,
};

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [activeModule, setActiveModule] = useState<ModuleKey>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [scannedGatePassToken, setScannedGatePassToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const gp = new URLSearchParams(window.location.search).get('gatepass');
    return gp?.trim() || null;
  });
  const [scannedEventSecret, setScannedEventSecret] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const ec = new URLSearchParams(window.location.search).get('event_checkin');
    return ec?.trim() || null;
  });
  const [scannedEventRegCode, setScannedEventRegCode] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const er = new URLSearchParams(window.location.search).get('event_reg');
    return er?.trim() || null;
  });
  const [publicVerifyData, setPublicVerifyData] = useState<{
    pass: GatePass;
    geofence: { campus_name: string; radius_m: number };
    verifiedAt: string;
  } | null>(null);
  const [publicVerifyLoading, setPublicVerifyLoading] = useState(false);
  const [publicVerifyError, setPublicVerifyError] = useState<string | null>(null);

  const [publicEventInfo, setPublicEventInfo] = useState<{ event: CampusEvent; campus_name: string } | null>(null);
  const [publicEventRegResult, setPublicEventRegResult] = useState<EventRegistration | null>(null);
  const [publicEventLoading, setPublicEventLoading] = useState(false);
  const [publicEventError, setPublicEventError] = useState<string | null>(null);
  const [extAttendeeName, setExtAttendeeName] = useState('');
  const [extAttendeeCollege, setExtAttendeeCollege] = useState('');
  const [extAttendeeRoll, setExtAttendeeRoll] = useState('');
  const [extAttendeeTeam, setExtAttendeeTeam] = useState('');
  const [extSubmitting, setExtSubmitting] = useState(false);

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
  const [libraryBooks, setLibraryBooks] = useState<LibraryBook[]>([]);
  const [libraryIssues, setLibraryIssues] = useState<LibraryIssue[]>([]);
  const [canteenMenu, setCanteenMenu] = useState<CanteenMenuItem[]>([]);
  const [canteenOrders, setCanteenOrders] = useState<CanteenOrder[]>([]);
  const [walletBalance, setWalletBalance] = useState<number>(0);
  const [walletTransactions, setWalletTransactions] = useState<WalletTransaction[]>([]);
  const [examResults, setExamResults] = useState<ExamResult[]>([]);
  const [syllabusUnits, setSyllabusUnits] = useState<SyllabusUnit[]>([]);
  const [syllabusNotes, setSyllabusNotes] = useState<SyllabusNote[]>([]);

  const loadWorkspaceData = useCallback(async (_currentUser: UserProfile) => {
    setLoadingData(true);
    setLoadError(null);
    try {
      const data = await apiFetch<{
        stats: typeof stats;
        settings: AppSettings;
        notifications: CampusNotification[];
        users: UserProfile[];
        departments: Department[];
        latecomers: LatecomerRecord[];
        classrooms: Classroom[];
        bookings: HallBooking[];
        gatePasses: GatePass[];
        events: CampusEvent[];
        registrations: EventRegistration[];
        complaints: Complaint[];
        canteenMenu: CanteenMenuItem[];
        canteenOrders: CanteenOrder[];
        walletBalance?: number;
        walletTransactions?: WalletTransaction[];
        libraryBooks: LibraryBook[];
        libraryIssues: LibraryIssue[];
        examResults: ExamResult[];
        syllabusUnits: SyllabusUnit[];
        syllabusNotes?: SyllabusNote[];
      }>('/api/workspace/bootstrap');

      setStats(data.stats);
      setSettings(data.settings);
      setNotifications(data.notifications);
      setUsersList(data.users);
      setDepartments(data.departments);
      setLatecomers(data.latecomers);
      setClassrooms(data.classrooms);
      setBookings(data.bookings);
      setGatePasses(data.gatePasses);
      setEvents(data.events);
      setRegistrations(data.registrations);
      setComplaints(data.complaints);
      setCanteenMenu(data.canteenMenu);
      setCanteenOrders(data.canteenOrders);
      setWalletBalance(Number(data.walletBalance ?? 0));
      setWalletTransactions(data.walletTransactions ?? []);
      setLibraryBooks(data.libraryBooks);
      setLibraryIssues(data.libraryIssues);
      setExamResults(data.examResults);
      setSyllabusUnits(data.syllabusUnits);
      setSyllabusNotes(data.syllabusNotes ?? []);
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

  const fetchPublicVerification = useCallback(async (token: string) => {
    setPublicVerifyLoading(true);
    setPublicVerifyError(null);
    try {
      const res = await fetch(`/api/gate-passes/verify/${encodeURIComponent(token)}`);
      const payload = (await res.json()) as {
        error?: string;
        pass?: GatePass;
        geofence?: { campus_name: string; radius_m: number };
        verifiedAt?: string;
      };
      if (!res.ok || !payload.pass || !payload.geofence) {
        throw new Error(payload.error || 'Gate pass verification failed');
      }
      setPublicVerifyData({
        pass: payload.pass,
        geofence: payload.geofence,
        verifiedAt: payload.verifiedAt || new Date().toISOString(),
      });
    } catch (err) {
      setPublicVerifyData(null);
      setPublicVerifyError(err instanceof Error ? err.message : 'Unable to verify QR token');
    } finally {
      setPublicVerifyLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!scannedGatePassToken) return;
    if (!user) {
      void fetchPublicVerification(scannedGatePassToken);
    } else if (['super_admin', 'campus_admin', 'hod', 'student', 'security', 'faculty'].includes(user.role)) {
      setActiveModule('gate_passes');
    }
  }, [scannedGatePassToken, user, fetchPublicVerification]);

  const clearScannedToken = useCallback(() => {
    setScannedGatePassToken(null);
    setPublicVerifyData(null);
    setPublicVerifyError(null);
    if (typeof window !== 'undefined' && window.location.search.includes('gatepass=')) {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.delete('gatepass');
      window.history.replaceState({}, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
    }
  }, []);

  const fetchPublicEventCheckin = useCallback(async (secret: string) => {
    setPublicEventLoading(true);
    setPublicEventError(null);
    try {
      const res = await fetch(`/api/events/verify-checkin/${encodeURIComponent(secret)}`);
      const payload = (await res.json()) as {
        error?: string;
        event?: CampusEvent;
        campus_name?: string;
      };
      if (!res.ok || !payload.event) {
        throw new Error(payload.error || 'Event QR verification failed');
      }
      setPublicEventInfo({
        event: payload.event,
        campus_name: payload.campus_name || 'Visioncampus Institute of Technology',
      });
    } catch (err) {
      setPublicEventInfo(null);
      setPublicEventError(err instanceof Error ? err.message : 'Unable to verify Event QR');
    } finally {
      setPublicEventLoading(false);
    }
  }, []);

  const fetchPublicEventReg = useCallback(async (regCode: string) => {
    setPublicEventLoading(true);
    setPublicEventError(null);
    try {
      const res = await fetch(`/api/event-registrations/verify/${encodeURIComponent(regCode)}`);
      const payload = (await res.json()) as { error?: string; registration?: EventRegistration };
      if (!res.ok || !payload.registration) {
        throw new Error(payload.error || 'Registration QR verification failed');
      }
      setPublicEventRegResult(payload.registration);
    } catch (err) {
      setPublicEventRegResult(null);
      setPublicEventError(err instanceof Error ? err.message : 'Unable to verify Registration QR');
    } finally {
      setPublicEventLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!scannedEventSecret && !scannedEventRegCode) return;
    if (!user) {
      if (scannedEventSecret) void fetchPublicEventCheckin(scannedEventSecret);
      if (scannedEventRegCode) void fetchPublicEventReg(scannedEventRegCode);
    } else if (['super_admin', 'campus_admin', 'hod', 'faculty', 'student', 'security', 'event_coordinator'].includes(user.role)) {
      setActiveModule('events');
    }
  }, [scannedEventSecret, scannedEventRegCode, user, fetchPublicEventCheckin, fetchPublicEventReg]);

  const clearScannedEventLinks = useCallback(() => {
    setScannedEventSecret(null);
    setScannedEventRegCode(null);
    setPublicEventInfo(null);
    setPublicEventRegResult(null);
    setPublicEventError(null);
    if (
      typeof window !== 'undefined' &&
      (window.location.search.includes('event_checkin=') || window.location.search.includes('event_reg='))
    ) {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.delete('event_checkin');
      nextUrl.searchParams.delete('event_reg');
      window.history.replaceState({}, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
    }
  }, []);

  const handlePublicExternalEventCheckin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scannedEventSecret) return;
    setExtSubmitting(true);
    setPublicEventError(null);
    try {
      const res = await fetch('/api/events/checkin-by-qr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          secret: scannedEventSecret,
          participant_type: 'external',
          participant_name: extAttendeeName,
          external_college: extAttendeeCollege,
          external_roll_id: extAttendeeRoll,
          team_name: extAttendeeTeam,
        }),
      });
      const payload = (await res.json()) as { error?: string; registration?: EventRegistration };
      if (!res.ok || !payload.registration) {
        throw new Error(payload.error || 'Unable to complete event check-in');
      }
      setPublicEventRegResult(payload.registration);
      setExtAttendeeName('');
      setExtAttendeeCollege('');
      setExtAttendeeRoll('');
      setExtAttendeeTeam('');
    } catch (err) {
      setPublicEventError(err instanceof Error ? err.message : 'Unable to check in');
    } finally {
      setExtSubmitting(false);
    }
  };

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

  // Keep active session fresh without interrupting work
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
      } catch {
        setAuthToken(null);
        setUser(null);
        setLoadError(null);
        setSessionNotice('Your session expired or the server restarted. Please sign in again.');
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
  }, [user]);

  const handleAuthenticated = (token: string, profile: UserProfile) => {
    setAuthToken(token);
    setUser(profile);
    setWalletBalance(Number(profile.wallet_balance ?? 0));
    setSessionNotice(null);
    setLoadError(null);
    lastRefreshAtRef.current = Date.now();
    if (
      scannedGatePassToken &&
      ['super_admin', 'campus_admin', 'hod', 'student', 'security', 'faculty'].includes(profile.role)
    ) {
      setActiveModule('gate_passes');
    } else if (
      (scannedEventSecret || scannedEventRegCode) &&
      ['super_admin', 'campus_admin', 'hod', 'faculty', 'student', 'security', 'event_coordinator'].includes(profile.role)
    ) {
      setActiveModule('events');
    } else {
      setActiveModule('overview');
    }
  };

  const handleSignOut = () => {
    setAuthToken(null);
    setUser(null);
    setWalletBalance(0);
    setWalletTransactions([]);
    setLoadError(null);
    setSessionNotice(null);
    setActiveModule('overview');
  };

  const handleMarkNotificationRead = async (id: number) => {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: 1 } : n)));
  };

  if (!user) {
    return (
      <>
        <LoginPortal onAuthenticated={handleAuthenticated} sessionNotice={sessionNotice} />
        {scannedGatePassToken && (
          <div
            className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-label="Live Gate Pass QR Verification"
          >
            <div className="bg-white border border-blue-200 rounded-xl max-w-lg w-full shadow-2xl overflow-hidden">
              <div className="px-5 py-3.5 bg-[#0B1220] text-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <QrCode className="w-4 h-4 text-blue-300" />
                  <div>
                    <div className="text-sm font-semibold">Live Gate Pass QR Verification</div>
                    <div className="text-[11px] font-mono text-slate-300">{scannedGatePassToken}</div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void fetchPublicVerification(scannedGatePassToken)}
                    disabled={publicVerifyLoading}
                    className="p-1.5 rounded-md bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                    title="Refresh live tracking"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${publicVerifyLoading ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={clearScannedToken}
                    className="p-1.5 rounded-md bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                    title="Close verification"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="p-5 space-y-4 text-xs">
                {publicVerifyLoading && !publicVerifyData && (
                  <div className="py-6 text-center text-slate-500">Verifying QR token &amp; fetching live tracking...</div>
                )}

                {publicVerifyError && (
                  <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg font-medium">
                    {publicVerifyError}
                  </div>
                )}

                {publicVerifyData && (
                  <>
                    <div className="flex items-start justify-between gap-3 bg-[#EFF6FF] border border-blue-200 rounded-lg p-3.5">
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                          <span className="text-sm font-bold text-slate-900">{publicVerifyData.pass.student_name}</span>
                        </div>
                        <div className="font-mono text-slate-600">
                          {publicVerifyData.pass.is_external_visitor === 1
                            ? `${publicVerifyData.pass.external_college || 'External'} · ${publicVerifyData.pass.visitor_roll_id || publicVerifyData.pass.qr_token}`
                            : `${publicVerifyData.pass.roll_or_emp_id || publicVerifyData.pass.qr_token} · ${publicVerifyData.pass.department}`}
                        </div>
                        <div className="text-slate-700">
                          {publicVerifyData.pass.pass_type}
                          {publicVerifyData.pass.destination ? ` → ${publicVerifyData.pass.destination}` : ''}
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-md font-semibold shrink-0 ${
                          publicVerifyData.pass.status === 'Rejected' || publicVerifyData.pass.status === 'Late Return'
                            ? 'bg-red-100 text-red-700'
                            : publicVerifyData.pass.status === 'Approved' ||
                                publicVerifyData.pass.status === 'Returned' ||
                                publicVerifyData.pass.status === 'Checked In'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {publicVerifyData.pass.status}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3 font-mono tabular-nums">
                      <div>
                        <div className="text-[10px] text-slate-500">Schedule</div>
                        <div className="font-semibold text-slate-900">
                          {publicVerifyData.pass.pass_date || ''} · {publicVerifyData.pass.departure_time}–{publicVerifyData.pass.expected_return}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Gate Movement</div>
                        <div className="font-semibold text-slate-900">
                          {publicVerifyData.pass.actual_exit_time ? `Out ${publicVerifyData.pass.actual_exit_time}` : 'Not exited'}
                          {publicVerifyData.pass.actual_return_time ? ` · In ${publicVerifyData.pass.actual_return_time}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-[#1E3A8A]" />
                        <span>Live Tracking Checkpoints ({publicVerifyData.pass.tracking_logs?.length || 0})</span>
                      </div>
                      {publicVerifyData.pass.tracking_logs && publicVerifyData.pass.tracking_logs.length > 0 ? (
                        <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                          {publicVerifyData.pass.tracking_logs.map((log) => (
                            <div
                              key={log.id}
                              className="flex items-start justify-between gap-2 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-2"
                            >
                              <div>
                                <div className="font-medium text-slate-800">{log.note}</div>
                                <div className="text-[10px] text-slate-500">
                                  By {log.recorded_by}
                                  {typeof log.distance_meters === 'number' ? ` · ${log.distance_meters}m from campus` : ''}
                                </div>
                              </div>
                              <span className="text-[10px] font-mono text-slate-500 shrink-0">
                                {new Date(log.created_at).toTimeString().slice(0, 5)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-slate-500 bg-slate-50 border border-slate-200 rounded-md p-2.5">
                          No gate or GPS checkpoints recorded yet. Sign in as Security, Campus Admin, or Student to scan or track live GPS.
                        </div>
                      )}
                    </div>

                    <div className="pt-1 flex items-center justify-between gap-2 border-t border-slate-100">
                      <span className="text-[11px] text-slate-500">
                        Sign in to scan gate exit/return or send live GPS pings.
                      </span>
                      <button
                        type="button"
                        onClick={clearScannedToken}
                        className="px-3.5 py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg cursor-pointer shrink-0"
                      >
                        Sign In to Act
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {(scannedEventSecret || scannedEventRegCode) && (
          <div
            className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-label="Live Event QR Attendance & Visitor Check-In"
          >
            <div className="bg-white border border-blue-200 rounded-xl max-w-lg w-full shadow-2xl overflow-hidden">
              <div className="px-5 py-3.5 bg-[#0B1220] text-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <QrCode className="w-4 h-4 text-blue-300" />
                  <div>
                    <div className="text-sm font-semibold">
                      {scannedEventSecret ? 'Event Attendance & Visitor Check-In' : 'Verified Event Pass & Certificate'}
                    </div>
                    <div className="text-[11px] font-mono text-slate-300">
                      {scannedEventSecret || scannedEventRegCode}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={clearScannedEventLinks}
                  className="p-1.5 rounded-md bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                  title="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4 text-xs">
                {publicEventLoading && !publicEventInfo && !publicEventRegResult && (
                  <div className="py-6 text-center text-slate-500">Loading event QR verification...</div>
                )}

                {publicEventError && (
                  <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg font-medium">
                    {publicEventError}
                  </div>
                )}

                {publicEventInfo && !publicEventRegResult && (
                  <>
                    <div className="bg-[#EFF6FF] border border-blue-200 rounded-lg p-3.5 space-y-1">
                      <div className="text-[11px] font-semibold text-[#1E3A8A] uppercase tracking-wider">
                        {publicEventInfo.campus_name}
                      </div>
                      <div className="text-sm font-bold text-slate-900">{publicEventInfo.event.title}</div>
                      <div className="font-mono text-slate-600">
                        {publicEventInfo.event.event_date} · {publicEventInfo.event.start_time}–{publicEventInfo.event.end_time} ·{' '}
                        {publicEventInfo.event.venue_room}
                      </div>
                      <div className="text-[11px] text-emerald-700 font-semibold">
                        Checked-in Attendees: {publicEventInfo.event.checked_in_count ?? 0} / {publicEventInfo.event.max_participants}
                      </div>
                    </div>

                    <form onSubmit={handlePublicExternalEventCheckin} className="space-y-3">
                      <div className="font-semibold text-slate-800">
                        Other-College / External Attendee Quick Check-In
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          type="text"
                          required
                          value={extAttendeeName}
                          onChange={(e) => setExtAttendeeName(e.target.value)}
                          placeholder="Your Full Name"
                          className="px-3 py-2 border border-blue-200 rounded-lg bg-white"
                        />
                        <input
                          type="text"
                          required
                          value={extAttendeeCollege}
                          onChange={(e) => setExtAttendeeCollege(e.target.value)}
                          placeholder="Your College Name (e.g. NIT Trichy)"
                          className="px-3 py-2 border border-blue-200 rounded-lg bg-white"
                        />
                        <input
                          type="text"
                          value={extAttendeeRoll}
                          onChange={(e) => setExtAttendeeRoll(e.target.value)}
                          placeholder="College Roll / ID No (e.g. NITT-24CS089)"
                          className="px-3 py-2 border border-blue-200 rounded-lg bg-white font-mono"
                        />
                        <input
                          type="text"
                          value={extAttendeeTeam}
                          onChange={(e) => setExtAttendeeTeam(e.target.value)}
                          placeholder="Team Name (optional)"
                          className="px-3 py-2 border border-blue-200 rounded-lg bg-white"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={clearScannedEventLinks}
                          className="text-slate-600 hover:underline cursor-pointer"
                        >
                          Campus student? Sign in instead
                        </button>
                        <button
                          type="submit"
                          disabled={extSubmitting}
                          className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
                        >
                          {extSubmitting ? 'Checking in...' : 'Mark Attendance & Get Certificate'}
                        </button>
                      </div>
                    </form>
                  </>
                )}

                {publicEventRegResult && (
                  <div className="space-y-3 text-center">
                    <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3.5 space-y-1 text-left">
                      <div className="flex items-center gap-1.5 text-emerald-800 font-bold text-sm">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>Attendance Verified!</span>
                      </div>
                      <div className="text-slate-900 font-semibold">{publicEventRegResult.participant_name}</div>
                      <div className="text-slate-600">
                        {publicEventRegResult.external_college
                          ? `${publicEventRegResult.external_college}${publicEventRegResult.external_roll_id ? ` · ${publicEventRegResult.external_roll_id}` : ''}`
                          : publicEventRegResult.department}
                      </div>
                      <div className="font-mono text-[11px] text-[#1E3A8A]">
                        Event: {publicEventRegResult.event_title} · Reg: {publicEventRegResult.registration_qr}
                      </div>
                      {publicEventRegResult.certificate_code && (
                        <div className="font-mono text-[11px] font-bold text-emerald-800">
                          Certificate ID: {publicEventRegResult.certificate_code}
                        </div>
                      )}
                    </div>

                    {publicEventRegResult.qr_data_url && (
                      <div className="flex justify-center">
                        <img
                          src={publicEventRegResult.qr_data_url}
                          alt={`Registration QR ${publicEventRegResult.registration_qr}`}
                          className="w-40 h-40 border border-blue-200 rounded-lg p-1.5 bg-white"
                        />
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={clearScannedEventLinks}
                      className="px-4 py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </>
    );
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

          <button
            type="button"
            onClick={handleSignOut}
            className="w-full py-2 px-3 border border-white/15 hover:bg-white/[0.08] text-xs font-medium text-slate-200 rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Logout</span>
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
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full py-2 px-3 border border-white/15 text-xs font-medium text-slate-200 rounded-lg flex items-center justify-center gap-2"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Logout</span>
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
            <button
              type="button"
              onClick={() => void loadWorkspaceData(user)}
              disabled={loadingData}
              className="px-3 py-2 border border-slate-300 hover:bg-slate-50 text-xs font-medium text-slate-700 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{loadingData ? 'Refreshing...' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="px-3 py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Logout</span>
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
              libraryBooksCount={libraryBooks.length}
              canteenMenuCount={canteenMenu.length}
              examResultsCount={examResults.length}
              examResults={examResults}
              syllabusUnits={syllabusUnits}
              onNavigate={setActiveModule}
              onRefresh={() => void loadWorkspaceData(user)}
              onMarkNotificationRead={(id) => void handleMarkNotificationRead(id)}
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
              events={events}
              usersList={usersList}
              settings={settings}
              initialScannedToken={scannedGatePassToken}
              onClearInitialScannedToken={clearScannedToken}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {activeNavItem.key === 'events' && (
            <EventManagementModule
              currentUser={user}
              events={events}
              registrations={registrations}
              gatePasses={gatePasses}
              classrooms={classrooms}
              initialEventSecret={scannedEventSecret}
              initialRegCode={scannedEventRegCode}
              onClearInitialEventLinks={clearScannedEventLinks}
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
              walletBalance={walletBalance}
              walletTransactions={walletTransactions}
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

          {activeNavItem.key === 'syllabus' && (
            <SyllabusModule
              currentUser={user}
              units={syllabusUnits}
              notes={syllabusNotes}
              onRefresh={() => void loadWorkspaceData(user)}
            />
          )}

          {activeNavItem.key === 'users_depts' && (
            <UsersDepartmentsModule
              currentUser={user}
              users={usersList}
              departments={departments}
              onRefresh={() => void loadWorkspaceData(user)}
              onUsersChange={setUsersList}
            />
          )}
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        navItems={allowedNav}
        classrooms={classrooms}
        gatePasses={gatePasses}
        events={events}
        complaints={complaints}
        libraryBooks={libraryBooks}
        canteenMenu={canteenMenu}
        syllabusUnits={syllabusUnits}
        usersList={usersList}
        onNavigate={setActiveModule}
      />
    </div>
  );
}
