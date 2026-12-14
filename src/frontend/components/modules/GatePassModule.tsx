import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  DoorOpen,
  Download,
  FileCheck2,
  MapPin,
  Maximize2,
  Navigation,
  Printer,
  QrCode,
  Radio,
  Search,
  ShieldCheck,
  Upload,
  VideoOff,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import {
  decodeQrFromImageFile,
  decodeQrFromVideoFrame,
  extractUniversalQrToken,
  isInternalPreviewHost,
} from '../../lib/qrScanner.ts';
import type { AppSettings, CampusEvent, GatePass, GatePassTrackingLog, UserProfile } from '../../../types/visioncampus.ts';

interface GatePassModuleProps {
  currentUser: UserProfile;
  gatePasses: GatePass[];
  events?: CampusEvent[];
  usersList?: UserProfile[];
  settings: AppSettings;
  initialScannedToken?: string | null;
  onClearInitialScannedToken?: () => void;
  onRefresh: () => void;
}

interface LookupResult {
  person: {
    id: number;
    name: string;
    email: string;
    role: string;
    department: string;
    roll_or_emp_id: string;
    phone: string;
    semester_or_designation: string;
    status: string;
  } | null;
  activePass: GatePass | null;
  passes: GatePass[];
  eventRegistrations?: Array<{
    id: number;
    event_id: number;
    participant_name: string;
    registration_qr: string;
    checked_in: number;
    checked_in_at: string | null;
    certificate_code: string | null;
    event_title: string;
    event_date: string;
    venue_room: string;
    event_status: string;
  }>;
  matchedRegistration?: {
    id: number;
    event_id: number;
    participant_name: string;
    registration_qr: string;
    checked_in: number;
    checked_in_at: string | null;
    certificate_code: string | null;
    is_external?: number;
    external_college?: string | null;
    external_roll_id?: string | null;
    event_title?: string;
    event_date?: string;
    venue_room?: string;
  } | null;
  matchedEvent?: {
    id: number;
    title: string;
    category: string;
    department: string;
    event_date: string;
    start_time: string;
    end_time: string;
    venue_room: string;
    max_participants: number;
    status: string;
    attendance_qr_secret: string;
    registered_count?: number;
    checked_in_count?: number;
  } | null;
}

function getLocalDateStr(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDurationSeconds(sec: number): string {
  const abs = Math.abs(Math.floor(sec));
  const h = String(Math.floor(abs / 3600)).padStart(2, '0');
  const m = String(Math.floor((abs % 3600) / 60)).padStart(2, '0');
  const s = String(abs % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toTimeString().slice(0, 5);
}

function extractGatePassCode(raw: string): string {
  return extractUniversalQrToken(raw);
}

async function getAccurateBrowserCoords(): Promise<{ lat?: number; lng?: number; error?: string }> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return { error: 'Browser GPS geolocation is unavailable' };
  }
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve({ error: 'GPS location request timed out' }), 4500);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        window.clearTimeout(timer);
        resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      (err) => {
        window.clearTimeout(timer);
        resolve({ error: err.message || 'Location permission denied' });
      },
      { enableHighAccuracy: true, timeout: 4000, maximumAge: 15000 }
    );
  });
}

export const GatePassModule: React.FC<GatePassModuleProps> = ({
  currentUser,
  gatePasses,
  events = [],
  usersList = [],
  settings,
  initialScannedToken,
  onClearInitialScannedToken,
  onRefresh,
}) => {
  const todayStr = getLocalDateStr(0);
  const tomorrowStr = getLocalDateStr(1);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Periodic background auto-sync every 15s for real-time pass status & tracking updates
  useEffect(() => {
    const id = window.setInterval(() => {
      void apiFetch('/api/gate-passes/auto-sync', { method: 'POST' })
        .then(() => onRefresh())
        .catch(() => {
          // ignore transient background poll errors
        });
    }, 15000);
    return () => window.clearInterval(id);
  }, [onRefresh]);

  // Pass creation mode & state (no lat/lng inputs — college location name + schedule only)
  const [targetUserId, setTargetUserId] = useState<string>('');
  const [presetMode, setPresetMode] = useState<'inter_college' | 'official'>('inter_college');
  const [passType, setPassType] = useState<GatePass['pass_type']>('Inter-College');
  const [passDate, setPassDate] = useState<string>(tomorrowStr);
  const [destination, setDestination] = useState<string>('');
  const [reason, setReason] = useState<string>('');
  const [departureTime, setDepartureTime] = useState<string>('09:00');
  const [expectedReturn, setExpectedReturn] = useState<string>('17:30');
  const [timerMinutes, setTimerMinutes] = useState<number>(510);
  const [applyFeedback, setApplyFeedback] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // External College Student Event QR Gate Entry (Campus Admin / Super Admin / Security)
  const availableEvents = events.filter((e) => e.status === 'Approved' || e.status === 'Pending Admin' || e.status === 'Pending HOD');
  const [visitorEventId, setVisitorEventId] = useState<string>(() => (availableEvents[0] ? String(availableEvents[0].id) : '1'));
  const [visitorName, setVisitorName] = useState<string>('');
  const [visitorCollege, setVisitorCollege] = useState<string>('');
  const [visitorRollId, setVisitorRollId] = useState<string>('');
  const [visitorFeedback, setVisitorFeedback] = useState<string | null>(null);
  const [visitorError, setVisitorError] = useState<string | null>(null);
  const [visitorBusy, setVisitorBusy] = useState(false);

  // HOD Student Verification notes & decision error state
  const [hodNotes, setHodNotes] = useState<Record<number, string>>({});
  const [decisionBusyId, setDecisionBusyId] = useState<number | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);

  // Registry filter
  const [listFilter, setListFilter] = useState<'all' | 'pending' | 'tracked' | 'external'>('all');

  // Security / Admin Gate Verification Desk & Camera/File QR Scanner
  const [qrInput, setQrInput] = useState<string>(
    gatePasses.find((g) => g.status === 'Approved' || g.status === 'Exited' || g.status === 'Checked In')?.roll_or_emp_id ||
      gatePasses.find((g) => g.status === 'Approved' || g.status === 'Exited' || g.status === 'Checked In')?.qr_token ||
      ''
  );
  const [lookupData, setLookupData] = useState<LookupResult | null>(null);
  const [scanResult, setScanResult] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [journeyBusyId, setJourneyBusyId] = useState<number | null>(null);
  const [enforceGeofence, setEnforceGeofence] = useState<boolean>(false);
  const [autoAdvanceOnScan, setAutoAdvanceOnScan] = useState<boolean>(false);
  const [eventVerifyId, setEventVerifyId] = useState<string>('');
  const [eventVerifyBusy, setEventVerifyBusy] = useState<boolean>(false);
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const qrFileInputRef = useRef<HTMLInputElement | null>(null);

  // Live GPS Tracking state (watchPosition)
  const [trackingPassId, setTrackingPassId] = useState<number | null>(null);
  const [liveTrackInfo, setLiveTrackInfo] = useState<{
    passId: number;
    distanceMeters: number;
    withinCampus: boolean;
    updatedAt: string;
    status: string;
  } | null>(null);
  const [trackBusyId, setTrackBusyId] = useState<number | null>(null);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [expandedLogsMap, setExpandedLogsMap] = useState<Record<number, boolean>>({});
  const watchIdRef = useRef<number | null>(null);
  const lastPingAtRef = useRef<number>(0);

  // QR Pass Enlarge / Download / Share Modal & OD Approval Letter Modal
  const [qrModalPass, setQrModalPass] = useState<GatePass | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [odLetterPass, setOdLetterPass] = useState<GatePass | null>(null);

  const isDirectAdmin = currentUser.role === 'super_admin' || currentUser.role === 'campus_admin';
  const canApply = ['super_admin', 'campus_admin', 'hod', 'faculty', 'student'].includes(currentUser.role);
  const canDecide = ['super_admin', 'campus_admin', 'hod', 'faculty'].includes(currentUser.role);
  const canScan = ['super_admin', 'campus_admin', 'security'].includes(currentUser.role);

  const stopCameraScanner = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  const stopLiveGpsWatch = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setTrackingPassId(null);
  }, []);

  useEffect(() => {
    return () => {
      stopCameraScanner();
      stopLiveGpsWatch();
    };
  }, [stopCameraScanner, stopLiveGpsWatch]);

  const selectableMembers = usersList.filter(
    (u) => u.status === 'active' && (isDirectAdmin || u.department === currentUser.department)
  );

  const selectPreset = (mode: 'inter_college' | 'official') => {
    setPresetMode(mode);
    setApplyFeedback(null);
    setApplyError(null);
    if (mode === 'inter_college') {
      setPassType('Inter-College');
      setPassDate(tomorrowStr);
      setDepartureTime('09:00');
      setExpectedReturn('17:30');
      setTimerMinutes(510);
    } else {
      setPassType('Official');
      setPassDate(todayStr);
      setDepartureTime('13:30');
      setExpectedReturn('17:30');
      setTimerMinutes(240);
    }
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setApplyFeedback(null);
    setApplyError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ id: number; qr_token: string; status: string }>('/api/gate-passes', {
        method: 'POST',
        body: JSON.stringify({
          target_user_id: currentUser.role !== 'student' && targetUserId ? Number(targetUserId) : undefined,
          pass_type: passType,
          pass_date: passDate,
          destination,
          reason,
          departure_time: departureTime,
          expected_return: expectedReturn,
          timer_minutes: timerMinutes,
          tracking_mode: 'geofence',
        }),
      });
      setReason('');
      setDestination('');
      setTargetUserId('');
      setApplyFeedback(
        res.status === 'Approved'
          ? `Pass ${res.qr_token} pre-verified & approved (${passDate}, ${departureTime}–${expectedReturn}). Tracker activates automatically at ${departureTime}.`
          : `Request ${res.qr_token} submitted -> ${res.status} (${passDate}, ${departureTime}–${expectedReturn}).`
      );
      onRefresh();
    } catch (err) {
      setApplyError(err instanceof Error ? err.message : 'Unable to submit pass request');
    } finally {
      setSubmitting(false);
    }
  };

  const handleIssueVisitorQr = async (e: React.FormEvent) => {
    e.preventDefault();
    setVisitorFeedback(null);
    setVisitorError(null);
    setVisitorBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; qr_token: string; pass: GatePass }>('/api/gate-passes/visitor-event-qr', {
        method: 'POST',
        body: JSON.stringify({
          event_id: Number(visitorEventId),
          student_name: visitorName,
          external_college: visitorCollege,
          visitor_roll_id: visitorRollId,
        }),
      });
      setVisitorName('');
      setVisitorCollege('');
      setVisitorRollId('');
      setQrInput(res.qr_token);
      setVisitorFeedback(
        `Event #${visitorEventId} Gate Entry QR ${res.qr_token} generated for ${res.pass.student_name} (${res.pass.external_college}).`
      );
      onRefresh();
    } catch (err) {
      setVisitorError(err instanceof Error ? err.message : 'Unable to issue external event visitor QR');
    } finally {
      setVisitorBusy(false);
    }
  };

  const handleDecision = async (id: number, status: 'Approved' | 'Rejected' | 'Forward' | 'Verified') => {
    setDecisionBusyId(id);
    setDecisionError(null);
    try {
      await apiFetch(`/api/gate-passes/${id}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          student_verified: status !== 'Rejected',
          student_verification_note: hodNotes[id] || undefined,
        }),
      });
      onRefresh();
    } catch (err) {
      setDecisionError(err instanceof Error ? err.message : 'Unable to update approval stage');
    } finally {
      setDecisionBusyId(null);
    }
  };

  const handleGeofenceCheck = async (passId: number, phase: 'exit' | 'return') => {
    setJourneyBusyId(passId);
    setScanError(null);
    setScanResult(null);
    try {
      const coords = await getAccurateBrowserCoords();
      const res = await apiFetch<{ ok: boolean; status: string; timeStr: string; distanceMeters?: number }>(
        `/api/gate-passes/${passId}/geofence-check`,
        {
          method: 'POST',
          body: JSON.stringify({ phase, lat: coords.lat, lng: coords.lng }),
        }
      );
      setScanResult(
        `Campus Geo-Fence ${phase.toUpperCase()} verified at ${res.timeStr} (${res.distanceMeters ?? 0}m) -> Status: ${res.status}. Notifications sent to Super Admin, Campus Admin & HOD.`
      );
      onRefresh();
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Unable to record geo-fence check');
    } finally {
      setJourneyBusyId(null);
    }
  };

  const sendLiveGpsPing = useCallback(
    async (passId: number, lat: number, lng: number, note?: string) => {
      setTrackBusyId(passId);
      setTrackError(null);
      try {
        const res = await apiFetch<{
          ok: boolean;
          status: string;
          transitionedToExited: boolean;
          distanceMeters: number;
          withinCampus: boolean;
        }>(`/api/gate-passes/${passId}/track`, {
          method: 'POST',
          body: JSON.stringify({ lat, lng, note }),
        });
        setLiveTrackInfo({
          passId,
          distanceMeters: res.distanceMeters,
          withinCampus: res.withinCampus,
          updatedAt: new Date().toTimeString().slice(0, 8),
          status: res.status,
        });
        if (res.transitionedToExited) {
          setScanResult(
            `Live GPS detected campus exit (${res.distanceMeters}m > ${settings.geofence_radius_m}m geo-fence) -> Pass transitioned to Exited.`
          );
        }
        onRefresh();
      } catch (err) {
        setTrackError(err instanceof Error ? err.message : 'Unable to send live GPS tracking ping');
      } finally {
        setTrackBusyId(null);
      }
    },
    [onRefresh, settings.geofence_radius_m]
  );

  const handleManualGpsPing = async (passId: number) => {
    setTrackBusyId(passId);
    setTrackError(null);
    const coords = await getAccurateBrowserCoords();
    if (typeof coords.lat !== 'number' || typeof coords.lng !== 'number') {
      setTrackBusyId(null);
      setTrackError(coords.error || 'Could not acquire device GPS location. Allow location access in browser.');
      return;
    }
    await sendLiveGpsPing(passId, coords.lat, coords.lng);
  };

  const toggleLiveGpsWatch = (passId: number) => {
    if (trackingPassId === passId) {
      stopLiveGpsWatch();
      return;
    }
    stopLiveGpsWatch();
    setTrackError(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setTrackError('Browser GPS geolocation is unavailable on this device.');
      return;
    }
    setTrackingPassId(passId);
    lastPingAtRef.current = 0;
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastPingAtRef.current < 8000) return;
        lastPingAtRef.current = now;
        void sendLiveGpsPing(passId, pos.coords.latitude, pos.coords.longitude);
      },
      (err) => {
        setTrackError(err.message || 'Live GPS tracking permission denied');
        stopLiveGpsWatch();
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );
  };

  const handleLookupId = useCallback(async (codeOverride?: string) => {
    const raw = (codeOverride ?? qrInput).trim();
    const code = extractGatePassCode(raw);
    if (!code) {
      setScanError('Enter or scan a College ID, Gate Pass QR, or Event QR Token.');
      return;
    }
    setScanError(null);
    setScanResult(null);
    try {
      const data = await apiFetch<LookupResult>(`/api/gate-passes/lookup?code=${encodeURIComponent(code)}`);
      setLookupData(data);
      if (data.matchedEvent) {
        setQrInput(data.matchedEvent.attendance_qr_secret);
        setScanResult(
          `Verified Event QR: "${data.matchedEvent.title}" (${data.matchedEvent.event_date} · ${data.matchedEvent.venue_room})`
        );
      } else if (data.person) {
        setQrInput(data.activePass?.qr_token || data.matchedRegistration?.registration_qr || data.person.roll_or_emp_id || code);
        setScanResult(
          `Verified Profile: ${data.person.name} (${data.person.roll_or_emp_id} · ${data.person.department}) — ${
            data.activePass
              ? `${data.activePass.pass_type} (${data.activePass.status})`
              : data.matchedRegistration
                ? `${data.matchedRegistration.event_title || 'Event'} (${data.matchedRegistration.checked_in ? 'Checked In' : 'Registered'})`
                : 'No active gate pass.'
          }`
        );
      }
    } catch (err) {
      setLookupData(null);
      setScanError(err instanceof Error ? err.message : 'ID / QR lookup failed');
    }
  }, [qrInput]);

  const handleScanAction = useCallback(
    async (action: 'auto' | 'entry' | 'exit' | 'return', tokenOverride?: string) => {
      const targetToken = extractGatePassCode((tokenOverride ?? qrInput).trim());
      if (!targetToken) {
        setScanError('Enter or select a College ID or Gate QR token first.');
        return;
      }
      setScanResult(null);
      setScanError(null);
      try {
        const coords = enforceGeofence ? await getAccurateBrowserCoords() : {};
        if (enforceGeofence && (typeof coords.lat !== 'number' || typeof coords.lng !== 'number')) {
          setScanError(coords.error || 'GPS location is required when Campus Geo-Fence Enforcement is enabled.');
          return;
        }
        const res = await apiFetch<Record<string, unknown>>('/api/gate-passes/scan', {
          method: 'POST',
          body: JSON.stringify({
            qr_input: targetToken,
            action,
            lat: coords.lat,
            lng: coords.lng,
            skip_geofence: !enforceGeofence,
          }),
        });
        const resolvedAction = String(res.actionTaken || action);
        const label = resolvedAction === 'entry' ? 'GATE ENTRY' : resolvedAction === 'exit' ? 'GATE EXIT' : 'GATE RETURN';
        setScanResult(
          `${res.isExternalVisitor ? 'Event Visitor QR' : 'Gate Pass'} ${label} recorded at ${res.timeStr} -> ${res.newStatus}${
            typeof res.distanceMeters === 'number' ? ` (${res.distanceMeters}m from campus)` : ''
          }`
        );
        onRefresh();
        if (targetToken) {
          try {
            const refreshed = await apiFetch<LookupResult>(`/api/gate-passes/lookup?code=${encodeURIComponent(targetToken)}`);
            setLookupData(refreshed);
          } catch {
            // keep existing lookup
          }
        }
      } catch (err) {
        setScanError(err instanceof Error ? err.message : 'Scan error');
      }
    },
    [enforceGeofence, onRefresh, qrInput]
  );

  const handleVerifyEventAttendance = useCallback(
    async (tokenOverride?: string) => {
      const targetToken = extractGatePassCode((tokenOverride ?? qrInput).trim());
      if (!targetToken) {
        setScanError('Scan or enter a Student ID, Gate Pass QR, or Event Registration QR first.');
        return;
      }
      setEventVerifyBusy(true);
      setScanResult(null);
      setScanError(null);
      try {
        const res = await apiFetch<{
          ok: boolean;
          participant_name: string;
          certificate_code: string;
          event_title?: string | null;
          from_gate_pass?: boolean;
          from_student_id?: boolean;
          gate_pass_token?: string | null;
          is_external?: boolean;
          external_college?: string | null;
          registration?: {
            registration_qr: string;
          };
        }>('/api/event-registrations/checkin', {
          method: 'POST',
          body: JSON.stringify({
            registration_qr: targetToken,
            ...(eventVerifyId ? { event_id: Number(eventVerifyId) } : {}),
          }),
        });
        const viaNote =
          res.from_gate_pass && res.gate_pass_token
            ? ` via Gate Pass ${res.gate_pass_token}`
            : res.from_student_id
              ? ' via Student ID'
              : '';
        setScanResult(
          `Event Attendance Verified: ${res.participant_name}${
            res.is_external && res.external_college ? ` (${res.external_college})` : ''
          }${viaNote}${res.event_title ? ` for "${res.event_title}"` : ''}. Certificate ${res.certificate_code} issued.`
        );
        onRefresh();
        const lookupCode = res.registration?.registration_qr || targetToken;
        try {
          const refreshed = await apiFetch<LookupResult>(`/api/gate-passes/lookup?code=${encodeURIComponent(lookupCode)}`);
          setLookupData(refreshed);
        } catch {
          // ignore lookup refresh failure
        }
      } catch (err) {
        setScanError(err instanceof Error ? err.message : 'Unable to verify event attendance');
      } finally {
        setEventVerifyBusy(false);
      }
    },
    [eventVerifyId, onRefresh, qrInput]
  );

  const handleDecodedQrPayload = useCallback(
    async (decodedText: string) => {
      const code = extractGatePassCode(decodedText);
      if (!code) {
        setScanError('Decoded QR payload was empty.');
        return;
      }
      setQrInput(code);
      if (/^VC-REG-/i.test(code) && canScan) {
        await handleVerifyEventAttendance(code);
        return;
      }
      if (autoAdvanceOnScan && canScan && !/^VC-EVT-/i.test(code)) {
        await handleScanAction('auto', code);
      } else if (canScan) {
        await handleLookupId(code);
      }
    },
    [autoAdvanceOnScan, canScan, handleLookupId, handleScanAction, handleVerifyEventAttendance]
  );

  useEffect(() => {
    if (!cameraActive) return;
    const stream = streamRef.current;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!stream || !video || !canvas) return;

    let cancelled = false;
    let busy = false;
    video.srcObject = stream;
    void video.play().catch(() => {
      // browser autoplay error handled by muted+playsInline
    });

    const tick = () => {
      if (cancelled || !streamRef.current) return;
      if (!busy) {
        busy = true;
        void decodeQrFromVideoFrame(video, canvas)
          .then((decoded) => {
            busy = false;
            if (cancelled) return;
            if (decoded) {
              stopCameraScanner();
              void handleDecodedQrPayload(decoded);
            } else {
              rafRef.current = window.requestAnimationFrame(tick);
            }
          })
          .catch(() => {
            busy = false;
            if (!cancelled) {
              rafRef.current = window.requestAnimationFrame(tick);
            }
          });
      } else {
        rafRef.current = window.requestAnimationFrame(tick);
      }
    };

    rafRef.current = window.requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [cameraActive, handleDecodedQrPayload, stopCameraScanner]);

  const startCameraScanner = async () => {
    setCameraError(null);
    setScanError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera access is not supported in this browser. Use "Scan QR Image" to upload a QR screenshot.');
      return;
    }
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
      } catch (firstErr) {
        if (firstErr instanceof DOMException && (firstErr.name === 'NotAllowedError' || firstErr.name === 'PermissionDeniedError')) {
          throw firstErr;
        }
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      streamRef.current = stream;
      setCameraActive(true);
    } catch (err) {
      stopCameraScanner();
      const msg = err instanceof Error ? err.message : 'Permission denied';
      setCameraError(
        `Camera access blocked (${msg}). Allow Camera permission in your browser address bar or open the app link in a new browser tab, or use "Scan QR Image" instead.`
      );
    }
  };

  const handleQrImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCameraError(null);
    setScanError(null);
    try {
      const decoded = await decodeQrFromImageFile(file);
      if (!decoded) {
        setScanError('No readable QR code detected in the uploaded image. Try cropping closer to the QR square.');
        return;
      }
      await handleDecodedQrPayload(decoded);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Unable to decode QR image file.');
    }
  };

  // Handle deep-linked ?gatepass=TOKEN when signed in
  useEffect(() => {
    if (!initialScannedToken) return;
    const code = extractGatePassCode(initialScannedToken);
    if (!code) return;
    if (canScan) {
      setQrInput(code);
      void handleLookupId(code);
    }
    const matched = gatePasses.find(
      (g) => g.qr_token.toLowerCase() === code.toLowerCase() || (g.visitor_roll_id || '').toLowerCase() === code.toLowerCase()
    );
    if (matched) {
      setQrModalPass(matched);
      onClearInitialScannedToken?.();
    }
  }, [initialScannedToken, canScan, gatePasses, handleLookupId, onClearInitialScannedToken]);

  const quickIdChips = Array.from(
    new Map(
      gatePasses
        .filter((g) => g.roll_or_emp_id || g.is_external_visitor === 1)
        .map((g) => [
          g.is_external_visitor === 1 ? g.qr_token : (g.roll_or_emp_id as string),
          {
            id: g.is_external_visitor === 1 ? g.qr_token : (g.roll_or_emp_id as string),
            name: g.is_external_visitor === 1 ? `${g.student_name.split(' ')[0]} (Evt #${g.event_id || 1})` : g.student_name.split(' ')[0],
          },
        ])
    ).values()
  ).slice(0, 6);

  const filteredPasses = gatePasses.filter((g) => {
    if (listFilter === 'pending') {
      return ['Pending', 'Pending Faculty', 'Pending HOD', 'Pending Campus Admin'].includes(g.status);
    }
    if (listFilter === 'tracked') {
      return g.status === 'Exited' || g.status === 'Late Return' || g.auto_tracked === 1;
    }
    if (listFilter === 'external') {
      return g.is_external_visitor === 1;
    }
    return true;
  });

  const stagePromptByRole: Record<string, string> = {
    student: 'Approval Chain: Your Request -> Faculty Verification -> HOD Student Verification -> Campus Admin Approval.',
    faculty: `Approval Chain (${currentUser.department}): Starts at HOD Student Verification -> Campus Admin Final Approval.`,
    hod: `HOD Request (${currentUser.department}): Student verification attached -> Sent directly to Campus Admin for approval.`,
    campus_admin: 'Campus Admin Direct Issuance: Pre-verified immediately with GPS Campus Geo-Fence Auto-Tracking.',
    super_admin: 'Super Admin Direct Issuance: Pre-verified immediately with GPS Campus Geo-Fence Auto-Tracking.',
  };

  return (
    <div className="space-y-6">
      {/* Section 1: Digital Gate Pass Request & Scheduled Auto-Tracker (No Lat/Lng UI) */}
      {canApply && (
        <form
          onSubmit={handleApply}
          className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4"
        >
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-blue-200 pb-3">
            <div className="flex items-center gap-2.5">
              <DoorOpen className="w-4 h-4 text-[#1E3A8A] shrink-0" />
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Digital Gate Pass &amp; Auto-Tracked College Location Request
                </h2>
                <p className="text-xs text-slate-600">
                  {stagePromptByRole[currentUser.role] || stagePromptByRole.student}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-blue-200 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => selectPreset('inter_college')}
                className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  presetMode === 'inter_college' ? 'bg-[#1E3A8A] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Other-College Event (Auto-Track)
              </button>
              <button
                type="button"
                onClick={() => selectPreset('official')}
                className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  presetMode === 'official' ? 'bg-[#1E3A8A] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Official Duty / Medical
              </button>
            </div>
          </div>

          {passDate > todayStr && (
            <div className="flex items-start gap-2 bg-white border border-blue-200 rounded-lg px-3.5 py-2.5 text-xs text-slate-700">
              <MapPin className="w-4 h-4 text-[#1E3A8A] shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-[#1E3A8A]">Pre-Day Verification &amp; Scheduled Auto-Tracker:</span>{' '}
                Because travel is scheduled for <span className="font-mono font-semibold">{passDate}</span>, complete verification today. On{' '}
                <span className="font-mono font-semibold">{passDate}</span> at{' '}
                <span className="font-mono font-semibold">{departureTime}</span>, the campus GPS geo-fence tracker starts automatically until{' '}
                <span className="font-mono font-semibold">{expectedReturn}</span> and alerts Super Admin, Campus Admin &amp; HOD — no lat/lng input needed.
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <label className="block">
              <span className="text-slate-700 font-medium">Pass Category</span>
              <select
                value={passType}
                onChange={(e) => {
                  const val = e.target.value as GatePass['pass_type'];
                  setPassType(val);
                  if (val === 'Inter-College') {
                    setPassDate(tomorrowStr);
                    setTimerMinutes(510);
                  } else {
                    setTimerMinutes(240);
                  }
                }}
                className="mt-1 w-full px-3 py-2 border border-blue-200 rounded-lg bg-white"
              >
                <option value="Inter-College">Other-College Event (Geo-Fence + OD)</option>
                <option value="Medical">Medical</option>
                <option value="Official">Official Duty</option>
              </select>
            </label>

            <label className="block">
              <span className="text-slate-700 font-medium">
                {passType === 'Inter-College' ? 'Event / Travel Date' : 'Pass Date'}
              </span>
              <input
                type="date"
                required
                value={passDate}
                onChange={(e) => setPassDate(e.target.value)}
                className="mt-1 w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg font-mono tabular-nums"
              />
            </label>

            <label className="block">
              <span className="text-slate-700 font-medium">
                College Location / Destination
              </span>
              <input
                type="text"
                required={passType === 'Inter-College'}
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="e.g. Anna University CEG, Chennai"
                className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
              />
            </label>

            <label className="block sm:col-span-2">
              <span className="text-slate-700 font-medium">
                {passType === 'Inter-College' ? 'Event Name & Participation Reason' : 'Valid Reason'}
              </span>
              <input
                type="text"
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={
                  passType === 'Inter-College'
                    ? 'e.g. Inter-College AI Hackathon — pre-day verified auto-tracked OD'
                    : 'Valid reason for stepping outside campus'
                }
                className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs items-end">
            <label className="block">
              <span className="text-slate-700 font-medium">Reported Departure / Go Time</span>
              <input
                type="time"
                required
                value={departureTime}
                onChange={(e) => {
                  setDepartureTime(e.target.value);
                }}
                className="mt-1 w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg font-mono tabular-nums"
              />
            </label>

            <label className="block">
              <span className="text-slate-700 font-medium">Reported Return Time</span>
              <input
                type="time"
                required
                value={expectedReturn}
                onChange={(e) => setExpectedReturn(e.target.value)}
                className="mt-1 w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg font-mono tabular-nums"
              />
            </label>

            {currentUser.role !== 'student' ? (
              <label className="block">
                <span className="text-slate-700 font-medium">For Student / Member</span>
                <select
                  value={targetUserId}
                  onChange={(e) => setTargetUserId(e.target.value)}
                  className="mt-1 w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg"
                >
                  <option value="">Self ({currentUser.name})</option>
                  {selectableMembers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.roll_or_emp_id} · {m.department})
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <div className="px-3 py-2 bg-white border border-blue-200 rounded-lg text-slate-600">
                <div className="text-[11px] text-slate-400">Applicant</div>
                <div className="font-semibold text-slate-900">
                  {currentUser.name} ({currentUser.roll_or_emp_id})
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 bg-[#1E3A8A] hover:bg-[#172554] disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer whitespace-nowrap"
            >
              {submitting
                ? 'Submitting...'
                : isDirectAdmin
                  ? 'Issue Approved Geo-Tracked Pass'
                  : currentUser.role === 'student'
                    ? 'Request Faculty Verification'
                    : currentUser.role === 'faculty'
                      ? 'Send to HOD Verification'
                      : 'Send to Campus Admin'}
            </button>
          </div>

          {applyFeedback && (
            <div className="p-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium rounded-lg">
              {applyFeedback}
            </div>
          )}
          {applyError && (
            <div className="p-2.5 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-lg">
              {applyError}
            </div>
          )}
        </form>
      )}

      {/* Section 2: External College Student Event QR Gate Entry (Campus Admin / Super Admin / Security) */}
      {canScan && (
        <form
          onSubmit={handleIssueVisitorQr}
          className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-blue-200 pb-3">
            <div className="flex items-center gap-2">
              <QrCode className="w-4 h-4 text-[#1E3A8A]" />
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Other-College Event Student QR Gate Entry (By Event ID)
                </h2>
                <p className="text-xs text-slate-600">
                  Issue &amp; verify QR gate entry passes for external college students participating in campus events using their Event ID.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs items-end">
            <label className="block lg:col-span-2">
              <span className="text-slate-700 font-medium">Campus Event ID</span>
              {availableEvents.length > 0 ? (
                <select
                  value={visitorEventId}
                  onChange={(e) => setVisitorEventId(e.target.value)}
                  className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
                >
                  {availableEvents.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      Event #{ev.id} · {ev.title} ({ev.event_date})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="number"
                  min={1}
                  required
                  value={visitorEventId}
                  onChange={(e) => setVisitorEventId(e.target.value)}
                  placeholder="Event ID (e.g. 1)"
                  className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono"
                />
              )}
            </label>

            <label className="block">
              <span className="text-slate-700 font-medium">External Student Name</span>
              <input
                type="text"
                required
                value={visitorName}
                onChange={(e) => setVisitorName(e.target.value)}
                placeholder="e.g. Karthik Subramanian"
                className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
              />
            </label>

            <label className="block">
              <span className="text-slate-700 font-medium">Other College Name</span>
              <input
                type="text"
                required
                value={visitorCollege}
                onChange={(e) => setVisitorCollege(e.target.value)}
                placeholder="e.g. NIT Trichy"
                className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
              />
            </label>

            <div className="flex gap-2 items-end">
              <label className="block flex-1">
                <span className="text-slate-700 font-medium">Student ID / Reg No</span>
                <input
                  type="text"
                  required
                  value={visitorRollId}
                  onChange={(e) => setVisitorRollId(e.target.value)}
                  placeholder="NITT-24CS089"
                  className="mt-1 w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg font-mono"
                />
              </label>
              <button
                type="submit"
                disabled={visitorBusy}
                className="px-3.5 py-2 bg-[#1E3A8A] hover:bg-[#172554] disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer whitespace-nowrap"
              >
                {visitorBusy ? 'Generating...' : 'Generate Event QR'}
              </button>
            </div>
          </div>

          {visitorFeedback && (
            <div className="p-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium rounded-lg">
              {visitorFeedback}
            </div>
          )}
          {visitorError && (
            <div className="p-2.5 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-lg">
              {visitorError}
            </div>
          )}
        </form>
      )}

      {/* Section 3: Campus Gate Desk — Real Camera / Image QR Scanner, College ID & Campus Geo-Fence */}
      {canScan && (
        <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-blue-200 pb-3">
            <div className="flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#1E3A8A]" />
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Live QR Camera Scanner &amp; Gate Desk (ID Card, Event QR &amp; Geo-Fence)
                </h2>
                <p className="text-xs text-slate-600">
                  Scan a real Gate Pass QR via camera or QR image file, or enter a College ID / Token to verify &amp; track gate movement.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {cameraActive ? (
                <button
                  type="button"
                  onClick={stopCameraScanner}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white font-semibold rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <VideoOff className="w-3.5 h-3.5" />
                  <span>Stop Camera</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void startCameraScanner()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Scan QR with Camera</span>
                </button>
              )}

              <input
                ref={qrFileInputRef}
                type="file"
                accept="image/*"
                onChange={handleQrImageFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => qrFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-blue-200 hover:border-[#1E3A8A] text-[#1E3A8A] font-semibold rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Scan QR Image</span>
              </button>
            </div>
          </div>

          {cameraActive && (
            <div className="bg-slate-950 rounded-xl p-3 flex flex-col sm:flex-row items-center gap-4 border border-slate-800">
              <video
                ref={videoRef}
                muted
                playsInline
                className="w-full sm:w-64 h-48 object-cover rounded-lg border border-blue-400/40 bg-black"
              />
              <canvas ref={canvasRef} className="hidden" />
              <div className="text-xs text-slate-200 space-y-1.5">
                <div className="font-semibold text-blue-300 flex items-center gap-1.5">
                  <QrCode className="w-4 h-4" />
                  <span>Point camera at Student or Visitor Gate Pass QR code</span>
                </div>
                <p className="text-slate-400">
                  Real-time QR decoding is running. Once recognized, the pass token is extracted automatically and verified against live database status.
                </p>
              </div>
            </div>
          )}

          {cameraError && (
            <div className="p-2.5 bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium rounded-lg">
              {cameraError}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
            <div className="lg:col-span-5 space-y-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={qrInput}
                  onChange={(e) => setQrInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleLookupId();
                    }
                  }}
                  placeholder="Scan QR link/token or College ID (e.g. 24CSE1042)"
                  className="flex-1 px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono"
                />
                <button
                  type="button"
                  onClick={() => void handleLookupId()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>Lookup</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3 bg-white border border-blue-200 rounded-lg px-3 py-2 text-[11px] text-slate-700">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enforceGeofence}
                    onChange={(e) => setEnforceGeofence(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Enforce Campus GPS Geo-Fence ({settings.geofence_radius_m}m)</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoAdvanceOnScan}
                    onChange={(e) => setAutoAdvanceOnScan(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Auto-Record Gate Step on QR Scan</span>
                </label>
              </div>

              {quickIdChips.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500">Quick Scan:</span>
                  {quickIdChips.map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => {
                        setQrInput(chip.id);
                        void handleLookupId(chip.id);
                      }}
                      className="px-2 py-1 bg-white border border-blue-200 hover:border-[#1E3A8A] rounded text-[11px] font-mono text-slate-700 cursor-pointer"
                    >
                      {chip.id} · {chip.name}
                    </button>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-3 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleScanAction('auto')}
                  className="py-2 px-2.5 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Auto Scan Step
                </button>
                <button
                  type="button"
                  onClick={() => void handleScanAction('entry')}
                  className="py-2 px-2.5 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Verify Entry
                </button>
                <button
                  type="button"
                  onClick={() => void handleScanAction('exit')}
                  className="py-2 px-2.5 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Verify Exit
                </button>
              </div>

              <div className="bg-white border border-blue-200 rounded-lg p-2.5 space-y-2">
                <div className="text-[11px] font-semibold text-slate-800">
                  Event Attendance Verification (Student ID / Any Gate Pass / Event QR)
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    value={eventVerifyId}
                    onChange={(e) => setEventVerifyId(e.target.value)}
                    className="flex-1 px-2.5 py-1.5 bg-slate-50 border border-blue-200 rounded-md text-[11px]"
                  >
                    <option value="">Auto-detect Event (Registered / First Approved)</option>
                    {events
                      .filter((ev) => ev.status === 'Approved')
                      .map((ev) => (
                        <option key={ev.id} value={ev.id}>
                          Event #{ev.id} · {ev.title}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    disabled={eventVerifyBusy}
                    onClick={() => void handleVerifyEventAttendance()}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{eventVerifyBusy ? 'Verifying...' : 'Verify Event Attendance'}</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 bg-white border border-blue-200 rounded-lg p-4 space-y-3">
              {scanResult && (
                <div className="p-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium rounded-lg">
                  {scanResult}
                </div>
              )}
              {scanError && (
                <div className="p-2.5 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-lg">
                  {scanError}
                </div>
              )}

              {lookupData?.matchedEvent ? (
                <div className="space-y-2.5 bg-[#EFF6FF] border border-blue-200 rounded-lg p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-semibold text-[#1E3A8A] uppercase tracking-wider">
                        Event Attendance QR Scanned
                      </div>
                      <div className="text-sm font-bold text-slate-900 mt-0.5">{lookupData.matchedEvent.title}</div>
                      <div className="text-[11px] font-mono text-slate-600 mt-0.5">
                        {lookupData.matchedEvent.event_date} · {lookupData.matchedEvent.start_time}–{lookupData.matchedEvent.end_time} · {lookupData.matchedEvent.venue_room}
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
                      {lookupData.matchedEvent.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-700">
                    Checked In: <span className="font-mono font-semibold">{lookupData.matchedEvent.checked_in_count ?? 0}</span> /{' '}
                    <span className="font-mono">{lookupData.matchedEvent.max_participants}</span> · Secret:{' '}
                    <span className="font-mono text-[#1E3A8A]">{lookupData.matchedEvent.attendance_qr_secret}</span>
                  </div>
                </div>
              ) : lookupData?.person ? (
                <div className="space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 border-b border-slate-100 pb-2.5">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">
                        {lookupData.person.name}{' '}
                        <span className="font-mono text-xs text-[#1E3A8A]">({lookupData.person.roll_or_emp_id})</span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {lookupData.person.department} · {lookupData.person.semester_or_designation} · {lookupData.person.phone}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-semibold text-emerald-700">Verified on Gate Desk</span>
                      {!lookupData.activePass && (
                        <button
                          type="button"
                          disabled={eventVerifyBusy}
                          onClick={() => void handleVerifyEventAttendance(lookupData.person!.roll_or_emp_id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold rounded-md cursor-pointer whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Mark Event Attendance</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {lookupData.activePass && (
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs bg-[#EFF6FF] border border-blue-100 rounded-lg p-3">
                      <div className="space-y-0.5">
                        <div className="font-semibold text-slate-900">
                          {lookupData.activePass.pass_type} · {lookupData.activePass.status}
                          {lookupData.activePass.destination ? ` · ${lookupData.activePass.destination}` : ''}
                        </div>
                        <div className="text-slate-600">{lookupData.activePass.reason}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          Token: {lookupData.activePass.qr_token} · Window {lookupData.activePass.departure_time}–{lookupData.activePass.expected_return}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setQrModalPass(lookupData.activePass)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-blue-200 hover:border-[#1E3A8A] text-[#1E3A8A] font-semibold rounded-md cursor-pointer whitespace-nowrap"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>QR &amp; Track</span>
                        </button>
                        <button
                          type="button"
                          disabled={eventVerifyBusy}
                          onClick={() =>
                            void handleVerifyEventAttendance(lookupData.activePass?.qr_token || lookupData.person!.roll_or_emp_id)
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold rounded-md cursor-pointer whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Mark Event Attendance</span>
                        </button>
                        {(lookupData.activePass.pass_type === 'Inter-College' || lookupData.activePass.pass_type === 'Official') &&
                          ['Approved', 'Exited', 'Returned'].includes(lookupData.activePass.status) && (
                            <button
                              type="button"
                              onClick={() => setOdLetterPass(lookupData.activePass)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-md cursor-pointer whitespace-nowrap"
                            >
                              <FileCheck2 className="w-3.5 h-3.5" />
                              <span>OD Letter</span>
                            </button>
                          )}
                      </div>
                    </div>
                  )}

                  {lookupData.eventRegistrations && lookupData.eventRegistrations.length > 0 && (
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                      <div className="text-[11px] font-semibold text-slate-700 uppercase tracking-wider">
                        Event Attendance Records ({lookupData.eventRegistrations.length})
                      </div>
                      <div className="space-y-1.5">
                        {lookupData.eventRegistrations.slice(0, 3).map((er) => (
                          <div
                            key={er.id}
                            className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded px-2.5 py-1.5 text-[11px]"
                          >
                            <div>
                              <span className="font-semibold text-slate-900">{er.event_title}</span>{' '}
                              <span className="font-mono text-slate-500">({er.registration_qr})</span>
                            </div>
                            {er.checked_in ? (
                              <span className="text-emerald-700 font-semibold font-mono">
                                Verified{er.certificate_code ? ` · ${er.certificate_code}` : ''}
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={eventVerifyBusy}
                                onClick={() => void handleVerifyEventAttendance(er.registration_qr)}
                                className="px-2 py-0.5 bg-teal-700 hover:bg-teal-800 text-white font-semibold rounded cursor-pointer"
                              >
                                Verify Attendance
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-xs text-slate-600">
                  Use the camera scanner, upload a QR pass image, or enter a College ID (<span className="font-mono font-semibold text-[#1E3A8A]">24CSE1042</span>), Student Gate Pass (<span className="font-mono font-semibold text-[#1E3A8A]">VC-GP-2026-8841A</span>), External Event QR (<span className="font-mono font-semibold text-[#1E3A8A]">VC-EXT-2026-EVT1A</span>), or Event Registration QR (<span className="font-mono font-semibold text-[#1E3A8A]">VC-REG-...</span>) to verify gate movement or event attendance.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Section 4: Active Gate Passes, 4-Stage Approval Stepper & Scheduled Auto-Tracker */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Gate Passes, Multi-Stage Approvals &amp; Scheduled Geo-Tracker ({filteredPasses.length})
            </h2>
            <p className="text-xs text-slate-600">
              Student → Faculty → HOD (Student Verification) → Campus Admin · Automatic Exit/Return Tracking &amp; Notifications
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-blue-200 rounded-lg text-xs">
            {(
              [
                ['all', 'All Passes'],
                ['pending', 'Awaiting Approval'],
                ['tracked', 'Auto-Tracked / Exited'],
                ['external', 'Event Visitor QR'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setListFilter(key)}
                className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap cursor-pointer ${
                  listFilter === key ? 'bg-[#1E3A8A] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {decisionError && (
          <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-lg">
            {decisionError}
          </div>
        )}

        {trackError && (
          <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-lg">
            {trackError}
          </div>
        )}

        {liveTrackInfo && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium rounded-lg flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-emerald-700 animate-pulse shrink-0" />
              <span>
                Live GPS Tracking Active (Pass #{liveTrackInfo.passId} · {liveTrackInfo.status}):{' '}
                <span className="font-mono font-semibold">{liveTrackInfo.distanceMeters}m</span> from campus center (
                {liveTrackInfo.withinCampus ? 'Inside Geo-Fence' : 'Outside Geo-Fence'}) · Last ping {liveTrackInfo.updatedAt}
              </span>
            </div>
            {trackingPassId && (
              <button
                type="button"
                onClick={stopLiveGpsWatch}
                className="px-2.5 py-1 bg-white border border-emerald-300 text-emerald-800 font-semibold rounded-md cursor-pointer"
              >
                Stop Tracking
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredPasses.map((g) => {
            const isOwner = g.user_id === currentUser.id;
            const isExternal = g.is_external_visitor === 1;
            const isOdApproved =
              !isExternal &&
              (g.pass_type === 'Inter-College' || g.pass_type === 'Official') &&
              ['Approved', 'Exited', 'Returned'].includes(g.status);
            const expiresMs = g.timer_expires_at ? Date.parse(g.timer_expires_at) : null;
            const remainingSec = expiresMs && g.status === 'Exited' ? Math.floor((expiresMs - nowMs) / 1000) : null;
            const isOverdue = remainingSec !== null && remainingSec < 0;
            const isUrgent = remainingSec !== null && remainingSec >= 0 && remainingSec <= 600;

            const stepFacultyDone = Boolean(g.faculty_verified_by) || ['Pending HOD', 'Pending Campus Admin', 'Approved', 'Exited', 'Returned', 'Late Return'].includes(g.status);
            const stepHodDone = Boolean(g.hod_verified_by || g.student_verified) && ['Pending Campus Admin', 'Approved', 'Exited', 'Returned', 'Late Return'].includes(g.status);
            const stepAdminDone = ['Approved', 'Exited', 'Returned', 'Late Return'].includes(g.status);

            const facultyCanVerify = canDecide && currentUser.role === 'faculty' && g.status === 'Pending Faculty';
            const hodCanVerify = canDecide && currentUser.role === 'hod' && (g.status === 'Pending HOD' || g.status === 'Pending');
            const adminCanApprove =
              canDecide &&
              isDirectAdmin &&
              ['Pending Faculty', 'Pending HOD', 'Pending Campus Admin', 'Pending'].includes(g.status);

            return (
              <div key={g.id} className="bg-white border border-blue-200 rounded-lg p-4 flex items-start justify-between gap-4">
                <div className="space-y-2 min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-[#1E3A8A]">
                      {isExternal
                        ? `EVENT #${g.event_id || 1} · ${g.qr_token}`
                        : g.roll_or_emp_id
                          ? `${g.roll_or_emp_id} · ${g.qr_token}`
                          : g.qr_token}
                    </span>
                    <span
                      className={`text-xs font-semibold ${
                        g.status === 'Late Return' || g.status === 'Rejected' || isOverdue
                          ? 'text-red-600'
                          : g.status === 'Returned' || g.status === 'Approved' || g.status === 'Checked In'
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                      }`}
                    >
                      {isOverdue
                        ? 'Return Overdue'
                        : g.status === 'Exited' && g.auto_tracked
                          ? 'Exited · Auto-Tracked'
                          : g.status}
                    </span>
                  </div>

                  <div className="text-sm font-semibold text-slate-900">
                    {g.student_name}{' '}
                    <span className="text-xs font-normal text-slate-500">
                      · {isExternal ? `${g.external_college || 'External College'} (${g.visitor_roll_id || 'Visitor'})` : g.department}
                      {g.pass_date ? ` · ${g.pass_date}` : ''}
                    </span>
                  </div>

                  <div className="text-xs text-slate-700 font-medium">
                    {g.pass_type}
                    {g.destination ? ` → ${g.destination}` : ''}
                  </div>
                  <div className="text-xs text-slate-600">{g.reason}</div>

                  {/* 4-Stage Approval Progress Bar for Campus Passes */}
                  {!isExternal && (
                    <div className="bg-slate-50 border border-slate-200 rounded-md p-2 text-[11px] space-y-1">
                      <div className="grid grid-cols-4 gap-1 font-medium">
                        <div className="text-emerald-700">1. Requested</div>
                        <div className={stepFacultyDone ? 'text-emerald-700' : g.status === 'Pending Faculty' ? 'text-amber-700 font-semibold' : 'text-slate-400'}>
                          2. Faculty {stepFacultyDone ? '✓' : ''}
                        </div>
                        <div className={stepHodDone ? 'text-emerald-700' : g.status === 'Pending HOD' ? 'text-amber-700 font-semibold' : 'text-slate-400'}>
                          3. HOD Verify {stepHodDone ? '✓' : ''}
                        </div>
                        <div className={stepAdminDone ? 'text-emerald-700' : g.status === 'Pending Campus Admin' ? 'text-amber-700 font-semibold' : 'text-slate-400'}>
                          4. Campus Admin {stepAdminDone ? '✓' : ''}
                        </div>
                      </div>
                      {g.student_verification_note && (
                        <div className="text-[11px] text-slate-600 flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3 text-emerald-700 shrink-0" />
                          <span>{g.student_verification_note}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Auto-Tracker & Geo-Fence Schedule Indicator */}
                  {!isExternal && (
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums pt-0.5">
                      <Clock className={`w-3.5 h-3.5 shrink-0 ${isOverdue ? 'text-red-600' : isUrgent ? 'text-amber-600' : 'text-[#1E3A8A]'}`} />
                      {remainingSec !== null ? (
                        <span className={isOverdue ? 'text-red-600 font-bold' : isUrgent ? 'text-amber-700 font-semibold' : 'text-[#1E3A8A] font-semibold'}>
                          {isOverdue
                            ? `OVERDUE +${formatDurationSeconds(remainingSec)}`
                            : `${formatDurationSeconds(remainingSec)} until return (${g.expected_return})`}
                        </span>
                      ) : g.status === 'Approved' ? (
                        <span className="text-[#1E3A8A] font-medium">
                          {g.pre_day_verified ? 'Pre-Day Verified · ' : ''}
                          Auto-tracks {g.pass_date || todayStr} at {g.departure_time}–{g.expected_return}
                        </span>
                      ) : (
                        <span className="text-slate-500">
                          Window: {g.departure_time}–{g.expected_return}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                    Schedule: {g.departure_time}–{g.expected_return}
                    {g.actual_exit_time ? ` · ${isExternal ? 'Gate Entry' : 'Exit'} ${g.actual_exit_time}` : ''}
                    {g.actual_return_time ? ` · ${isExternal ? 'Gate Exit' : 'Return'} ${g.actual_return_time}` : ''}
                    {g.geofence_verified === 1 && !isExternal ? ' · Geo-Fence OK' : ''}
                  </div>

                  {/* HOD Student Verification Note Input */}
                  {hodCanVerify && (
                    <div className="pt-1">
                      <input
                        type="text"
                        value={hodNotes[g.id] ?? ''}
                        onChange={(e) => setHodNotes((prev) => ({ ...prev, [g.id]: e.target.value }))}
                        placeholder="Student verification note (ID, attendance, parent/event proof confirmed)"
                        className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-blue-200 rounded-md"
                      />
                    </div>
                  )}

                  {/* Role-Based Stage & Tracking Action Buttons */}
                  <div className="pt-1 flex flex-wrap items-center gap-3 text-xs">
                    {facultyCanVerify && (
                      <>
                        <button
                          type="button"
                          disabled={decisionBusyId === g.id}
                          onClick={() => void handleDecision(g.id, 'Forward')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-md cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" /> Verify &amp; Send to HOD
                        </button>
                        <button
                          type="button"
                          disabled={decisionBusyId === g.id}
                          onClick={() => void handleDecision(g.id, 'Rejected')}
                          className="inline-flex items-center gap-1 text-red-600 font-semibold hover:underline cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" /> Reject
                        </button>
                      </>
                    )}

                    {hodCanVerify && (
                      <>
                        <button
                          type="button"
                          disabled={decisionBusyId === g.id}
                          onClick={() => void handleDecision(g.id, 'Verified')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-md cursor-pointer"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" /> Verify Student &amp; Request Campus Admin
                        </button>
                        <button
                          type="button"
                          disabled={decisionBusyId === g.id}
                          onClick={() => void handleDecision(g.id, 'Rejected')}
                          className="inline-flex items-center gap-1 text-red-600 font-semibold hover:underline cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" /> Reject
                        </button>
                      </>
                    )}

                    {adminCanApprove && (
                      <>
                        <button
                          type="button"
                          disabled={decisionBusyId === g.id}
                          onClick={() => void handleDecision(g.id, 'Approved')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-md cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" /> Approve Pass
                        </button>
                        <button
                          type="button"
                          disabled={decisionBusyId === g.id}
                          onClick={() => void handleDecision(g.id, 'Rejected')}
                          className="inline-flex items-center gap-1 text-red-600 font-semibold hover:underline cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" /> Reject
                        </button>
                      </>
                    )}

                    {/* External Event QR Gate Verification for Campus Admin & Security */}
                    {isExternal && canScan && g.status === 'Approved' && (
                      <button
                        type="button"
                        onClick={() => void handleScanAction('entry', g.qr_token)}
                        className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-md cursor-pointer"
                      >
                        <QrCode className="w-3.5 h-3.5" /> Verify Event Gate Entry (Check-In)
                      </button>
                    )}

                    {isExternal && canScan && g.status === 'Checked In' && (
                      <button
                        type="button"
                        onClick={() => void handleScanAction('exit', g.qr_token)}
                        className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-md cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" /> Record Visitor Gate Exit
                      </button>
                    )}

                    {/* Live GPS Tracking Controls (Owner / Security / Campus Admin / HOD) */}
                    {!isExternal &&
                      (isOwner || canScan || currentUser.role === 'hod') &&
                      ['Approved', 'Exited', 'Late Return'].includes(g.status) && (
                        <>
                          <button
                            type="button"
                            onClick={() => toggleLiveGpsWatch(g.id)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 font-semibold rounded-md cursor-pointer border ${
                              trackingPassId === g.id
                                ? 'bg-emerald-700 border-emerald-700 text-white'
                                : 'bg-white border-blue-200 hover:border-[#1E3A8A] text-[#1E3A8A]'
                            }`}
                          >
                            <Radio className={`w-3 h-3 ${trackingPassId === g.id ? 'animate-pulse' : ''}`} />
                            <span>{trackingPassId === g.id ? 'Stop Live GPS' : 'Start Live GPS'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={trackBusyId === g.id}
                            onClick={() => void handleManualGpsPing(g.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-blue-200 hover:border-[#1E3A8A] text-slate-700 font-semibold rounded-md cursor-pointer"
                          >
                            <Navigation className="w-3 h-3 text-[#1E3A8A]" />
                            <span>{trackBusyId === g.id ? 'Locating...' : 'Ping GPS Now'}</span>
                          </button>
                        </>
                      )}

                    {/* Automatic GPS Campus Geo-Fence Exit / Return Check */}
                    {!isExternal && (isOwner || canScan || currentUser.role === 'hod') && g.status === 'Approved' && (
                      <button
                        type="button"
                        disabled={journeyBusyId === g.id}
                        onClick={() => void handleGeofenceCheck(g.id, 'exit')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#EFF6FF] border border-blue-200 hover:border-[#1E3A8A] text-[#1E3A8A] font-semibold rounded-md cursor-pointer"
                      >
                        <MapPin className="w-3 h-3" />
                        <span>{journeyBusyId === g.id ? 'Checking...' : 'Geo-Fence Exit Now'}</span>
                      </button>
                    )}

                    {!isExternal && (isOwner || canScan || currentUser.role === 'hod') && (g.status === 'Exited' || g.status === 'Late Return') && !g.actual_return_time && (
                      <button
                        type="button"
                        disabled={journeyBusyId === g.id}
                        onClick={() => void handleGeofenceCheck(g.id, 'return')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 border border-emerald-200 hover:border-emerald-600 text-emerald-800 font-semibold rounded-md cursor-pointer"
                      >
                        <MapPin className="w-3 h-3" />
                        <span>{journeyBusyId === g.id ? 'Checking...' : 'Verify Return Inside Campus'}</span>
                      </button>
                    )}

                    {isOdApproved && (
                      <button
                        type="button"
                        onClick={() => setOdLetterPass(g)}
                        className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-md cursor-pointer"
                      >
                        <FileCheck2 className="w-3.5 h-3.5" />
                        <span>Digital OD Letter</span>
                      </button>
                    )}
                  </div>

                  {/* Live Tracking Checkpoints Timeline */}
                  {g.tracking_logs && g.tracking_logs.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-slate-700 flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-[#1E3A8A]" />
                          <span>Live Tracking Trail ({g.tracking_logs.length})</span>
                        </span>
                        {g.tracking_logs.length > 2 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedLogsMap((prev) => ({ ...prev, [g.id]: !prev[g.id] }))
                            }
                            className="text-[#1E3A8A] font-medium hover:underline cursor-pointer"
                          >
                            {expandedLogsMap[g.id] ? 'Show Less' : `View All (${g.tracking_logs.length})`}
                          </button>
                        )}
                      </div>
                      <div className="space-y-1">
                        {(expandedLogsMap[g.id] ? g.tracking_logs : g.tracking_logs.slice(0, 2)).map((log: GatePassTrackingLog) => (
                          <div
                            key={log.id}
                            className="flex items-start justify-between gap-2 bg-slate-50 border border-slate-200/80 rounded px-2 py-1 text-[11px]"
                          >
                            <div className="min-w-0">
                              <div className="text-slate-800 truncate">{log.note}</div>
                              <div className="text-[10px] text-slate-500">
                                {log.recorded_by}
                                {typeof log.distance_meters === 'number' ? ` · ${log.distance_meters}m` : ''}
                                {log.within_campus === 1 ? ' · Inside Campus' : ' · Off-Campus'}
                              </div>
                            </div>
                            <span className="font-mono text-[10px] text-slate-500 shrink-0">
                              {formatShortTime(log.created_at)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {g.qr_data_url && (
                  <div className="shrink-0 text-center space-y-1">
                    <button
                      type="button"
                      onClick={() => setQrModalPass(g)}
                      className="group relative block border border-slate-200 hover:border-[#1E3A8A] rounded-md bg-white p-1 cursor-pointer"
                      title="Click to enlarge, download, or copy QR verification link"
                    >
                      <img
                        src={g.qr_data_url}
                        alt={`Verification QR for ${g.qr_token}`}
                        className="w-24 h-24"
                      />
                      <span className="mt-1 inline-flex items-center justify-center gap-1 text-[10px] font-semibold text-[#1E3A8A] group-hover:underline">
                        <Maximize2 className="w-2.5 h-2.5" />
                        <span>Enlarge QR</span>
                      </span>
                    </button>
                    <div className="text-[10px] font-mono text-slate-500">
                      {isExternal ? `EVT #${g.event_id || 1}` : g.roll_or_emp_id || 'QR PASS'}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Enlarge / Share / Download Scannable Gate Pass QR Modal */}
      {qrModalPass && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Scannable Gate Pass QR Code"
        >
          <div className="bg-white border border-blue-200 rounded-xl max-w-md w-full shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#0B1220] text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <QrCode className="w-4 h-4 text-blue-300" />
                <div>
                  <div className="text-sm font-semibold">Live Scannable Gate Pass QR</div>
                  <div className="text-[11px] font-mono text-slate-300">{qrModalPass.qr_token}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQrModalPass(null)}
                className="p-1.5 rounded-md bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-center text-xs">
              <div className="space-y-0.5">
                <div className="text-base font-bold text-slate-900">{qrModalPass.student_name}</div>
                <div className="font-mono text-slate-600">
                  {qrModalPass.is_external_visitor === 1
                    ? `${qrModalPass.external_college || 'External'} · ${qrModalPass.visitor_roll_id || qrModalPass.qr_token}`
                    : `${qrModalPass.roll_or_emp_id || qrModalPass.qr_token} · ${qrModalPass.department}`}
                </div>
                <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#EFF6FF] text-[#1E3A8A] font-semibold mt-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    {qrModalPass.pass_type} · {qrModalPass.status}
                  </span>
                </div>
              </div>

              {qrModalPass.qr_data_url && (
                <div className="flex justify-center">
                  <img
                    src={qrModalPass.qr_data_url}
                    alt={`Full QR for ${qrModalPass.qr_token}`}
                    className="w-56 h-56 border-2 border-blue-200 rounded-xl p-2 bg-white shadow-sm"
                  />
                </div>
              )}

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-left space-y-1">
                {isInternalPreviewHost() ? (
                  <>
                    <div className="text-[10px] font-semibold text-slate-500 uppercase">
                      Visioncampus Pass Payload
                    </div>
                    <div className="font-mono text-[11px] text-[#1E3A8A] break-all whitespace-pre-line">
                      {`VISIONCAMPUS GATE PASS\nToken: ${qrModalPass.qr_token}\nName: ${qrModalPass.student_name}\nID: ${
                        qrModalPass.is_external_visitor === 1
                          ? qrModalPass.visitor_roll_id || qrModalPass.external_college || 'External'
                          : qrModalPass.roll_or_emp_id || qrModalPass.department
                      }\nType: ${qrModalPass.pass_type} | Status: ${qrModalPass.status}`}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-[10px] font-semibold text-slate-500 uppercase">
                      Verification &amp; Tracking URL
                    </div>
                    <div className="font-mono text-[11px] text-[#1E3A8A] break-all">
                      {`${window.location.origin}/?gatepass=${encodeURIComponent(qrModalPass.qr_token)}`}
                    </div>
                  </>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {qrModalPass.qr_data_url && (
                  <a
                    href={qrModalPass.qr_data_url}
                    download={`${qrModalPass.qr_token}.png`}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download QR PNG</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const copyValue = isInternalPreviewHost()
                      ? qrModalPass.qr_token
                      : `${window.location.origin}/?gatepass=${encodeURIComponent(qrModalPass.qr_token)}`;
                    void navigator.clipboard?.writeText(copyValue);
                    setCopiedToken(qrModalPass.qr_token);
                    window.setTimeout(() => setCopiedToken(null), 2000);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-white border border-blue-200 hover:border-[#1E3A8A] text-[#1E3A8A] font-semibold rounded-lg cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>
                    {copiedToken === qrModalPass.qr_token
                      ? 'Copied!'
                      : isInternalPreviewHost()
                      ? 'Copy Pass Token'
                      : 'Copy Verify Link'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Digitalized Approval On-Duty (OD) Letter Modal */}
      {odLetterPass && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Digital On-Duty Approval Letter"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full shadow-2xl overflow-hidden">
            <div className="print:hidden flex items-center justify-between gap-3 px-6 py-3 bg-[#EFF6FF] border-b border-blue-200">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <FileCheck2 className="w-4 h-4 text-[#1E3A8A]" />
                <span>Digitalized On-Duty (OD) Approval Letter</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print / Save PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOdLetterPass(null)}
                  className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>

            <div className="p-8 space-y-6 text-slate-900 text-sm leading-relaxed">
              <div className="border-b-2 border-[#1E3A8A] pb-4 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                <div>
                  <div className="font-display text-xl font-bold text-[#1E3A8A]">
                    {settings.campus_name}
                  </div>
                  <div className="text-xs text-slate-600">
                    Office of Academic Affairs &amp; Student Welfare · Digital On-Duty Authorization
                  </div>
                </div>
                <div className="text-left sm:text-right font-mono text-xs text-slate-600 tabular-nums">
                  <div>Ref: OD-{odLetterPass.qr_token}</div>
                  <div>Date: {odLetterPass.pass_date || todayStr}</div>
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                  Subject: Official On-Duty (OD) Permission for Inter-College Event
                </div>
                <div className="text-base font-semibold text-slate-900">
                  Bonafide &amp; Academic Attendance Duty Exemption Certificate
                </div>
              </div>

              <p className="text-slate-700">
                This is to certify that <span className="font-semibold text-slate-900">{odLetterPass.student_name}</span>{' '}
                (College ID: <span className="font-mono font-semibold text-[#1E3A8A]">{odLetterPass.roll_or_emp_id || 'Registered Student'}</span>),{' '}
                Department of <span className="font-semibold text-slate-900">{odLetterPass.department}</span>, is officially granted{' '}
                <span className="font-semibold text-emerald-700">On-Duty (OD) Approval</span> to attend and represent the institution at{' '}
                <span className="font-semibold text-slate-900">{odLetterPass.destination || 'the host institution event'}</span>.
              </p>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">Student Name &amp; ID</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {odLetterPass.student_name} ({odLetterPass.roll_or_emp_id || odLetterPass.qr_token})
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Department</div>
                  <div className="font-semibold text-slate-900 mt-0.5">{odLetterPass.department}</div>
                </div>
                <div>
                  <div className="text-slate-500">Host College Location</div>
                  <div className="font-semibold text-slate-900 mt-0.5">{odLetterPass.destination || 'Inter-College Venue'}</div>
                </div>
                <div>
                  <div className="text-slate-500">Event Date &amp; Tracked Hours</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                    {odLetterPass.pass_date || todayStr} · {odLetterPass.departure_time} – {odLetterPass.expected_return}
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <div className="text-slate-500">Verification Chain</div>
                  <div className="font-medium text-slate-800 mt-0.5">
                    Faculty: {odLetterPass.faculty_verified_by || 'Verified'} · HOD: {odLetterPass.hod_verified_by || 'Verified'} · Campus Admin: {odLetterPass.verified_by || 'Approved'}
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-end justify-between gap-4">
                <div className="space-y-1 text-xs">
                  <div className="font-semibold text-emerald-700">DIGITALLY APPROVED</div>
                  <div className="font-semibold text-slate-900">{odLetterPass.verified_by || 'Campus Admin'}</div>
                  <div className="text-slate-500">Authorized Signatory · {settings.campus_name}</div>
                </div>

                {odLetterPass.qr_data_url && (
                  <div className="text-center">
                    <img
                      src={odLetterPass.qr_data_url}
                      alt={`OD Verification QR ${odLetterPass.qr_token}`}
                      className="w-20 h-20 border border-slate-200 rounded bg-white p-1 mx-auto"
                    />
                    <div className="text-[10px] font-mono text-slate-400 mt-1">{odLetterPass.qr_token}</div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
