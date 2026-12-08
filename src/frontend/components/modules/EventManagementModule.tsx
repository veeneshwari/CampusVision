import React, { useState } from 'react';
import { Award, CalendarDays, CheckCircle2, Printer, QrCode, Users } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type { CampusEvent, EventRegistration, UserProfile } from '../../../types/visioncampus.ts';

interface EventModuleProps {
  currentUser: UserProfile;
  events: CampusEvent[];
  registrations: EventRegistration[];
  onRefresh: () => void;
}

export const EventManagementModule: React.FC<EventModuleProps> = ({
  currentUser,
  events,
  registrations,
  onRefresh,
}) => {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<CampusEvent['category']>('Technical');
  const [eventDate, setEventDate] = useState(new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('16:00');
  const [venueRoom, setVenueRoom] = useState('SEM-HALL-A');
  const [maxParticipants, setMaxParticipants] = useState(180);
  const [regType, setRegType] = useState<CampusEvent['registration_type']>('Both');
  const [description, setDescription] = useState('');

  // Team / Individual registration inputs
  const [teamNameByEvent, setTeamNameByEvent] = useState<Record<number, string>>({});
  const [manualRegName, setManualRegName] = useState('');
  const [manualRegEventId, setManualRegEventId] = useState<number>(events[0]?.id || 1);
  const [manualRegTeam, setManualRegTeam] = useState('');

  // Attendance QR check-in
  const [checkinQr, setCheckinQr] = useState('');
  const [checkinMsg, setCheckinMsg] = useState<string | null>(null);

  // Feedback & Certificate preview modal
  const [feedbackRegId, setFeedbackRegId] = useState<number | null>(null);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [certPreview, setCertPreview] = useState<EventRegistration | null>(null);

  const canCreateEvent = ['super_admin', 'campus_admin', 'hod', 'event_coordinator', 'faculty'].includes(currentUser.role);
  const canApproveEvent = ['super_admin', 'campus_admin', 'hod'].includes(currentUser.role);
  const canCheckIn = ['super_admin', 'campus_admin', 'event_coordinator'].includes(currentUser.role);

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/events', {
      method: 'POST',
      body: JSON.stringify({
        title,
        category,
        department: currentUser.department,
        description,
        event_date: eventDate,
        start_time: startTime,
        end_time: endTime,
        venue_room: venueRoom,
        max_participants: maxParticipants,
        registration_type: regType,
      }),
    });
    setTitle('');
    setDescription('');
    onRefresh();
  };

  const handleEventStatus = async (id: number, status: CampusEvent['status']) => {
    await apiFetch(`/api/events/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    onRefresh();
  };

  const handleRegister = async (eventId: number, participantName?: string, team?: string) => {
    setCheckinMsg(null);
    try {
      await apiFetch(`/api/events/${eventId}/register`, {
        method: 'POST',
        body: JSON.stringify({
          participant_name: participantName || currentUser.name,
          team_name: team ?? teamNameByEvent[eventId] ?? '',
          department: currentUser.department,
        }),
      });
      setManualRegName('');
      setManualRegTeam('');
      setCheckinMsg('Registration confirmed and event QR pass generated.');
      onRefresh();
    } catch (err) {
      setCheckinMsg(err instanceof Error ? err.message : 'Registration failed');
    }
  };

  const handleCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setCheckinMsg(null);
    try {
      const res = await apiFetch<{ certificate_code: string; participant_name: string }>(
        '/api/event-registrations/checkin',
        {
          method: 'POST',
          body: JSON.stringify({ registration_qr: checkinQr }),
        }
      );
      setCheckinQr('');
      setCheckinMsg(`Checked in ${res.participant_name}. Participation Certificate ${res.certificate_code} issued.`);
      onRefresh();
    } catch (err) {
      setCheckinMsg(err instanceof Error ? err.message : 'Check-in failed');
    }
  };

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

  return (
    <div className="space-y-6">
      {checkinMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium rounded-lg">
          {checkinMsg}
        </div>
      )}

      {/* Event Creation Studio */}
      {canCreateEvent && (
        <form onSubmit={handleCreateEvent} className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-blue-200 pb-3">
            <CalendarDays className="w-4 h-4 text-[#1E3A8A]" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Create College Event &amp; Venue Proposal
            </h2>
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
              required
              placeholder="Venue / Hall Code"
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
              className="px-4 py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg"
            >
              Submit Event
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
                      {ev.category} · {ev.department} · {ev.status}
                    </div>
                    <h3 className="font-display text-sm font-bold leading-snug mt-0.5">{ev.title}</h3>
                  </div>
                </div>
              </div>

              <div className="p-4 flex-1 flex flex-col justify-between space-y-3 text-xs">
                <div className="space-y-2">
                  <p className="text-slate-700 leading-relaxed">{ev.description}</p>
                  <div className="pt-2 border-t border-blue-200 space-y-1 text-slate-700 font-mono text-[11px] tabular-nums">
                    <div>Date: {ev.event_date} · {ev.start_time}–{ev.end_time}</div>
                    <div>Venue: {ev.venue_room} · Type: {ev.registration_type}</div>
                    <div className="flex justify-between">
                      <span>Registered: {ev.registered_count ?? 0}/{ev.max_participants}</span>
                      <span className="text-[#1E3A8A] font-semibold">
                        Expected Turnout: {ev.ml_predicted_turnout ?? ev.max_participants}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-blue-200 space-y-2">
                  {canApproveEvent && (ev.status === 'Pending HOD' || ev.status === 'Pending Admin') && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleEventStatus(
                            ev.id,
                            ev.status === 'Pending HOD' && currentUser.role === 'hod' ? 'Pending Admin' : 'Approved'
                          )
                        }
                        className="flex-1 py-1.5 px-3 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-lg"
                      >
                        Approve Event
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleEventStatus(ev.id, 'Rejected')}
                        className="py-1.5 px-3 bg-white border border-red-200 text-red-600 font-semibold rounded-lg hover:bg-red-50"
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
                        className="py-1.5 px-3 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg whitespace-nowrap"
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

      {/* Coordinator Attendance Scanner & Team Registration Desk */}
      {canCheckIn && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form onSubmit={handleCheckIn} className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-3 text-xs">
            <div className="flex items-center gap-2 border-b border-blue-200 pb-2.5">
              <QrCode className="w-4 h-4 text-[#1E3A8A]" />
              <h3 className="font-display text-sm font-semibold text-slate-900">
                QR Attendance Check-In &amp; Certificate Issuer
              </h3>
            </div>
            <p className="text-slate-600">
              Scan or enter participant registration QR code to mark attendance and generate an official participation certificate.
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                required
                value={checkinQr}
                onChange={(e) => setCheckinQr(e.target.value)}
                placeholder="VC-REG-..."
                className="flex-1 px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono"
              />
              <button
                type="submit"
                className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-lg whitespace-nowrap"
              >
                Check In
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {registrations
                .filter((r) => !r.checked_in)
                .slice(0, 4)
                .map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setCheckinQr(r.registration_qr)}
                    className="px-2 py-1 bg-white border border-blue-200 hover:border-[#1E3A8A] rounded font-mono text-[11px]"
                  >
                    {r.registration_qr} ({r.participant_name})
                  </button>
                ))}
            </div>
          </form>

          <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-3 text-xs">
            <div className="flex items-center gap-2 border-b border-blue-200 pb-2.5">
              <Users className="w-4 h-4 text-[#1E3A8A]" />
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Add Individual or Team Registration
              </h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={manualRegEventId}
                onChange={(e) => setManualRegEventId(Number(e.target.value))}
                className="px-2.5 py-2 border border-blue-200 rounded-lg bg-white sm:col-span-3"
              >
                {events.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Participant Name"
                value={manualRegName}
                onChange={(e) => setManualRegName(e.target.value)}
                className="px-2.5 py-2 bg-white border border-blue-200 rounded-lg"
              />
              <input
                type="text"
                placeholder="Team Name (if team)"
                value={manualRegTeam}
                onChange={(e) => setManualRegTeam(e.target.value)}
                className="px-2.5 py-2 bg-white border border-blue-200 rounded-lg"
              />
              <button
                type="button"
                onClick={() => {
                  if (manualRegName.trim()) {
                    void handleRegister(manualRegEventId, manualRegName.trim(), manualRegTeam.trim());
                  }
                }}
                className="px-3 py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg"
              >
                Add Entry
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Registrations, QR Passes, Feedback & Certificates */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
        <h2 className="font-display text-base font-semibold text-slate-900">
          Event Registrations, QR Passes &amp; Certificates ({registrations.length})
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {registrations.map((r) => (
            <div key={r.id} className="bg-white border border-blue-200 rounded-lg p-4 flex items-start justify-between gap-4">
              <div className="space-y-1.5 text-xs flex-1 min-w-0">
                <div className="font-mono text-[#1E3A8A] font-semibold">{r.registration_qr}</div>
                <div className="text-sm font-semibold text-slate-900 truncate">
                  {r.event_title || `Event #${r.event_id}`}
                </div>
                <div className="text-slate-700">
                  {r.participant_name} {r.team_name ? `· Team ${r.team_name}` : '· Individual'} ({r.department})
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
                      className="text-[#1E3A8A] font-medium hover:underline"
                    >
                      Submit Feedback
                    </button>
                  )}
                  {r.certificate_code && (
                    <button
                      type="button"
                      onClick={() => setCertPreview(r)}
                      className="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline"
                    >
                      <Award className="w-3.5 h-3.5" />
                      <span>View Certificate ({r.certificate_code})</span>
                    </button>
                  )}
                </div>
              </div>

              {r.qr_data_url && (
                <img
                  src={r.qr_data_url}
                  alt={`Event registration QR ${r.registration_qr}`}
                  className="w-20 h-20 border border-slate-200 rounded bg-white p-1 shrink-0"
                />
              )}
            </div>
          ))}
        </div>
      </div>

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
              from the Department of <span className="font-semibold text-slate-900">{certPreview.department}</span> actively participated in{' '}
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
