import React, { useState } from 'react';
import { Clock, Download, IdCard, PlusCircle } from 'lucide-react';
import { apiFetch, downloadCsv } from '../../lib/api.ts';
import type { LatecomerRecord, UserProfile } from '../../../types/visioncampus.ts';

interface LatecomerModuleProps {
  currentUser: UserProfile;
  latecomers: LatecomerRecord[];
  usersList: UserProfile[];
  onRefresh: () => void;
}

export const LatecomerModule: React.FC<LatecomerModuleProps> = ({
  currentUser,
  latecomers,
  usersList,
  onRefresh,
}) => {
  const [filter, setFilter] = useState<'all' | 'id_held' | 'high_risk'>('all');
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [personName, setPersonName] = useState('');
  const [roleType, setRoleType] = useState<'student' | 'staff'>('student');
  const [department, setDepartment] = useState(currentUser.department === 'Administration' ? 'CSE' : currentUser.department);
  const [arrivalTime, setArrivalTime] = useState('09:22');
  const [minutesLate, setMinutesLate] = useState(22);
  const [idCollected, setIdCollected] = useState(true);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const canLog = ['super_admin', 'campus_admin', 'security', 'hod'].includes(currentUser.role);

  const filtered = latecomers.filter((l) => {
    if (filter === 'id_held') return l.id_card_collected === 1 && l.id_card_returned === 0;
    if (filter === 'high_risk') return (l.ml_risk_score ?? 0) >= 60 || l.repeat_count >= 3;
    return true;
  });

  const handleSelectDirectoryPerson = (uid: string) => {
    setSelectedUserId(uid);
    const match = usersList.find((u) => String(u.id) === uid);
    if (match) {
      setPersonName(match.name);
      setDepartment(match.department);
      setRoleType(match.role === 'student' ? 'student' : 'staff');
    }
  };

  const handleLogLatecomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setMsg(null);
    try {
      await apiFetch('/api/latecomers', {
        method: 'POST',
        body: JSON.stringify({
          user_id: selectedUserId ? Number(selectedUserId) : null,
          person_name: personName,
          role_type: roleType,
          department,
          arrival_time: arrivalTime,
          minutes_late: minutesLate,
          id_card_collected: idCollected,
          reason: reason || 'Late arrival at main gate',
          date: new Date().toISOString().slice(0, 10),
        }),
      });
      setPersonName('');
      setSelectedUserId('');
      setReason('');
      setMsg('Late arrival logged and attendance risk register updated.');
      onRefresh();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Failed to log latecomer');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReturnId = async (id: number) => {
    await apiFetch(`/api/latecomers/${id}/return-id`, { method: 'PATCH' });
    onRefresh();
  };

  return (
    <div className="space-y-6">
      {msg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium rounded-lg">
          {msg}
        </div>
      )}

      {canLog && (
        <form onSubmit={handleLogLatecomer} className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-blue-200 pb-3">
            <PlusCircle className="w-4 h-4 text-[#1E3A8A]" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Record Late Arrival &amp; ID Card Collection
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <label className="block">
              <span className="text-slate-700">Select From Directory (Optional)</span>
              <select
                value={selectedUserId}
                onChange={(e) => handleSelectDirectoryPerson(e.target.value)}
                className="mt-1 w-full px-3 py-2 border border-blue-200 rounded-lg bg-white"
              >
                <option value="">Manual entry...</option>
                {usersList.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.roll_or_emp_id})
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-slate-700">Person Name</span>
              <input
                type="text"
                required
                value={personName}
                onChange={(e) => setPersonName(e.target.value)}
                placeholder="Student or staff name"
                className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="text-slate-700">Department</span>
              <input
                type="text"
                required
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-slate-700">Arrival Time</span>
                <input
                  type="time"
                  required
                  value={arrivalTime}
                  onChange={(e) => setArrivalTime(e.target.value)}
                  className="mt-1 w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg font-mono"
                />
              </label>
              <label className="block">
                <span className="text-slate-700">Mins Late</span>
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={minutesLate}
                  onChange={(e) => setMinutesLate(Number(e.target.value))}
                  className="mt-1 w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg font-mono tabular-nums"
                />
              </label>
            </div>
            <label className="block sm:col-span-2">
              <span className="text-slate-700">Reason</span>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Transit delay, medical, etc."
                className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
              />
            </label>
            <label className="flex items-center gap-2 pt-5 text-slate-700 font-medium">
              <input
                type="checkbox"
                checked={idCollected}
                onChange={(e) => setIdCollected(e.target.checked)}
                className="rounded border-blue-300"
              />
              <span>Collect Campus ID Card</span>
            </label>
            <div className="pt-3 flex items-end">
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2 px-4 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg transition-colors"
              >
                {submitting ? 'Logging...' : 'Log Late Arrival'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Records Table */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#1E3A8A]" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Latecomer &amp; Repeat Risk Register ({filtered.length})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-white border border-blue-200 rounded-lg">
              {[
                { id: 'all', label: 'All' },
                { id: 'id_held', label: 'ID Card Held' },
                { id: 'high_risk', label: 'High Repeat Risk' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFilter(t.id as 'all' | 'id_held' | 'high_risk')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    filter === t.id ? 'bg-[#1E3A8A] text-white shadow-sm' : 'text-slate-600 hover:text-[#1E3A8A]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  'latecomers_report.csv',
                  ['Date', 'Name', 'Dept', 'Arrival', 'Minutes Late', 'Repeats', 'ID Status', 'Repeat Risk %'],
                  filtered.map((l) => [
                    l.date,
                    l.person_name,
                    l.department,
                    l.arrival_time,
                    l.minutes_late,
                    l.repeat_count,
                    l.id_card_returned ? 'Returned' : l.id_card_collected ? 'Held' : 'None',
                    l.ml_risk_score ?? '',
                  ])
                )
              }
              className="px-3 py-1.5 bg-white border border-blue-200 hover:bg-blue-50 text-[#1E3A8A] text-xs font-medium rounded-lg flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                <th className="py-2.5 px-3 font-semibold">Date</th>
                <th className="py-2.5 px-3 font-semibold">Person</th>
                <th className="py-2.5 px-3 font-semibold">Dept</th>
                <th className="py-2.5 px-3 font-semibold">Arrival</th>
                <th className="py-2.5 px-3 font-semibold text-right">Repeats</th>
                <th className="py-2.5 px-3 font-semibold">ID Card</th>
                <th className="py-2.5 px-3 font-semibold text-right">Repeat Risk</th>
                {canLog && <th className="py-2.5 px-3 font-semibold text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-blue-100">
              {filtered.map((l) => (
                <tr key={l.id} className="hover:bg-blue-50/40">
                  <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">{l.date}</td>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-900">{l.person_name}</div>
                    <div className="text-[11px] text-slate-500 truncate max-w-xs">{l.reason}</div>
                  </td>
                  <td className="py-2.5 px-3 text-slate-700">{l.department}</td>
                  <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">
                    {l.arrival_time} (+{l.minutes_late}m)
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-800">
                    {l.repeat_count}x
                  </td>
                  <td className="py-2.5 px-3">
                    {l.id_card_collected === 0 ? (
                      <span className="text-slate-500">Not Collected</span>
                    ) : l.id_card_returned === 1 ? (
                      <span className="text-emerald-700 font-medium">Returned</span>
                    ) : (
                      <span className="text-amber-700 font-semibold">Held at Gate</span>
                    )}
                  </td>
                  <td className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                    l.ml_risk_tier === 'High' ? 'text-red-600' : l.ml_risk_tier === 'Moderate' ? 'text-amber-600' : 'text-emerald-700'
                  }`}>
                    {l.ml_risk_score?.toFixed(1)}% · {l.ml_risk_tier}
                  </td>
                  {canLog && (
                    <td className="py-2.5 px-3 text-right">
                      {l.id_card_collected === 1 && l.id_card_returned === 0 && (
                        <button
                          type="button"
                          onClick={() => void handleReturnId(l.id)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A8A] hover:underline"
                        >
                          <IdCard className="w-3.5 h-3.5" />
                          <span>Return ID</span>
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-slate-500">
                    No latecomer records match this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
