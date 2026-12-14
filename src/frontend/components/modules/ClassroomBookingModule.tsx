import React, { useState } from 'react';
import { Building2, CalendarPlus, Check, X } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type { Classroom, HallBooking, UserProfile } from '../../../types/visioncampus.ts';

interface ClassroomBookingProps {
  mode: 'classrooms' | 'bookings';
  currentUser: UserProfile;
  classrooms: Classroom[];
  bookings: HallBooking[];
  onRefresh: () => void;
}

export const ClassroomBookingModule: React.FC<ClassroomBookingProps> = ({
  mode,
  currentUser,
  classrooms,
  bookings,
  onRefresh,
}) => {
  const [typeFilter, setTypeFilter] = useState('All');
  const [roomCode, setRoomCode] = useState('');
  const [building, setBuilding] = useState('Turing Block A');
  const [floor, setFloor] = useState('2nd Floor');
  const [roomType, setRoomType] = useState<Classroom['room_type']>('Classroom');
  const [capacity, setCapacity] = useState(60);
  const [facilities, setFacilities] = useState('4K Projector, Smart Board, Dual AC, WiFi-6');
  const [roomDept, setRoomDept] = useState('CSE');

  // Booking form state
  const [bookRoomId, setBookRoomId] = useState<number>(classrooms[0]?.id || 4);
  const [purpose, setPurpose] = useState('');
  const [bookingDate, setBookingDate] = useState(new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState('14:00');
  const [endTime, setEndTime] = useState('16:00');
  const [attendees, setAttendees] = useState(80);
  const [notes, setNotes] = useState('');
  const [selectedRoomId, setSelectedRoomId] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ text: string; isError?: boolean } | null>(null);

  const isDirectAdmin = currentUser.role === 'super_admin' || currentUser.role === 'campus_admin';
  const isHod = currentUser.role === 'hod';
  const isFaculty = currentUser.role === 'faculty';
  const canManageRooms = currentUser.role === 'super_admin';
  const canUpdateRoomStatus = currentUser.role === 'super_admin';
  const canRequestBooking = ['super_admin', 'campus_admin', 'hod', 'faculty'].includes(currentUser.role);
  const canApproveFinal = isDirectAdmin;

  const filteredRooms = classrooms.filter((r) => typeFilter === 'All' || r.room_type === typeFilter);
  const selectedRoom = classrooms.find((r) => r.id === selectedRoomId) || null;
  const buildings = Array.from(new Set(filteredRooms.map((r) => r.building)));

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await apiFetch('/api/classrooms', {
        method: 'POST',
        body: JSON.stringify({
          room_code: roomCode,
          building,
          floor,
          room_type: roomType,
          capacity,
          facilities,
          department: roomDept,
        }),
      });
      setRoomCode('');
      setMsg({ text: 'Classroom / laboratory added to directory.' });
      onRefresh();
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Failed to create room', isError: true });
    }
  };

  const handleRoomStatusChange = async (id: number, status: Classroom['status']) => {
    await apiFetch(`/api/classrooms/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    onRefresh();
  };

  const handleRequestBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await apiFetch('/api/bookings', {
        method: 'POST',
        body: JSON.stringify({
          room_id: bookRoomId,
          purpose,
          booking_date: bookingDate,
          start_time: startTime,
          end_time: endTime,
          expected_attendees: attendees,
          notes,
        }),
      });
      setPurpose('');
      setNotes('');
      setMsg({
        text: isDirectAdmin
          ? 'Hall booking confirmed and scheduled.'
          : isHod
          ? 'Hall booking request sent to Campus Admin for approval.'
          : 'Hall booking request sent to HOD for approval (forwards to Campus Admin).',
      });
      onRefresh();
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Booking failed', isError: true });
    }
  };

  const handleBookingDecision = async (id: number, status: HallBooking['status']) => {
    setMsg(null);
    try {
      await apiFetch(`/api/bookings/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setMsg({
        text:
          status === 'HOD Approved'
            ? `Booking #${id} approved by HOD and forwarded to Campus Admin.`
            : `Booking #${id} updated to ${status}.`,
      });
      onRefresh();
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Unable to update booking status', isError: true });
    }
  };

  return (
    <div className="space-y-6">
      {msg && (
        <div
          className={`p-3 border text-xs font-medium rounded-lg ${
            msg.isError ? 'bg-red-50 border-red-200 text-red-700' : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {msg.text}
        </div>
      )}

      {mode === 'classrooms' && (
        <>
          {canManageRooms && (
            <form onSubmit={handleCreateRoom} className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-blue-200 pb-3">
                <Building2 className="w-4 h-4 text-[#1E3A8A]" />
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Add Classroom, Laboratory, or Hall
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <input
                  type="text"
                  required
                  placeholder="Room Code (e.g. CSE-305)"
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value)}
                  className="px-3 py-2 bg-white border border-blue-200 rounded-lg"
                />
                <input
                  type="text"
                  required
                  placeholder="Building"
                  value={building}
                  onChange={(e) => setBuilding(e.target.value)}
                  className="px-3 py-2 bg-white border border-blue-200 rounded-lg"
                />
                <select
                  value={roomType}
                  onChange={(e) => setRoomType(e.target.value as Classroom['room_type'])}
                  className="px-3 py-2 border border-blue-200 rounded-lg bg-white"
                >
                  <option>Classroom</option>
                  <option>Laboratory</option>
                  <option>Seminar Hall</option>
                  <option>Auditorium</option>
                </select>
                <input
                  type="number"
                  min={10}
                  max={1000}
                  value={capacity}
                  onChange={(e) => setCapacity(Number(e.target.value))}
                  placeholder="Capacity"
                  className="px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono tabular-nums"
                />
                <input
                  type="text"
                  value={floor}
                  onChange={(e) => setFloor(e.target.value)}
                  placeholder="Floor"
                  className="px-3 py-2 bg-white border border-blue-200 rounded-lg"
                />
                <input
                  type="text"
                  value={roomDept}
                  onChange={(e) => setRoomDept(e.target.value)}
                  placeholder="Department"
                  className="px-3 py-2 bg-white border border-blue-200 rounded-lg"
                />
                <input
                  type="text"
                  value={facilities}
                  onChange={(e) => setFacilities(e.target.value)}
                  placeholder="Facilities"
                  className="px-3 py-2 bg-white border border-blue-200 rounded-lg"
                />
                <button
                  type="submit"
                  className="px-4 py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg"
                >
                  Add Room
                </button>
              </div>
            </form>
          )}

          <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Campus Spatial Room Matrix &amp; Directory ({filteredRooms.length})
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Click any room block below to inspect facilities and live slot availability.
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-white border border-blue-200 rounded-lg overflow-x-auto">
                {['All', 'Classroom', 'Laboratory', 'Seminar Hall', 'Auditorium'].map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTypeFilter(t)}
                    className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                      typeFilter === t ? 'bg-[#1E3A8A] text-white shadow-xs' : 'text-slate-600 hover:text-[#1E3A8A]'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            {/* Interactive Building & Room Spatial Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {buildings.map((bldg) => {
                const roomsInBldg = filteredRooms.filter((r) => r.building === bldg);
                return (
                  <div key={bldg} className="bg-white border border-blue-200 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-display font-semibold text-slate-900">{bldg}</span>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {roomsInBldg.filter((r) => r.status === 'Available').length}/{roomsInBldg.length} open
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {roomsInBldg.map((r) => {
                        const isSelected = selectedRoomId === r.id;
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => setSelectedRoomId(isSelected ? null : r.id)}
                            className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-[#1E3A8A] border-[#1E3A8A] text-white'
                                : 'bg-[#EFF6FF]/60 border-blue-200 hover:border-[#1E3A8A]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className={`font-mono text-xs font-bold ${isSelected ? 'text-white' : 'text-slate-900'}`}>
                                {r.room_code}
                              </span>
                              <span
                                className={`text-[10px] font-semibold ${
                                  isSelected
                                    ? 'text-blue-100'
                                    : r.status === 'Available'
                                      ? 'text-emerald-700'
                                      : r.status === 'Maintenance'
                                        ? 'text-red-600'
                                        : 'text-amber-700'
                                }`}
                              >
                                {r.status}
                              </span>
                            </div>
                            <div className={`text-[11px] mt-1 truncate ${isSelected ? 'text-blue-100' : 'text-slate-500'}`}>
                              {r.room_type} · {r.capacity} seats
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {selectedRoom && (
              <div className="p-4 bg-white border border-blue-200 rounded-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="font-display text-sm font-bold text-slate-900">
                    {selectedRoom.room_code} · {selectedRoom.building} ({selectedRoom.floor})
                  </div>
                  <div className="text-slate-600">
                    Facilities: <span className="font-medium text-slate-800">{selectedRoom.facilities}</span>
                  </div>
                  <div className="text-slate-500">
                    Schedule: {selectedRoom.current_schedule}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono font-semibold text-[#1E3A8A] tabular-nums">
                    {selectedRoom.capacity} seats · {selectedRoom.status}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedRoomId(null)}
                    className="px-2.5 py-1 border border-blue-200 bg-white rounded-md text-[#1E3A8A] hover:bg-blue-50 cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            )}

            <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                    <th className="py-2.5 px-3 font-semibold">Room</th>
                    <th className="py-2.5 px-3 font-semibold">Location &amp; Type</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Capacity</th>
                    <th className="py-2.5 px-3 font-semibold">Facilities &amp; Schedule</th>
                    <th className="py-2.5 px-3 font-semibold">Availability</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-blue-100">
                  {filteredRooms.map((r) => (
                    <tr key={r.id} className="hover:bg-blue-50/40">
                      <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {r.room_code}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-800">{r.room_type} · {r.department}</div>
                        <div className="text-[11px] text-slate-500">{r.building}, {r.floor}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">{r.capacity}</td>
                      <td className="py-2.5 px-3">
                        <div className="text-slate-700">{r.facilities}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{r.current_schedule}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        {canUpdateRoomStatus ? (
                          <select
                            value={r.status}
                            onChange={(e) => void handleRoomStatusChange(r.id, e.target.value as Classroom['status'])}
                            className={`px-2 py-1 border border-blue-200 rounded text-xs font-medium bg-white ${
                              r.status === 'Available' ? 'text-emerald-700' : r.status === 'Maintenance' ? 'text-red-600' : 'text-amber-700'
                            }`}
                          >
                            <option value="Available">Available</option>
                            <option value="Occupied">Occupied</option>
                            <option value="Maintenance">Maintenance</option>
                          </select>
                        ) : (
                          <span
                            className={`font-medium ${
                              r.status === 'Available' ? 'text-emerald-700' : r.status === 'Maintenance' ? 'text-red-600' : 'text-amber-700'
                            }`}
                          >
                            {r.status}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {mode === 'bookings' && (
        <>
          {canRequestBooking && (
            <form onSubmit={handleRequestBooking} className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-blue-200 pb-3">
                <div className="flex items-center gap-2">
                  <CalendarPlus className="w-4 h-4 text-[#1E3A8A]" />
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    {isDirectAdmin
                      ? 'Book Seminar Hall, Auditorium, or Classroom Slot'
                      : isHod
                      ? 'Request Seminar Hall or Auditorium (To Campus Admin)'
                      : 'Request Seminar Hall or Auditorium (To HOD -> Campus Admin)'}
                  </h2>
                </div>
                {!isDirectAdmin && (
                  <span className="text-[11px] font-medium text-[#1E3A8A]">
                    {isHod ? 'Sent to Campus Admin for approval' : 'Sent to HOD first, then Campus Admin'}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <label className="block">
                  <span className="text-slate-700">Select Venue / Room</span>
                  <select
                    value={bookRoomId}
                    onChange={(e) => setBookRoomId(Number(e.target.value))}
                    className="mt-1 w-full px-3 py-2 border border-blue-200 rounded-lg bg-white"
                  >
                    {classrooms.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.room_code} · {c.room_type} ({c.capacity} seats)
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block sm:col-span-2">
                  <span className="text-slate-700">Booking Purpose</span>
                  <input
                    type="text"
                    required
                    value={purpose}
                    onChange={(e) => setPurpose(e.target.value)}
                    placeholder="Guest lecture, hackathon orientation, department seminar..."
                    className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-700">Date</span>
                  <input
                    type="date"
                    required
                    value={bookingDate}
                    onChange={(e) => setBookingDate(e.target.value)}
                    className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-700">Start Time</span>
                  <input
                    type="time"
                    required
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-700">End Time</span>
                  <input
                    type="time"
                    required
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-700">Expected Attendees</span>
                  <input
                    type="number"
                    min={5}
                    max={600}
                    value={attendees}
                    onChange={(e) => setAttendees(Number(e.target.value))}
                    className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono tabular-nums"
                  />
                </label>
                <div className="pt-5">
                  <button
                    type="submit"
                    className="w-full py-2 px-4 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg cursor-pointer"
                  >
                    {isDirectAdmin
                      ? 'Confirm Hall Booking'
                      : isFaculty
                      ? 'Send Request to HOD'
                      : 'Send Request to Campus Admin'}
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Hall Booking Queue &amp; Approvals ({bookings.length})
            </h2>
            <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                    <th className="py-2.5 px-3 font-semibold">Venue</th>
                    <th className="py-2.5 px-3 font-semibold">Purpose &amp; Requester</th>
                    <th className="py-2.5 px-3 font-semibold">Date &amp; Slot</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Attendees</th>
                    <th className="py-2.5 px-3 font-semibold">Status</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-blue-100">
                  {bookings.map((b) => (
                    <tr key={b.id} className="hover:bg-blue-50/40">
                      <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">{b.room_code}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{b.purpose}</div>
                        <div className="text-[11px] text-slate-500">
                          {b.requested_by_name} · {b.department}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                        {b.booking_date} · {b.start_time}–{b.end_time}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{b.expected_attendees}</td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`font-semibold ${
                            b.status === 'Approved'
                              ? 'text-emerald-700'
                              : b.status === 'Rejected' || b.status === 'Cancelled'
                                ? 'text-red-600'
                                : 'text-amber-700'
                          }`}
                        >
                          {b.status === 'Pending'
                            ? 'Pending HOD'
                            : b.status === 'HOD Approved'
                            ? 'HOD Approved · Pending Campus Admin'
                            : b.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-2">
                        {isHod && b.status === 'Pending' && b.department === currentUser.department && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleBookingDecision(b.id, 'HOD Approved')}
                              className="inline-flex items-center gap-1 text-emerald-700 font-medium hover:underline cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Approve &amp; Send to Campus Admin</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleBookingDecision(b.id, 'Rejected')}
                              className="inline-flex items-center gap-1 text-red-600 font-medium hover:underline cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Reject</span>
                            </button>
                          </>
                        )}
                        {canApproveFinal && (b.status === 'HOD Approved' || (currentUser.role === 'super_admin' && b.status === 'Pending')) && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleBookingDecision(b.id, 'Approved')}
                              className="inline-flex items-center gap-1 text-emerald-700 font-medium hover:underline cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Approve</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleBookingDecision(b.id, 'Rejected')}
                              className="inline-flex items-center gap-1 text-red-600 font-medium hover:underline cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Reject</span>
                            </button>
                          </>
                        )}
                        {currentUser.role === 'campus_admin' && b.status === 'Pending' && (
                          <span className="text-[11px] text-amber-700 font-medium mr-2">Awaiting HOD</span>
                        )}
                        {b.requested_by_id === currentUser.id && b.status !== 'Cancelled' && b.status !== 'Rejected' && (
                          <button
                            type="button"
                            onClick={() => void handleBookingDecision(b.id, 'Cancelled')}
                            className="text-slate-500 hover:text-red-600 hover:underline"
                          >
                            Cancel
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
