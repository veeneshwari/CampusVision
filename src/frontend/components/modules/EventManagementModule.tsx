import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Award,
  CalendarDays,
  Camera,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  MapPin,
  Maximize2,
  Printer,
  QrCode,
  Upload,
  UserCheck,
  Users,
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
import type { CampusEvent, Classroom, EventRegistration, GatePass, UserProfile } from '../../../types/visioncampus.ts';

interface EventModuleProps {
  currentUser: UserProfile;
  events: CampusEvent[];
  registrations: EventRegistration[];
  gatePasses?: GatePass[];
  classrooms?: Classroom[];
  initialEventSecret?: string | null;
  initialRegCode?: string | null;
  onClearInitialEventLinks?: () => void;
  onRefresh: () => void;
}

function extractEventQrToken(raw: string): string {
  return extractUniversalQrToken(raw);
}

interface AllotDraft {
  venue_room: string;
  event_date: string;
  start_time: string;
  end_time: string;
  room_allotment_notes: string;
}

export const EventManagementModule: React.FC<EventModuleProps> = ({
  currentUser,
  events,
  registrations,
  gatePasses = [],
  classrooms = [],
  initialEventSecret,
  initialRegCode,
  onClearInitialEventLinks,
  onRefresh,
}) => {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<CampusEvent['category']>('Technical');
  const [eventDate, setEventDate] = useState(new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('16:00');
  const [venueRoom, setVenueRoom] = useState(
    currentUser.role === 'faculty' || currentUser.role === 'hod' ? '' : 'SEM-HALL-A'
  );
  const [maxParticipants, setMaxParticipants] = useState(180);
  const [regType, setRegType] = useState<CampusEvent['registration_type']>('Both');
  const [description, setDescription] = useState('');

  // Coordinator room & timing allotment drafts per event
  const [allotDrafts, setAllotDrafts] = useState<Record<number, AllotDraft>>({});

  // Team / Individual / External College registration inputs
  const [teamNameByEvent, setTeamNameByEvent] = useState<Record<number, string>>({});
  const [manualRegName, setManualRegName] = useState('');
  const [manualRegEventId, setManualRegEventId] = useState<number>(events[0]?.id || 1);
  const [manualRegTeam, setManualRegTeam] = useState('');
  const [manualIsExternal, setManualIsExternal] = useState(true);
  const [manualExtCollege, setManualExtCollege] = useState('');
  const [manualExtRoll, setManualExtRoll] = useState('');
  const [manualAutoCheckin, setManualAutoCheckin] = useState(true);
  const [regFilter, setRegFilter] = useState<'all' | 'external' | 'checked_in' | 'pending'>('all');

  // Attendance QR check-in & jsQR camera/file scanner
  const [checkinQr, setCheckinQr] = useState('');
  const [checkinEventId, setCheckinEventId] = useState<string>('');
  const [checkinMsg, setCheckinMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [lastVerifiedReg, setLastVerifiedReg] = useState<EventRegistration | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const qrFileInputRef = useRef<HTMLInputElement | null>(null);

  // Modals: Event Attendance QR Poster, Participant Registration QR, Feedback & Certificate
  const [eventQrModal, setEventQrModal] = useState<CampusEvent | null>(null);
  const [regQrModal, setRegQrModal] = useState<EventRegistration | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [selfCheckinBusy, setSelfCheckinBusy] = useState(false);
  const [feedbackRegId, setFeedbackRegId] = useState<number | null>(null);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [certPreview, setCertPreview] = useState<EventRegistration | null>(null);

  const isDirectAdmin = currentUser.role === 'super_admin' || currentUser.role === 'campus_admin';
  const isCoordinator = currentUser.role === 'event_coordinator';
  const isHod = currentUser.role === 'hod';
  const isFaculty = currentUser.role === 'faculty';
  const canCreateEvent = ['super_admin', 'campus_admin', 'hod', 'faculty', 'event_coordinator'].includes(currentUser.role);
  const canCheckIn = ['super_admin', 'campus_admin', 'event_coordinator', 'security'].includes(currentUser.role);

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

  useEffect(() => {
    return () => stopCameraScanner();
  }, [stopCameraScanner]);

  const getAllotDraft = (ev: CampusEvent): AllotDraft => {
    if (allotDrafts[ev.id]) return allotDrafts[ev.id];
    const defaultRoom =
      ev.venue_room && ev.venue_room !== 'Pending Coordinator Allotment'
        ? ev.venue_room
        : classrooms[0]?.room_code || 'MAIN-AUDI';
    return {
      venue_room: defaultRoom,
      event_date: ev.event_date,
      start_time: ev.start_time,
      end_time: ev.end_time,
      room_allotment_notes: ev.room_allotment_notes || '',
    };
  };

  const updateAllotDraft = (ev: CampusEvent, patch: Partial<AllotDraft>) => {
    const current = getAllotDraft(ev);
    setAllotDrafts((prev) => ({ ...prev, [ev.id]: { ...current, ...patch } }));
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionErr(null);
    setCheckinMsg(null);
    try {
      const res = await apiFetch<{ id: number; status: string }>('/api/events', {
        method: 'POST',
        body: JSON.stringify({
          title,
          category,
          department: currentUser.department,
          description,
          event_date: eventDate,
          start_time: startTime,
          end_time: endTime,
          venue_room: venueRoom || 'Pending Coordinator Allotment',
          max_participants: maxParticipants,
          registration_type: regType,
        }),
      });
      setTitle('');
      setDescription('');
      setCheckinMsg(
        res.status === 'Approved'
          ? 'Event created and published to campus schedule.'
          : res.status === 'Pending HOD'
            ? 'Event request sent to your HOD for permission.'
            : res.status === 'Pending Coordinator'
              ? 'Event sent to Event Coordinator for room allotment and timing.'
              : 'Event request sent to Campus Admin for permission.'
      );
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to submit event request');
    }
  };

  const handleEventStatus = async (
    id: number,
    status: CampusEvent['status'],
    extra?: Partial<AllotDraft>
  ) => {
    setActionErr(null);
    setCheckinMsg(null);
    try {
      await apiFetch(`/api/events/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, ...extra }),
      });
      setCheckinMsg(
        status === 'Pending Coordinator'
          ? 'HOD approved — forwarded to Event Coordinator for room allotment & timing.'
          : status === 'Pending Admin'
            ? 'Room & timing allotted by Coordinator — sent to Campus Admin for final permission.'
            : `Event updated to ${status}.`
      );
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to update event status');
    }
  };

  const handleRegister = async (
    eventId: number,
    participantName?: string,
    team?: string,
    externalOpts?: { is_external?: boolean; external_college?: string; external_roll_id?: string; auto_checkin?: boolean }
  ) => {
    setCheckinMsg(null);
    setActionErr(null);
    try {
      const res = await apiFetch<{ registration_qr: string; certificate_code?: string | null }>(`/api/events/${eventId}/register`, {
        method: 'POST',
        body: JSON.stringify({
          participant_name: participantName || currentUser.name,
          team_name: team ?? teamNameByEvent[eventId] ?? '',
          department: currentUser.department,
          ...externalOpts,
        }),
      });
      setManualRegName('');
      setManualRegTeam('');
      setManualExtCollege('');
      setManualExtRoll('');
      setCheckinMsg(
        res.certificate_code
          ? `Registered & checked in (${res.registration_qr}). Certificate ${res.certificate_code} issued.`
          : `Registration confirmed (${res.registration_qr}) and event QR pass generated.`
      );
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Registration failed');
    }
  };

  const submitCheckInCode = useCallback(
    async (rawInput: string) => {
      const token = extractEventQrToken(rawInput);
      if (!token) {
        setActionErr('Enter or scan a Registration QR, External Visitor Gate QR, or Event Attendance QR.');
        return;
      }
      setCheckinMsg(null);
      setActionErr(null);

      // Check if scanned QR is an Event Attendance QR (VC-EVT-...)
      const matchedEvent = events.find(
        (ev) => ev.attendance_qr_secret.toLowerCase() === token.toLowerCase()
      );
      if (matchedEvent) {
        setEventQrModal(matchedEvent);
        setCheckinMsg(`Opened Attendance QR Desk for "${matchedEvent.title}".`);
        return;
      }

      try {
        const res = await apiFetch<{
          certificate_code: string;
          participant_name: string;
          event_title?: string | null;
          from_gate_pass?: boolean;
          from_student_id?: boolean;
          gate_pass_token?: string | null;
          is_external?: boolean;
          external_college?: string | null;
          registration?: EventRegistration;
        }>('/api/event-registrations/checkin', {
          method: 'POST',
          body: JSON.stringify({
            registration_qr: token,
            ...(checkinEventId ? { event_id: Number(checkinEventId) } : {}),
          }),
        });
        setCheckinQr('');
        if (res.registration) {
          setLastVerifiedReg(res.registration);
        }
        const viaNote = res.from_gate_pass && res.gate_pass_token
          ? ` via Gate Pass ${res.gate_pass_token}`
          : res.from_student_id
            ? ' via Student ID'
            : '';
        setCheckinMsg(
          `Verified & checked in ${res.participant_name}${
            res.is_external && res.external_college ? ` (${res.external_college} · External)` : ''
          }${viaNote}${res.event_title ? ` for "${res.event_title}"` : ''}. Participation Certificate ${res.certificate_code} issued.`
        );
        onRefresh();
      } catch (err) {
        setLastVerifiedReg(null);
        setActionErr(err instanceof Error ? err.message : 'Check-in failed');
      }
    },
    [checkinEventId, events, onRefresh]
  );

  const handleCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCheckInCode(checkinQr);
  };

  const handleSelfCheckInByEventQr = async (ev: CampusEvent) => {
    setSelfCheckinBusy(true);
    setActionErr(null);
    setCheckinMsg(null);
    try {
      const res = await apiFetch<{ registration: EventRegistration }>('/api/events/checkin-by-qr', {
        method: 'POST',
        body: JSON.stringify({
          secret: ev.attendance_qr_secret,
          participant_type: 'campus',
        }),
      });
      setCheckinMsg(
        `Attendance marked for "${ev.title}"! Pass ${res.registration.registration_qr} · Certificate ${res.registration.certificate_code}.`
      );
      setEventQrModal(null);
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to mark attendance via Event QR');
    } finally {
      setSelfCheckinBusy(false);
    }
  };

  const handleDecodedQr = useCallback(
    async (decodedText: string) => {
      const token = extractEventQrToken(decodedText);
      if (!token) {
        setActionErr('Decoded QR code was empty.');
        return;
      }
      setCheckinQr(token);
      await submitCheckInCode(token);
    },
    [submitCheckInCode]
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
      // handled by muted + playsInline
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
              void handleDecodedQr(decoded);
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
  }, [cameraActive, handleDecodedQr, stopCameraScanner]);

  const startCameraScanner = async () => {
    setCameraError(null);
    setActionErr(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera access unavailable in this browser. Use "Scan QR Image" to upload a QR screenshot.');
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
    setActionErr(null);
    try {
      const decoded = await decodeQrFromImageFile(file);
      if (!decoded) {
        setActionErr('No readable QR code found in the selected image. Try cropping closer to the QR square.');
        return;
      }
      await handleDecodedQr(decoded);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to decode QR image file.');
    }
  };

  useEffect(() => {
    if (initialEventSecret && events.length > 0) {
      const token = extractEventQrToken(initialEventSecret);
      const matched = events.find((e) => e.attendance_qr_secret.toLowerCase() === token.toLowerCase());
      if (matched) {
        setEventQrModal(matched);
        onClearInitialEventLinks?.();
      }
    } else if (initialRegCode && registrations.length > 0) {
      const code = extractEventQrToken(initialRegCode);
      if (canCheckIn) {
        setCheckinQr(code);
      }
      const matchedReg = registrations.find((r) => r.registration_qr.toLowerCase() === code.toLowerCase());
      if (matchedReg) {
        setRegQrModal(matchedReg);
        onClearInitialEventLinks?.();
      }
    }
  }, [initialEventSecret, initialRegCode, events, registrations, canCheckIn, onClearInitialEventLinks]);

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedbackRegId) return;
    await apiFetch(`/api/event-registrations/${feedbackRegId}/feedback`, {
      method: 'POST',
      body: JSON.stringify({ rating, comment }),
    });
    setFeedbackRegId(null);
    setComment('');
    onRefresh();
  };

  const studioSubtitle = isDirectAdmin
    ? 'Direct Campus Admin / Super Admin issuance & approval authority.'
    : isCoordinator
      ? 'All Event Coordinator events require Campus Admin permission before publishing.'
      : isFaculty
        ? 'Faculty asks HOD for permission -> HOD gets room allotment & timing from Coordinator -> Campus Admin approval.'
        : 'HOD forwards to Event Coordinator for room allotment & timing -> Campus Admin approval.';

  const submitButtonLabel = isDirectAdmin
    ? 'Publish Event'
    : isFaculty
      ? 'Ask HOD for Permission'
      : isHod
        ? 'Request Room & Timing from Coordinator'
        : 'Request Permission from Campus Admin';

  return (
    <div className="space-y-6">
      {checkinMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium rounded-lg">
          {checkinMsg}
        </div>
      )}
      {actionErr && (
        <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-lg">
          {actionErr}
        </div>
      )}

      {/* Event Creation / Request Studio */}
      {canCreateEvent && (
        <form onSubmit={handleCreateEvent} className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 border-b border-blue-200 pb-3">
            <div className="flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-[#1E3A8A]" />
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  {isDirectAdmin
                    ? 'Create & Publish College Event'
                    : isCoordinator
                      ? 'Submit Event Proposal (Campus Admin Permission Required)'
                      : isFaculty
                        ? 'Request Department Event (Ask HOD Permission)'
                        : 'Request Event Room Allotment & Timing (From Coordinator)'}
                </h2>
                <p className="text-xs text-slate-600">{studioSubtitle}</p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <input
              type="text"
              required
              placeholder="Event Title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="px-3 py-2 bg-white border border-blue-200 rounded-lg sm:col-span-2"
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as CampusEvent['category'])}
              className="px-3 py-2 border border-blue-200 rounded-lg bg-white"
            >
              <option>Technical</option>
              <option>Cultural</option>
              <option>Workshop</option>
              <option>Seminar</option>
              <option>Sports</option>
            </select>
            <select
              value={regType}
              onChange={(e) => setRegType(e.target.value as CampusEvent['registration_type'])}
              className="px-3 py-2 border border-blue-200 rounded-lg bg-white"
            >
              <option value="Both">Individual &amp; Team</option>
              <option value="Individual">Individual Only</option>
              <option value="Team">Team Only</option>
            </select>
            <input
              type="date"
              required
              value={eventDate}
              onChange={(e) => setEventDate(e.target.value)}
              className="px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="px-2 py-2 bg-white border border-blue-200 rounded-lg font-mono"
              />
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="px-2 py-2 bg-white border border-blue-200 rounded-lg font-mono"
              />
            </div>
            <input
              type="text"
              required={isDirectAdmin || isCoordinator}
              placeholder={
                isFaculty || isHod
                  ? 'Preferred Room (Allotted by Coordinator)'
                  : 'Venue / Hall Code'
              }
              value={venueRoom}
              onChange={(e) => setVenueRoom(e.target.value)}
              className="px-3 py-2 bg-white border border-blue-200 rounded-lg"
            />
            <input
              type="number"
              min={20}
              max={1000}
              value={maxParticipants}
              onChange={(e) => setMaxParticipants(Number(e.target.value))}
              placeholder="Max Participants"
              className="px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono tabular-nums"
            />
            <input
              type="text"
              placeholder="Short description & schedule highlights"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="px-3 py-2 bg-white border border-blue-200 rounded-lg sm:col-span-3"
            />
            <button
              type="submit"
              className="px-4 py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg cursor-pointer whitespace-nowrap"
            >
              {submitButtonLabel}
            </button>
          </div>
        </form>
      )}

      {/* Event Cards Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {events.map((ev) => {
          const alreadyRegistered = registrations.some(
            (r) => r.event_id === ev.id && r.user_id === currentUser.id
          );
          const draft = getAllotDraft(ev);

          const hodCanDecide = isHod && ev.status === 'Pending HOD' && ev.department === currentUser.department;
          const coordinatorCanAllot = isCoordinator && ev.status === 'Pending Coordinator';
          const adminCanDecide =
            isDirectAdmin &&
            ['Pending HOD', 'Pending Coordinator', 'Pending Admin'].includes(ev.status);

          return (
            <div key={ev.id} className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] overflow-hidden flex flex-col">
              <div className="relative h-40 bg-blue-100">
                <img
                  src={ev.banner_url}
                  alt={ev.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent flex items-end p-4">
                  <div className="text-white">
                    <div className="text-[11px] font-medium text-slate-200">
                      Event #{ev.id} · {ev.category} · {ev.department} · {ev.status}
                    </div>
                    <h3 className="font-display text-sm font-bold leading-snug mt-0.5">{ev.title}</h3>
                  </div>
                </div>
              </div>

              <div className="p-4 flex-1 flex flex-col justify-between space-y-3 text-xs">
                <div className="space-y-2">
                  <p className="text-slate-700 leading-relaxed">{ev.description}</p>
                  <div className="pt-2 border-t border-blue-200 space-y-1 text-slate-700 font-mono text-[11px] tabular-nums">
                    <div>Date &amp; Timing: {ev.event_date} · {ev.start_time}–{ev.end_time}</div>
                    <div>Room Allotment: {ev.venue_room} · {ev.registration_type}</div>
                    <div className="flex justify-between">
                      <span>
                        Registered: {ev.registered_count ?? 0}/{ev.max_participants} · Checked In:{' '}
                        <span className="text-emerald-700 font-semibold">{ev.checked_in_count ?? 0}</span>
                      </span>
                      <span className="text-[#1E3A8A] font-semibold">
                        Expected Turnout: {ev.ml_predicted_turnout ?? ev.max_participants}
                      </span>
                    </div>
                  </div>

                  {ev.status === 'Approved' && ev.attendance_qr_url && (
                    <div className="bg-white border border-blue-200 rounded-lg p-2.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={ev.attendance_qr_url}
                          alt={`Event Attendance QR ${ev.title}`}
                          className="w-14 h-14 border border-slate-200 rounded p-0.5 bg-white shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-[#1E3A8A] text-[11px] truncate">
                            Event Attendance QR (Campus &amp; Other College)
                          </div>
                          <div className="font-mono text-[10px] text-slate-500 truncate">{ev.attendance_qr_secret}</div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setEventQrModal(ev)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#EFF6FF] border border-blue-200 hover:border-[#1E3A8A] text-[#1E3A8A] font-semibold rounded-md cursor-pointer shrink-0 text-[11px]"
                      >
                        <Maximize2 className="w-3 h-3" />
                        <span>Attendance QR</span>
                      </button>
                    </div>
                  )}

                  {/* Approval & Room Allotment Trail */}
                  <div className="bg-white border border-blue-200 rounded-lg p-2.5 text-[11px] space-y-1">
                    <div className="font-semibold text-[#1E3A8A]">Permission &amp; Allotment Chain</div>
                    <div className="text-slate-600">
                      Requested by: <span className="font-medium text-slate-900">{ev.coordinator_name}</span>
                      {ev.requested_by_role ? ` (${ev.requested_by_role.replace('_', ' ')})` : ''}
                    </div>
                    {ev.hod_approved_by && (
                      <div className="text-emerald-700">HOD Permission: {ev.hod_approved_by}</div>
                    )}
                    {ev.coordinator_allotted_by && (
                      <div className="text-emerald-700">
                        Coordinator Room/Timing: {ev.coordinator_allotted_by} ({ev.venue_room} · {ev.start_time}–{ev.end_time})
                      </div>
                    )}
                    {ev.admin_approved_by && (
                      <div className="text-emerald-700">Campus Admin Approval: {ev.admin_approved_by}</div>
                    )}
                    {ev.room_allotment_notes && (
                      <div className="text-slate-500">{ev.room_allotment_notes}</div>
                    )}
                  </div>
                </div>

                <div className="pt-2 border-t border-blue-200 space-y-2">
                  {/* HOD Permission Step -> Forwards to Event Coordinator for Room & Timing */}
                  {hodCanDecide && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-medium text-[#1E3A8A]">
                        Faculty requested HOD permission — approve to get room allotment &amp; timing from Event Coordinator:
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleEventStatus(ev.id, 'Pending Coordinator')}
                          className="flex-1 py-1.5 px-3 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg cursor-pointer"
                        >
                          Approve &amp; Request Room/Timing from Coordinator
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleEventStatus(ev.id, 'Rejected')}
                          className="py-1.5 px-3 bg-white border border-red-200 text-red-600 font-semibold rounded-lg hover:bg-red-50 cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Event Coordinator Room Allotment & Timing Step -> Sends to Campus Admin */}
                  {coordinatorCanAllot && (
                    <div className="bg-white border border-blue-200 rounded-lg p-3 space-y-2">
                      <div className="font-semibold text-[#1E3A8A] flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5" />
                        <span>Allot Room &amp; Timing for HOD (Then Request Campus Admin)</span>
                      </div>
                      <div className="grid grid-cols-1 gap-2">
                        {classrooms.length > 0 ? (
                          <select
                            value={draft.venue_room}
                            onChange={(e) => updateAllotDraft(ev, { venue_room: e.target.value })}
                            className="px-2.5 py-1.5 border border-blue-200 rounded-md bg-slate-50"
                          >
                            {classrooms.map((rm) => (
                              <option key={rm.id} value={rm.room_code}>
                                {rm.room_code} · {rm.building} ({rm.capacity} seats)
                              </option>
                            ))}
                            <option value="Open Air Amphitheater">Open Air Amphitheater</option>
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={draft.venue_room}
                            onChange={(e) => updateAllotDraft(ev, { venue_room: e.target.value })}
                            placeholder="Allotted Hall / Room Code"
                            className="px-2.5 py-1.5 border border-blue-200 rounded-md bg-slate-50"
                          />
                        )}
                        <div className="grid grid-cols-3 gap-1.5 font-mono">
                          <input
                            type="date"
                            value={draft.event_date}
                            onChange={(e) => updateAllotDraft(ev, { event_date: e.target.value })}
                            className="px-2 py-1 border border-blue-200 rounded-md bg-slate-50"
                          />
                          <input
                            type="time"
                            value={draft.start_time}
                            onChange={(e) => updateAllotDraft(ev, { start_time: e.target.value })}
                            className="px-2 py-1 border border-blue-200 rounded-md bg-slate-50"
                          />
                          <input
                            type="time"
                            value={draft.end_time}
                            onChange={(e) => updateAllotDraft(ev, { end_time: e.target.value })}
                            className="px-2 py-1 border border-blue-200 rounded-md bg-slate-50"
                          />
                        </div>
                        <input
                          type="text"
                          value={draft.room_allotment_notes}
                          onChange={(e) => updateAllotDraft(ev, { room_allotment_notes: e.target.value })}
                          placeholder="Room allotment notes for HOD & Campus Admin"
                          className="px-2.5 py-1.5 border border-blue-200 rounded-md bg-slate-50"
                        />
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => void handleEventStatus(ev.id, 'Pending Admin', draft)}
                            className="flex-1 py-1.5 px-3 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-md cursor-pointer inline-flex items-center justify-center gap-1"
                          >
                            <Clock className="w-3.5 h-3.5" />
                            <span>Confirm Room &amp; Timing -&gt; Request Campus Admin</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleEventStatus(ev.id, 'Rejected')}
                            className="py-1.5 px-2.5 bg-white border border-red-200 text-red-600 font-semibold rounded-md hover:bg-red-50 cursor-pointer"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Campus Admin / Super Admin Final Permission */}
                  {adminCanDecide && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleEventStatus(ev.id, 'Approved')}
                        className="flex-1 py-1.5 px-3 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-lg cursor-pointer"
                      >
                        Approve Event (Campus Admin Permission)
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleEventStatus(ev.id, 'Rejected')}
                        className="py-1.5 px-3 bg-white border border-red-200 text-red-600 font-semibold rounded-lg hover:bg-red-50 cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                  )}

                  {ev.status === 'Approved' && !alreadyRegistered && (
                    <div className="flex items-center gap-2">
                      {ev.registration_type !== 'Individual' && (
                        <input
                          type="text"
                          placeholder="Team name (optional)"
                          value={teamNameByEvent[ev.id] || ''}
                          onChange={(e) => setTeamNameByEvent({ ...teamNameByEvent, [ev.id]: e.target.value })}
                          className="flex-1 px-2.5 py-1.5 bg-white border border-blue-200 rounded-lg text-xs"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => void handleRegister(ev.id)}
                        className="py-1.5 px-3 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg whitespace-nowrap cursor-pointer"
                      >
                        Register &amp; Get QR
                      </button>
                    </div>
                  )}
                  {alreadyRegistered && (
                    <div className="text-emerald-700 font-semibold flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Registered — Event QR pass available below</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Coordinator Attendance Scanner & External/Campus Registration Desk */}
      {canCheckIn && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form onSubmit={handleCheckIn} className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200 pb-2.5">
              <div className="flex items-center gap-2">
                <QrCode className="w-4 h-4 text-[#1E3A8A]" />
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  QR Attendance Check-In &amp; Certificate Issuer
                </h3>
              </div>

              <div className="flex items-center gap-1.5">
                {cameraActive ? (
                  <button
                    type="button"
                    onClick={stopCameraScanner}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white font-semibold rounded-md cursor-pointer"
                  >
                    <VideoOff className="w-3 h-3" />
                    <span>Stop Camera</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void startCameraScanner()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-md cursor-pointer"
                  >
                    <Camera className="w-3 h-3" />
                    <span>Camera Scan</span>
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
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-blue-200 hover:border-[#1E3A8A] text-[#1E3A8A] font-semibold rounded-md cursor-pointer"
                >
                  <Upload className="w-3 h-3" />
                  <span>Scan QR Image</span>
                </button>
              </div>
            </div>

            {cameraActive && (
              <div className="bg-slate-950 rounded-lg p-2.5 flex items-center gap-3">
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  className="w-36 h-28 object-cover rounded border border-blue-400/40 bg-black shrink-0"
                />
                <canvas ref={canvasRef} className="hidden" />
                <div className="text-slate-300 text-[11px]">
                  Point camera at any Participant QR (`VC-REG-...`), External Gate Pass QR (`VC-EXT-...`), or Event QR (`VC-EVT-...`).
                </div>
              </div>
            )}

            {cameraError && (
              <div className="p-2 bg-amber-50 border border-amber-200 text-amber-800 rounded-md font-medium">
                {cameraError}
              </div>
            )}

            <p className="text-slate-600">
              Scan or enter any Student ID (<span className="font-mono">24CSE1042</span>), Gate Pass QR (<span className="font-mono">VC-GP-...</span> / <span className="font-mono">VC-EXT-...</span>), or Registration QR (<span className="font-mono">VC-REG-...</span>) to verify event attendance and issue a certificate.
            </p>
            <select
              value={checkinEventId}
              onChange={(e) => setCheckinEventId(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs"
            >
              <option value="">Auto-detect Event (Student&apos;s Registered Event / First Approved Event)</option>
              {events
                .filter((ev) => ev.status === 'Approved')
                .map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    Event #{ev.id} · {ev.title} ({ev.event_date})
                  </option>
                ))}
            </select>
            <div className="flex gap-2">
              <input
                type="text"
                required
                value={checkinQr}
                onChange={(e) => setCheckinQr(e.target.value)}
                placeholder="Student ID, Gate Pass QR (VC-GP/VC-EXT), or Registration QR"
                className="flex-1 px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono"
              />
              <button
                type="submit"
                className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-lg whitespace-nowrap cursor-pointer"
              >
                Verify &amp; Check In
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {registrations
                .filter((r) => !r.checked_in)
                .slice(0, 3)
                .map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setCheckinQr(r.registration_qr)}
                    className="px-2 py-1 bg-white border border-blue-200 hover:border-[#1E3A8A] rounded font-mono text-[11px] cursor-pointer"
                  >
                    {r.registration_qr} ({r.participant_name})
                  </button>
                ))}
              {gatePasses
                .filter((g) => g.status === 'Approved' || g.status === 'Exited' || g.status === 'Checked In')
                .slice(0, 3)
                .map((g) => (
                  <button
                    key={`gp-${g.id}`}
                    type="button"
                    onClick={() => setCheckinQr(g.qr_token)}
                    className="px-2 py-1 bg-blue-50 border border-blue-300 hover:border-[#1E3A8A] rounded font-mono text-[11px] text-[#1E3A8A] cursor-pointer"
                  >
                    {g.qr_token} ({g.student_name})
                  </button>
                ))}
            </div>

            {checkinMsg && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg font-medium">
                {checkinMsg}
              </div>
            )}
            {actionErr && (
              <div className="p-2.5 bg-red-50 border border-red-200 text-red-700 rounded-lg font-medium">
                {actionErr}
              </div>
            )}

            {lastVerifiedReg && (
              <div className="bg-white border border-emerald-200 rounded-lg p-3 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-semibold text-emerald-700 uppercase tracking-wider">
                      Verified Attendee Details
                    </div>
                    <div className="text-sm font-bold text-slate-900">
                      {lastVerifiedReg.participant_name}
                      {Number(lastVerifiedReg.is_external) === 1 && lastVerifiedReg.external_college
                        ? ` (${lastVerifiedReg.external_college})`
                        : ` (${lastVerifiedReg.department})`}
                    </div>
                    <div className="text-[11px] text-slate-600">
                      {lastVerifiedReg.event_title} · <span className="font-mono">{lastVerifiedReg.registration_qr}</span>
                    </div>
                  </div>
                  {lastVerifiedReg.certificate_code && (
                    <button
                      type="button"
                      onClick={() => setCertPreview(lastVerifiedReg)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-md cursor-pointer shrink-0"
                    >
                      <Award className="w-3.5 h-3.5" />
                      <span>Certificate</span>
                    </button>
                  )}
                </div>
                {lastVerifiedReg.certificate_code && (
                  <div className="text-[11px] font-mono text-emerald-700 font-semibold">
                    Certificate: {lastVerifiedReg.certificate_code}
                  </div>
                )}
              </div>
            )}
          </form>

          <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200 pb-2.5">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[#1E3A8A]" />
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Register Attendee (Other College / Campus)
                </h3>
              </div>

              <div className="flex items-center gap-1 p-0.5 bg-white border border-blue-200 rounded-md text-[11px]">
                <button
                  type="button"
                  onClick={() => setManualIsExternal(true)}
                  className={`px-2 py-1 rounded font-medium cursor-pointer ${
                    manualIsExternal ? 'bg-[#1E3A8A] text-white' : 'text-slate-600'
                  }`}
                >
                  Other College
                </button>
                <button
                  type="button"
                  onClick={() => setManualIsExternal(false)}
                  className={`px-2 py-1 rounded font-medium cursor-pointer ${
                    !manualIsExternal ? 'bg-[#1E3A8A] text-white' : 'text-slate-600'
                  }`}
                >
                  Campus Student
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={manualRegEventId}
                onChange={(e) => setManualRegEventId(Number(e.target.value))}
                className="px-2.5 py-2 border border-blue-200 rounded-lg bg-white sm:col-span-2"
              >
                {events.map((e) => (
                  <option key={e.id} value={e.id}>
                    Event #{e.id} · {e.title} ({e.status})
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Participant Full Name"
                value={manualRegName}
                onChange={(e) => setManualRegName(e.target.value)}
                className="px-2.5 py-2 bg-white border border-blue-200 rounded-lg"
              />
              {manualIsExternal ? (
                <>
                  <input
                    type="text"
                    placeholder="Other College Name (e.g. NIT Trichy)"
                    value={manualExtCollege}
                    onChange={(e) => setManualExtCollege(e.target.value)}
                    className="px-2.5 py-2 bg-white border border-blue-200 rounded-lg"
                  />
                  <input
                    type="text"
                    placeholder="College Roll / ID No (e.g. NITT-24CS089)"
                    value={manualExtRoll}
                    onChange={(e) => setManualExtRoll(e.target.value)}
                    className="px-2.5 py-2 bg-white border border-blue-200 rounded-lg font-mono"
                  />
                </>
              ) : null}
              <input
                type="text"
                placeholder="Team Name (optional)"
                value={manualRegTeam}
                onChange={(e) => setManualRegTeam(e.target.value)}
                className="px-2.5 py-2 bg-white border border-blue-200 rounded-lg"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={manualAutoCheckin}
                  onChange={(e) => setManualAutoCheckin(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Mark Checked-In &amp; Issue Certificate Now</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  if (!manualRegName.trim()) {
                    setActionErr('Enter participant name first.');
                    return;
                  }
                  if (manualIsExternal && !manualExtCollege.trim()) {
                    setActionErr('Enter the other college name for external attendees.');
                    return;
                  }
                  void handleRegister(
                    manualRegEventId,
                    manualRegName.trim(),
                    manualRegTeam.trim(),
                    manualIsExternal
                      ? {
                          is_external: true,
                          external_college: manualExtCollege.trim(),
                          external_roll_id: manualExtRoll.trim(),
                          auto_checkin: manualAutoCheckin,
                        }
                      : { auto_checkin: manualAutoCheckin }
                  );
                }}
                className="px-4 py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg cursor-pointer"
              >
                {manualIsExternal ? 'Register Other-College Attendee' : 'Add Entry'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Registrations, QR Passes, Feedback & Certificates */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Event Registrations, QR Passes &amp; Certificates ({registrations.length})
          </h2>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-blue-200 rounded-lg text-xs">
            {(
              [
                ['all', 'All'],
                ['external', 'Other College'],
                ['checked_in', 'Checked In'],
                ['pending', 'Awaiting Check-In'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setRegFilter(key)}
                className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                  regFilter === key ? 'bg-[#1E3A8A] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {registrations
            .filter((r) => {
              if (regFilter === 'external') return r.is_external === 1;
              if (regFilter === 'checked_in') return r.checked_in === 1;
              if (regFilter === 'pending') return r.checked_in === 0;
              return true;
            })
            .map((r) => (
              <div key={r.id} className="bg-white border border-blue-200 rounded-lg p-4 flex items-start justify-between gap-4">
                <div className="space-y-1.5 text-xs flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[#1E3A8A] font-semibold">{r.registration_qr}</span>
                    {r.is_external === 1 && (
                      <span className="px-1.5 py-0.5 bg-blue-50 border border-blue-200 text-[#1E3A8A] text-[10px] font-semibold rounded">
                        Other College
                      </span>
                    )}
                  </div>
                  <div className="text-sm font-semibold text-slate-900 truncate">
                    {r.event_title || `Event #${r.event_id}`}
                  </div>
                  <div className="text-slate-700">
                    {r.participant_name} {r.team_name ? `· Team ${r.team_name}` : '· Individual'} (
                    {r.is_external === 1 && r.external_college
                      ? `${r.external_college}${r.external_roll_id ? ` · ${r.external_roll_id}` : ''}`
                      : r.department}
                    )
                  </div>
                  <div className={r.checked_in ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                    {r.checked_in ? 'Attendance Verified' : 'Registered — Awaiting Event Check-in'}
                  </div>
                  {r.feedback_rating && (
                    <div className="text-slate-500">
                      Feedback: {r.feedback_rating}/5 — &ldquo;{r.feedback_comment}&rdquo;
                    </div>
                  )}

                  <div className="pt-1 flex flex-wrap items-center gap-3">
                    {r.checked_in === 1 && !r.feedback_rating && (
                      <button
                        type="button"
                        onClick={() => setFeedbackRegId(r.id)}
                        className="text-[#1E3A8A] font-medium hover:underline cursor-pointer"
                      >
                        Submit Feedback
                      </button>
                    )}
                    {r.certificate_code && (
                      <button
                        type="button"
                        onClick={() => setCertPreview(r)}
                        className="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline cursor-pointer"
                      >
                        <Award className="w-3.5 h-3.5" />
                        <span>View Certificate ({r.certificate_code})</span>
                      </button>
                    )}
                  </div>
                </div>

                {r.qr_data_url && (
                  <button
                    type="button"
                    onClick={() => setRegQrModal(r)}
                    className="shrink-0 text-center group cursor-pointer"
                    title="Enlarge or download Participant QR"
                  >
                    <img
                      src={r.qr_data_url}
                      alt={`Event registration QR ${r.registration_qr}`}
                      className="w-20 h-20 border border-slate-200 group-hover:border-[#1E3A8A] rounded bg-white p-1"
                    />
                    <span className="text-[10px] font-semibold text-[#1E3A8A] group-hover:underline">Enlarge QR</span>
                  </button>
                )}
              </div>
            ))}
        </div>
      </div>

      {/* Event Attendance QR Poster & Self Check-In Modal */}
      {eventQrModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Event Attendance QR Poster"
        >
          <div className="bg-white border border-blue-200 rounded-xl max-w-md w-full shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#0B1220] text-white flex items-center justify-between gap-2 print:hidden">
              <div className="flex items-center gap-2">
                <QrCode className="w-4 h-4 text-blue-300" />
                <div>
                  <div className="text-sm font-semibold">Event Attendance QR (All Attendees)</div>
                  <div className="text-[11px] font-mono text-slate-300">{eventQrModal.attendance_qr_secret}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEventQrModal(null)}
                className="p-1.5 rounded-md bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-center text-xs">
              <div className="space-y-1">
                <div className="text-base font-bold text-slate-900">{eventQrModal.title}</div>
                <div className="font-mono text-slate-600">
                  {eventQrModal.event_date} · {eventQrModal.start_time}–{eventQrModal.end_time} · {eventQrModal.venue_room}
                </div>
                <div className="text-emerald-700 font-semibold">
                  Checked In: {eventQrModal.checked_in_count ?? 0} / {eventQrModal.max_participants}
                </div>
              </div>

              {eventQrModal.attendance_qr_url && (
                <div className="flex justify-center">
                  <img
                    src={eventQrModal.attendance_qr_url}
                    alt={`Attendance QR for ${eventQrModal.title}`}
                    className="w-56 h-56 border-2 border-blue-200 rounded-xl p-2 bg-white shadow-sm"
                  />
                </div>
              )}

              <p className="text-slate-600">
                Scan with the Visioncampus scanner or any phone QR reader to view event details and mark attendance for both{' '}
                <strong>Visioncampus students</strong> and <strong>other-college visitors</strong>.
              </p>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-left space-y-1">
                {isInternalPreviewHost() ? (
                  <>
                    <div className="text-[10px] font-semibold text-slate-500 uppercase">
                      Event Attendance QR Payload
                    </div>
                    <div className="font-mono text-[11px] text-[#1E3A8A] break-all whitespace-pre-line">
                      {`VISIONCAMPUS EVENT ATTENDANCE\nCode: ${eventQrModal.attendance_qr_secret}\nEvent: ${eventQrModal.title}\nDate: ${eventQrModal.event_date} ${eventQrModal.start_time}-${eventQrModal.end_time}\nVenue: ${eventQrModal.venue_room}`}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-[10px] font-semibold text-slate-500 uppercase">
                      Event Attendance Check-In URL
                    </div>
                    <div className="font-mono text-[11px] text-[#1E3A8A] break-all">
                      {`${window.location.origin}/?event_checkin=${encodeURIComponent(eventQrModal.attendance_qr_secret)}`}
                    </div>
                  </>
                )}
              </div>

              <div className="space-y-2 print:hidden">
                <button
                  type="button"
                  disabled={selfCheckinBusy}
                  onClick={() => void handleSelfCheckInByEventQr(eventQrModal)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>{selfCheckinBusy ? 'Checking In...' : `Mark My Attendance Now (${currentUser.name})`}</span>
                </button>

                <div className="grid grid-cols-3 gap-2">
                  {eventQrModal.attendance_qr_url && (
                    <a
                      href={eventQrModal.attendance_qr_url}
                      download={`${eventQrModal.attendance_qr_secret}.png`}
                      className="inline-flex items-center justify-center gap-1 px-2.5 py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>PNG</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const copyValue = isInternalPreviewHost()
                        ? eventQrModal.attendance_qr_secret
                        : `${window.location.origin}/?event_checkin=${encodeURIComponent(eventQrModal.attendance_qr_secret)}`;
                      void navigator.clipboard?.writeText(copyValue);
                      setCopiedCode(eventQrModal.attendance_qr_secret);
                      window.setTimeout(() => setCopiedCode(null), 2000);
                    }}
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-2 bg-white border border-blue-200 hover:border-[#1E3A8A] text-[#1E3A8A] font-semibold rounded-lg cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>
                      {copiedCode === eventQrModal.attendance_qr_secret
                        ? 'Copied!'
                        : isInternalPreviewHost()
                        ? 'Copy Code'
                        : 'Copy URL'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-2 bg-white border border-slate-300 text-slate-700 font-semibold rounded-lg cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Participant Registration QR Modal */}
      {regQrModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Participant Event QR Pass"
        >
          <div className="bg-white border border-blue-200 rounded-xl max-w-md w-full shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#0B1220] text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <QrCode className="w-4 h-4 text-blue-300" />
                <div>
                  <div className="text-sm font-semibold">Participant Event QR Pass</div>
                  <div className="text-[11px] font-mono text-slate-300">{regQrModal.registration_qr}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRegQrModal(null)}
                className="p-1.5 rounded-md bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-center text-xs">
              <div>
                <div className="text-base font-bold text-slate-900">{regQrModal.participant_name}</div>
                <div className="text-slate-600">
                  {regQrModal.is_external === 1 && regQrModal.external_college
                    ? `${regQrModal.external_college}${regQrModal.external_roll_id ? ` · ${regQrModal.external_roll_id}` : ''}`
                    : regQrModal.department}
                </div>
                <div className="font-semibold text-[#1E3A8A] mt-1">{regQrModal.event_title}</div>
              </div>
              {regQrModal.qr_data_url && (
                <div className="flex justify-center">
                  <img
                    src={regQrModal.qr_data_url}
                    alt={`QR for ${regQrModal.registration_qr}`}
                    className="w-52 h-52 border-2 border-blue-200 rounded-xl p-2 bg-white"
                  />
                </div>
              )}
              <div className="grid grid-cols-2 gap-2.5">
                {regQrModal.qr_data_url && (
                  <a
                    href={regQrModal.qr_data_url}
                    download={`${regQrModal.registration_qr}.png`}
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
                      ? regQrModal.registration_qr
                      : `${window.location.origin}/?event_reg=${encodeURIComponent(regQrModal.registration_qr)}`;
                    void navigator.clipboard?.writeText(copyValue);
                    setCopiedCode(regQrModal.registration_qr);
                    window.setTimeout(() => setCopiedCode(null), 2000);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-white border border-blue-200 hover:border-[#1E3A8A] text-[#1E3A8A] font-semibold rounded-lg cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>
                    {copiedCode === regQrModal.registration_qr
                      ? 'Copied!'
                      : isInternalPreviewHost()
                      ? 'Copy Pass Code'
                      : 'Copy Pass Link'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Feedback Modal */}
      {feedbackRegId && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={handleSubmitFeedback} className="bg-white border border-slate-200 rounded-xl p-6 w-full max-w-md space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-900">Event Feedback</h3>
            <label className="block text-xs">
              <span className="text-slate-600">Rating (1–5)</span>
              <input
                type="number"
                min={1}
                max={5}
                value={rating}
                onChange={(e) => setRating(Number(e.target.value))}
                className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </label>
            <label className="block text-xs">
              <span className="text-slate-600">Comments</span>
              <textarea
                rows={3}
                required
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </label>
            <div className="flex justify-end gap-2 text-xs">
              <button type="button" onClick={() => setFeedbackRegId(null)} className="px-3 py-2 border border-slate-300 rounded-lg">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-[#1E3A8A] text-white font-semibold rounded-lg">
                Submit Feedback
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Participation Certificate Modal */}
      {certPreview && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border-2 border-slate-800 rounded-xl p-8 w-full max-w-xl text-center space-y-4">
            <div className="text-xs font-mono uppercase tracking-widest text-[#1E3A8A]">
              Visioncampus Institute of Technology
            </div>
            <h3 className="font-display text-2xl font-bold text-slate-900">
              Certificate of Participation
            </h3>
            <p className="text-sm text-slate-600">This certifies that</p>
            <div className="font-display text-xl font-bold text-slate-900 border-b border-slate-300 pb-2 inline-block px-6">
              {certPreview.participant_name}
            </div>
            <p className="text-sm text-slate-600">
              from{' '}
              <span className="font-semibold text-slate-900">
                {certPreview.is_external === 1 && certPreview.external_college
                  ? certPreview.external_college
                  : `the Department of ${certPreview.department}`}
              </span>{' '}
              actively participated in{' '}
              <span className="font-semibold text-slate-900">{certPreview.event_title}</span>.
            </p>
            <div className="pt-4 flex items-center justify-between text-xs font-mono text-slate-500 border-t border-slate-200">
              <span>Cert ID: {certPreview.certificate_code}</span>
              <span>QR Ref: {certPreview.registration_qr}</span>
            </div>
            <div className="pt-2 flex justify-center gap-3 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="px-4 py-2 bg-[#1E3A8A] text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" /> Print Certificate
              </button>
              <button
                type="button"
                onClick={() => setCertPreview(null)}
                className="px-4 py-2 border border-slate-300 text-xs font-semibold rounded-lg"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
