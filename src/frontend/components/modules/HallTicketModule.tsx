import React, { useMemo, useState } from 'react';
import { CheckCircle2, FileCheck, Printer, QrCode, Search, ShieldAlert, Ticket } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type { HallTicket, UserProfile } from '../../../types/visioncampus.ts';

interface HallTicketModuleProps {
  currentUser: UserProfile;
  hallTickets: HallTicket[];
  usersList: UserProfile[];
  onRefresh: () => void;
}

export const HallTicketModule: React.FC<HallTicketModuleProps> = ({
  currentUser,
  hallTickets,
  usersList,
  onRefresh,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | 'Issued' | 'Held'>('All');
  const [selectedId, setSelectedId] = useState<number | null>(hallTickets[0]?.id ?? null);
  const [verifyCode, setVerifyCode] = useState('');
  const [verifyFeedback, setVerifyFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  // Staff issuance form state
  const studentOptions = useMemo(
    () =>
      usersList.filter(
        (u) => u.role === 'student' && (currentUser.role !== 'hod' && currentUser.role !== 'faculty' ? true : u.department === currentUser.department)
      ),
    [usersList, currentUser.role, currentUser.department]
  );
  const [issueUserId, setIssueUserId] = useState<number>(studentOptions[0]?.id ?? 0);
  const [examSession, setExamSession] = useState('End Semester Examinations · Nov/Dec 2026');
  const [examCenter, setExamCenter] = useState('Turing Block A · Main Exam Wing');
  const [hallRoom, setHallRoom] = useState('CSE-201');
  const [seatNumber, setSeatNumber] = useState('A-21');
  const [submitting, setSubmitting] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const canManage = ['super_admin', 'campus_admin', 'hod', 'faculty'].includes(currentUser.role);
  const canVerifyGate = ['super_admin', 'campus_admin', 'security', 'hod', 'faculty'].includes(currentUser.role);

  const filteredTickets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hallTickets.filter((t) => {
      if (statusFilter !== 'All' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.student_name.toLowerCase().includes(q) ||
        t.roll_or_emp_id.toLowerCase().includes(q) ||
        t.qr_token.toLowerCase().includes(q) ||
        t.hall_room.toLowerCase().includes(q)
      );
    });
  }, [hallTickets, search, statusFilter]);

  const activeTicket =
    filteredTickets.find((t) => t.id === selectedId) ||
    hallTickets.find((t) => t.id === selectedId) ||
    filteredTickets[0] ||
    hallTickets[0] ||
    null;

  const issuedCount = hallTickets.filter((t) => t.status === 'Issued').length;
  const heldCount = hallTickets.filter((t) => t.status === 'Held').length;

  const handleIssueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = issueUserId || studentOptions[0]?.id;
    if (!targetId) return;
    setSubmitting(true);
    setActionErr(null);
    setActionMsg(null);
    try {
      const res = await apiFetch<{ id: number; qr_token: string; status: string }>('/api/hall-tickets', {
        method: 'POST',
        body: JSON.stringify({
          user_id: targetId,
          exam_session: examSession,
          exam_center: examCenter,
          hall_room: hallRoom,
          seat_number: seatNumber,
        }),
      });
      setSelectedId(res.id);
      setActionMsg(`Hall ticket ${res.qr_token} created with status ${res.status}.`);
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to issue hall ticket');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (ticket: HallTicket) => {
    const nextStatus = ticket.status === 'Issued' ? 'Held' : 'Issued';
    setActionErr(null);
    setActionMsg(null);
    try {
      await apiFetch(`/api/hall-tickets/${ticket.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setActionMsg(`${ticket.roll_or_emp_id} hall ticket marked ${nextStatus}.`);
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Failed to update hall ticket');
    }
  };

  const handleVerifyToken = (e: React.FormEvent) => {
    e.preventDefault();
    const code = verifyCode.trim().toLowerCase();
    if (!code) return;
    const match = hallTickets.find(
      (t) => t.qr_token.toLowerCase() === code || t.roll_or_emp_id.toLowerCase() === code
    );
    if (!match) {
      setVerifyFeedback({ ok: false, message: `No hall ticket found matching "${verifyCode.trim()}".` });
      return;
    }
    setSelectedId(match.id);
    if (match.status === 'Issued') {
      setVerifyFeedback({
        ok: true,
        message: `VERIFIED · ${match.student_name} (${match.roll_or_emp_id}) · Room ${match.hall_room}, Seat ${match.seat_number}`,
      });
    } else {
      setVerifyFeedback({
        ok: false,
        message: `HOLD ALERT · ${match.student_name} (${match.roll_or_emp_id}) is on Attendance Hold (${match.attendance_pct}%).`,
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Examination Hall Ticket &amp; Admit Card
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Official exam hall seat allocation, attendance eligibility check, QR verification, and printable admit cards
          </p>
        </div>
        {activeTicket && (
          <button
            type="button"
            onClick={() => window.print()}
            className="px-4 py-2.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>Print Admit Card</span>
          </button>
        )}
      </div>

      {/* KPI Strip */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-blue-200 no-print">
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Total Admit Cards</div>
          <div className="font-display text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">{hallTickets.length}</div>
          <div className="text-xs text-slate-600 mt-0.5">Active exam session</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Issued &amp; Cleared</div>
          <div className="font-display text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums">{issuedCount}</div>
          <div className="text-xs text-slate-600 mt-0.5">Eligible (≥75% attendance)</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Attendance Hold</div>
          <div className="font-display text-2xl font-bold text-red-700 mt-1.5 tabular-nums">{heldCount}</div>
          <div className="text-xs text-slate-600 mt-0.5">Requires HOD clearance</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Selected Seat</div>
          <div className="font-mono text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {activeTicket ? `${activeTicket.hall_room} · ${activeTicket.seat_number}` : '—'}
          </div>
          <div className="text-xs text-slate-600 mt-0.5">{activeTicket ? activeTicket.semester : 'No ticket selected'}</div>
        </div>
      </div>

      {actionMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium rounded-lg no-print">
          {actionMsg}
        </div>
      )}
      {actionErr && (
        <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-lg no-print">
          {actionErr}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Directory + QR Check + Issuance */}
        <div className="lg:col-span-5 space-y-6 no-print">
          <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
            <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-blue-200">
              <div className="flex items-center gap-2">
                <Ticket className="w-4 h-4 text-[#1E3A8A]" />
                <h2 className="font-display text-sm font-semibold text-slate-900">Hall Ticket Directory</h2>
              </div>
              <div className="flex items-center gap-1">
                {(['All', 'Issued', 'Held'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setStatusFilter(tab)}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      statusFilter === tab
                        ? 'bg-[#1E3A8A] text-white'
                        : 'bg-white border border-blue-200 text-slate-700 hover:border-[#1E3A8A]'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative mb-3">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search student, roll no, room, or token..."
                className="w-full pl-8 pr-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1E3A8A]"
              />
            </div>

            <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
              {filteredTickets.length === 0 ? (
                <div className="p-4 bg-white border border-blue-200 rounded-lg text-xs text-slate-600 text-center">
                  No hall tickets match the current filter.
                </div>
              ) : (
                filteredTickets.map((t) => {
                  const isSelected = activeTicket?.id === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedId(t.id)}
                      className={`w-full text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-white border-[#1E3A8A] ring-1 ring-[#1E3A8A]'
                          : 'bg-white border-blue-200 hover:border-[#1E3A8A]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 truncate">{t.student_name}</span>
                        <span
                          className={`text-[11px] font-semibold shrink-0 ${
                            t.status === 'Issued' ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {t.status}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 mt-1 font-mono tabular-nums flex items-center justify-between gap-2">
                        <span>
                          {t.roll_or_emp_id} · {t.department}
                        </span>
                        <span>
                          {t.hall_room} ({t.seat_number})
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {canVerifyGate && (
            <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
              <div className="flex items-center gap-2 mb-3">
                <QrCode className="w-4 h-4 text-[#1E3A8A]" />
                <h2 className="font-display text-sm font-semibold text-slate-900">Exam Hall Entry Verification</h2>
              </div>
              <form onSubmit={handleVerifyToken} className="flex gap-2">
                <input
                  type="text"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value)}
                  placeholder="Enter roll no or VC-HT-... token"
                  className="flex-1 px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900 focus:outline-none focus:border-[#1E3A8A]"
                />
                <button
                  type="submit"
                  className="px-3.5 py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Verify
                </button>
              </form>
              {verifyFeedback && (
                <div
                  className={`mt-3 p-2.5 rounded-lg border text-xs font-medium ${
                    verifyFeedback.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-700'
                  }`}
                >
                  {verifyFeedback.message}
                </div>
              )}
            </div>
          )}

          {canManage && studentOptions.length > 0 && (
            <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
              <div className="flex items-center gap-2 pb-3 mb-3 border-b border-blue-200">
                <FileCheck className="w-4 h-4 text-[#1E3A8A]" />
                <h2 className="font-display text-sm font-semibold text-slate-900">Generate Student Hall Ticket</h2>
              </div>
              <form onSubmit={handleIssueSubmit} className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Student</label>
                  <select
                    value={issueUserId || studentOptions[0]?.id}
                    onChange={(e) => setIssueUserId(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  >
                    {studentOptions.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name} ({st.roll_or_emp_id} · Att {st.attendance_pct}%)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Exam Session</label>
                  <input
                    type="text"
                    value={examSession}
                    onChange={(e) => setExamSession(e.target.value)}
                    required
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Exam Center</label>
                  <input
                    type="text"
                    value={examCenter}
                    onChange={(e) => setExamCenter(e.target.value)}
                    required
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Hall Room</label>
                    <input
                      type="text"
                      value={hallRoom}
                      onChange={(e) => setHallRoom(e.target.value)}
                      required
                      className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Seat No</label>
                    <input
                      type="text"
                      value={seatNumber}
                      onChange={(e) => setSeatNumber(e.target.value)}
                      required
                      className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  {submitting ? 'Generating...' : 'Generate Hall Ticket'}
                </button>
              </form>
            </div>
          )}
        </div>

        {/* Right Column: Official Admit Card Preview */}
        <div className="lg:col-span-7">
          {!activeTicket ? (
            <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl p-10 text-center text-xs text-slate-600">
              No hall ticket has been issued for this account yet.
            </div>
          ) : (
            <div className="bg-white border-2 border-[#1E3A8A] rounded-xl overflow-hidden shadow-[0_2px_10px_rgba(30,58,138,0.08)]">
              {/* Official Navy Institutional Banner */}
              <div className="bg-[#1E3A8A] text-white px-6 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-blue-200 font-semibold">
                    Visioncampus Institute of Technology · Office of Examinations
                  </div>
                  <h2 className="font-display text-lg font-bold text-white mt-0.5">
                    EXAMINATION HALL TICKET / ADMIT CARD
                  </h2>
                  <div className="text-xs text-blue-100 mt-0.5">{activeTicket.exam_session}</div>
                </div>
                <div className="text-left sm:text-right shrink-0">
                  <div
                    className={`inline-block px-3 py-1 rounded text-xs font-bold uppercase tracking-wider ${
                      activeTicket.status === 'Issued'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-red-600 text-white'
                    }`}
                  >
                    {activeTicket.status === 'Issued' ? 'Cleared · Valid' : 'Held · Attendance <75%'}
                  </div>
                  <div className="font-mono text-[11px] text-blue-200 mt-1">{activeTicket.qr_token}</div>
                </div>
              </div>

              {/* Candidate Summary & QR */}
              <div className="p-6 bg-[#EFF6FF]/60 border-b border-blue-200 grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
                <div className="md:col-span-8 grid grid-cols-2 gap-y-3 gap-x-4 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-500 uppercase tracking-wider">Candidate Name</div>
                    <div className="font-semibold text-slate-900 mt-0.5">{activeTicket.student_name}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 uppercase tracking-wider">Register / Roll No</div>
                    <div className="font-mono font-semibold text-slate-900 mt-0.5">{activeTicket.roll_or_emp_id}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 uppercase tracking-wider">Department &amp; Sem</div>
                    <div className="font-medium text-slate-900 mt-0.5">
                      {activeTicket.department} · {activeTicket.semester}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 uppercase tracking-wider">Attendance Standing</div>
                    <div
                      className={`font-mono font-semibold tabular-nums mt-0.5 ${
                        activeTicket.attendance_pct >= 75 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {activeTicket.attendance_pct.toFixed(1)}% ({activeTicket.eligible ? 'Eligible' : 'Below 75%'})
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 uppercase tracking-wider">Examination Center</div>
                    <div className="font-medium text-slate-900 mt-0.5">{activeTicket.exam_center}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 uppercase tracking-wider">Hall Room &amp; Seat</div>
                    <div className="font-mono font-bold text-[#1E3A8A] mt-0.5">
                      {activeTicket.hall_room} · Seat {activeTicket.seat_number}
                    </div>
                  </div>
                </div>

                <div className="md:col-span-4 flex flex-col items-center justify-center bg-white border border-blue-200 rounded-lg p-3">
                  {activeTicket.qr_data_url ? (
                    <img
                      src={activeTicket.qr_data_url}
                      alt={`QR code for ${activeTicket.qr_token}`}
                      className="w-28 h-28 object-contain"
                    />
                  ) : (
                    <QrCode className="w-20 h-20 text-[#1E3A8A]" />
                  )}
                  <span className="font-mono text-[10px] text-slate-600 mt-1">{activeTicket.qr_token}</span>
                </div>
              </div>

              {activeTicket.status === 'Held' && (
                <div className="px-6 py-3 bg-red-50 border-b border-red-200 flex items-center justify-between gap-3 text-xs text-red-800">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0 text-red-700" />
                    <span>
                      Hall ticket is currently on hold due to attendance standing ({activeTicket.attendance_pct}%). Contact HOD / Exam Cell for condonation.
                    </span>
                  </div>
                </div>
              )}

              {/* Subject Schedule Table */}
              <div className="p-6">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-display text-sm font-semibold text-slate-900">
                    Registered Examination Papers
                  </h3>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => void handleToggleStatus(activeTicket)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer no-print ${
                        activeTicket.status === 'Issued'
                          ? 'border-red-300 text-red-700 hover:bg-red-50'
                          : 'bg-emerald-700 border-emerald-700 text-white hover:bg-emerald-800'
                      }`}
                    >
                      {activeTicket.status === 'Issued' ? 'Place on Hold' : 'Approve & Release Ticket'}
                    </button>
                  )}
                </div>

                <div className="overflow-x-auto border border-blue-200 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                        <th className="py-2.5 px-3 font-semibold">Code</th>
                        <th className="py-2.5 px-3 font-semibold">Subject Title</th>
                        <th className="py-2.5 px-3 font-semibold">Exam Date</th>
                        <th className="py-2.5 px-3 font-semibold">Session</th>
                        <th className="py-2.5 px-3 font-semibold">Room / Seat</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-blue-100">
                      {activeTicket.subjects.map((sub) => (
                        <tr key={sub.subject_code} className="hover:bg-blue-50/40">
                          <td className="py-2.5 px-3 font-mono font-semibold text-[#1E3A8A]">{sub.subject_code}</td>
                          <td className="py-2.5 px-3 font-medium text-slate-900">{sub.subject_name}</td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">{sub.exam_date}</td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">{sub.session_time}</td>
                          <td className="py-2.5 px-3 font-mono text-slate-700">
                            {sub.room_code} · {sub.seat_number}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mt-5 pt-4 border-t border-blue-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-[11px] text-slate-500">
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#1E3A8A]" />
                    <span>Issued by {activeTicket.issued_by} · Bring Institute ID Card to the Exam Hall</span>
                  </div>
                  <div className="font-mono">Controller of Examinations</div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
