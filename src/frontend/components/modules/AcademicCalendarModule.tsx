import React, { useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, PlusCircle, Trash2 } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type { AcademicCalendarDay, UserProfile } from '../../../types/visioncampus.ts';

interface AcademicCalendarModuleProps {
  currentUser: UserProfile;
  calendarDays: AcademicCalendarDay[];
  onRefresh: () => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

export const AcademicCalendarModule: React.FC<AcademicCalendarModuleProps> = ({
  currentUser,
  calendarDays,
  onRefresh,
}) => {
  const canManage = ['super_admin', 'campus_admin', 'hod', 'faculty'].includes(currentUser.role);
  const canDelete = ['super_admin', 'campus_admin', 'hod'].includes(currentUser.role);

  const now = new Date();
  const [viewYear, setViewYear] = useState(now.getFullYear());
  const [viewMonth, setViewMonth] = useState(now.getMonth()); // 0-indexed
  const [selectedDate, setSelectedDate] = useState(now.toISOString().slice(0, 10));

  // Add entry form
  const [newDate, setNewDate] = useState(now.toISOString().slice(0, 10));
  const [newTitle, setNewTitle] = useState('');
  const [newType, setNewType] = useState<AcademicCalendarDay['day_type']>('Holiday');
  const [newNotes, setNewNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const monthPrefix = `${viewYear}-${pad2(viewMonth + 1)}`;
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay();

  const entriesByDate = useMemo(() => {
    const map = new Map<string, AcademicCalendarDay[]>();
    for (const item of calendarDays) {
      const list = map.get(item.event_date) || [];
      list.push(item);
      map.set(item.event_date, list);
    }
    return map;
  }, [calendarDays]);

  const monthStats = useMemo(() => {
    let holidays = 0;
    let working = 0;
    let exams = 0;
    let events = 0;

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${monthPrefix}-${pad2(d)}`;
      const dow = new Date(viewYear, viewMonth, d).getDay();
      const entries = entriesByDate.get(dateStr) || [];
      if (entries.some((e) => e.day_type === 'Exam Day')) {
        exams++;
      } else if (entries.some((e) => e.day_type === 'Holiday')) {
        holidays++;
      } else if (entries.some((e) => e.day_type === 'Campus Event')) {
        events++;
      } else if (entries.some((e) => e.day_type === 'Working Day')) {
        working++;
      } else if (dow === 0) {
        holidays++;
      } else {
        working++;
      }
    }
    return { holidays, working, exams, events };
  }, [daysInMonth, monthPrefix, viewYear, viewMonth, entriesByDate]);

  const monthEntries = useMemo(
    () => calendarDays.filter((c) => c.event_date.startsWith(monthPrefix)),
    [calendarDays, monthPrefix]
  );

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/academic-calendar', {
        method: 'POST',
        body: JSON.stringify({
          event_date: newDate,
          title: newTitle,
          day_type: newType,
          department: 'All',
          notes: newNotes,
        }),
      });
      setNewTitle('');
      setNewNotes('');
      setSelectedDate(newDate);
      onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    await apiFetch(`/api/academic-calendar/${id}`, { method: 'DELETE' });
    onRefresh();
  };

  const monthLabel = new Date(viewYear, viewMonth, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
  const selectedEntries = entriesByDate.get(selectedDate) || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Academic Calendar — Holidays &amp; Working Days
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Official monthly schedule showing working days, gazetted holidays, examination dates, and campus events
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => shiftMonth(-1)}
            className="p-2 bg-[#EFF6FF] border border-blue-200 hover:border-[#1E3A8A] rounded-lg text-slate-700 cursor-pointer"
            aria-label="Previous month"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="px-4 py-2 bg-[#EFF6FF] border border-blue-200 rounded-lg font-display text-xs font-bold text-[#1E3A8A] min-w-[150px] text-center">
            {monthLabel}
          </div>
          <button
            type="button"
            onClick={() => shiftMonth(1)}
            className="p-2 bg-[#EFF6FF] border border-blue-200 hover:border-[#1E3A8A] rounded-lg text-slate-700 cursor-pointer"
            aria-label="Next month"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] grid grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-blue-200">
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Working Days</div>
          <div className="font-display text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">{monthStats.working}</div>
          <div className="text-xs text-slate-600 mt-0.5">Instructional days this month</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Holidays &amp; Sundays</div>
          <div className="font-display text-2xl font-bold text-red-700 mt-1.5 tabular-nums">{monthStats.holidays}</div>
          <div className="text-xs text-slate-600 mt-0.5">Campus closed / recess</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Examination Days</div>
          <div className="font-display text-2xl font-bold text-amber-700 mt-1.5 tabular-nums">{monthStats.exams}</div>
          <div className="text-xs text-slate-600 mt-0.5">Internal &amp; practical exams</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Campus Events</div>
          <div className="font-display text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums">{monthStats.events}</div>
          <div className="text-xs text-slate-600 mt-0.5">Symposiums &amp; special days</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Monthly Calendar Grid */}
        <div className="lg:col-span-8 bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 mb-4 border-b border-blue-200">
            <div className="flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-[#1E3A8A]" />
              <h2 className="font-display text-sm font-semibold text-slate-900">{monthLabel} Grid</h2>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-700">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#1E3A8A]" />
                Working Day
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-red-600" />
                Holiday
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-600" />
                Exam Day
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600" />
                Event
              </span>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-2">
            {WEEKDAYS.map((w) => (
              <div key={w} className="py-1">
                {w}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {Array.from({ length: firstDayOfWeek }).map((_, i) => (
              <div key={`empty-${i}`} className="h-20 rounded-lg bg-blue-50/40 border border-transparent" />
            ))}
            {Array.from({ length: daysInMonth }).map((_, idx) => {
              const day = idx + 1;
              const dateStr = `${monthPrefix}-${pad2(day)}`;
              const dow = new Date(viewYear, viewMonth, day).getDay();
              const entries = entriesByDate.get(dateStr) || [];
              const primary = entries[0];
              const isSunday = dow === 0;
              const isSelected = selectedDate === dateStr;

              let cellBg = 'bg-white border-blue-200';
              let tagText = isSunday ? 'Sunday Off' : 'Working';
              let tagColor = isSunday ? 'text-red-700' : 'text-[#1E3A8A]';

              if (primary) {
                if (primary.day_type === 'Holiday') {
                  cellBg = 'bg-red-50 border-red-200';
                  tagText = primary.title;
                  tagColor = 'text-red-700 font-semibold';
                } else if (primary.day_type === 'Exam Day') {
                  cellBg = 'bg-amber-50 border-amber-200';
                  tagText = primary.title;
                  tagColor = 'text-amber-800 font-semibold';
                } else if (primary.day_type === 'Campus Event') {
                  cellBg = 'bg-emerald-50 border-emerald-200';
                  tagText = primary.title;
                  tagColor = 'text-emerald-800 font-semibold';
                } else {
                  cellBg = 'bg-white border-blue-300';
                  tagText = primary.title;
                  tagColor = 'text-[#1E3A8A] font-semibold';
                }
              } else if (isSunday) {
                cellBg = 'bg-red-50/70 border-red-200';
              }

              return (
                <button
                  key={dateStr}
                  type="button"
                  onClick={() => {
                    setSelectedDate(dateStr);
                    setNewDate(dateStr);
                  }}
                  className={`h-20 p-2 rounded-lg border text-left flex flex-col justify-between transition-all cursor-pointer ${cellBg} ${
                    isSelected ? 'ring-2 ring-[#1E3A8A]' : 'hover:border-[#1E3A8A]'
                  }`}
                >
                  <span className="font-mono text-xs font-bold text-slate-900 tabular-nums">{day}</span>
                  <span className={`text-[10px] leading-tight line-clamp-2 ${tagColor}`}>{tagText}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Side Column: Selected Date Details + Month List + Add Event */}
        <div className="lg:col-span-4 space-y-6">
          <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Selected Date</div>
            <div className="font-mono text-lg font-bold text-slate-900 mt-1">{selectedDate}</div>
            <div className="mt-3 space-y-2">
              {selectedEntries.length === 0 ? (
                <div className="p-3 bg-white border border-blue-200 rounded-lg text-xs text-slate-700">
                  {new Date(selectedDate + 'T00:00:00').getDay() === 0
                    ? 'Sunday Weekly Holiday — campus closed.'
                    : 'Regular Working Day — classes and labs run as per timetable.'}
                </div>
              ) : (
                selectedEntries.map((ev) => (
                  <div key={ev.id} className="p-3 bg-white border border-blue-200 rounded-lg text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{ev.title}</span>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(ev.id)}
                          className="text-slate-400 hover:text-red-700 cursor-pointer"
                          title="Remove entry"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="text-[11px] font-semibold text-[#1E3A8A]">
                      {ev.day_type} · {ev.department}
                    </div>
                    {ev.notes && <div className="text-[11px] text-slate-600">{ev.notes}</div>}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
            <h2 className="font-display text-sm font-semibold text-slate-900 pb-2.5 mb-3 border-b border-blue-200">
              Marked Dates in {monthLabel}
            </h2>
            <div className="divide-y divide-blue-200/70 max-h-56 overflow-y-auto pr-1">
              {monthEntries.length === 0 ? (
                <div className="text-xs text-slate-500 py-3">No special entries marked for this month.</div>
              ) : (
                monthEntries.map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => setSelectedDate(ev.event_date)}
                    className="w-full py-2 text-left text-xs hover:bg-blue-100/50 rounded px-1 cursor-pointer"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-slate-900">{ev.event_date}</span>
                      <span
                        className={`text-[11px] font-semibold ${
                          ev.day_type === 'Holiday'
                            ? 'text-red-700'
                            : ev.day_type === 'Exam Day'
                            ? 'text-amber-700'
                            : ev.day_type === 'Campus Event'
                            ? 'text-emerald-700'
                            : 'text-[#1E3A8A]'
                        }`}
                      >
                        {ev.day_type}
                      </span>
                    </div>
                    <div className="text-slate-700 truncate">{ev.title}</div>
                  </button>
                ))
              )}
            </div>
          </div>

          {canManage && (
            <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
              <div className="flex items-center gap-2 pb-3 mb-3 border-b border-blue-200">
                <PlusCircle className="w-4 h-4 text-[#1E3A8A]" />
                <h2 className="font-display text-sm font-semibold text-slate-900">Mark Holiday / Working Day</h2>
              </div>
              <form onSubmit={handleAdd} className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Date</label>
                    <input
                      type="date"
                      value={newDate}
                      onChange={(e) => setNewDate(e.target.value)}
                      required
                      className="w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Day Type</label>
                    <select
                      value={newType}
                      onChange={(e) => setNewType(e.target.value as AcademicCalendarDay['day_type'])}
                      className="w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                    >
                      <option value="Holiday">Holiday</option>
                      <option value="Working Day">Working Day</option>
                      <option value="Exam Day">Exam Day</option>
                      <option value="Campus Event">Campus Event</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Title</label>
                  <input
                    type="text"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    required
                    placeholder="e.g., Republic Day or Working Saturday"
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Notes</label>
                  <input
                    type="text"
                    value={newNotes}
                    onChange={(e) => setNewNotes(e.target.value)}
                    placeholder="Optional timetable or closure details"
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  />
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-2.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Calendar Entry'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
