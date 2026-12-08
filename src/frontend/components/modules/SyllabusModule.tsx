import React, { useMemo, useState } from 'react';
import { BookOpenCheck, PlusCircle } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type { SyllabusUnit, UserProfile } from '../../../types/visioncampus.ts';

interface SyllabusModuleProps {
  currentUser: UserProfile;
  units: SyllabusUnit[];
  onRefresh: () => void;
}

export const SyllabusModule: React.FC<SyllabusModuleProps> = ({
  currentUser,
  units,
  onRefresh,
}) => {
  const canManage = ['super_admin', 'campus_admin', 'hod', 'faculty'].includes(currentUser.role);

  const subjects = useMemo(() => {
    const map = new Map<string, { code: string; name: string; dept: string; semester: string; faculty: string; units: SyllabusUnit[] }>();
    for (const u of units) {
      const key = `${u.department}-${u.subject_code}`;
      if (!map.has(key)) {
        map.set(key, {
          code: u.subject_code,
          name: u.subject_name,
          dept: u.department,
          semester: u.semester,
          faculty: u.faculty_name,
          units: [],
        });
      }
      map.get(key)!.units.push(u);
    }
    return Array.from(map.values());
  }, [units]);

  const [selectedCode, setSelectedCode] = useState<string>('ALL');
  const [subjectCode, setSubjectCode] = useState('CS505');
  const [subjectName, setSubjectName] = useState('Cloud Native DevOps');
  const [unitNo, setUnitNo] = useState(1);
  const [unitTitle, setUnitTitle] = useState('');
  const [topics, setTopics] = useState('');
  const [hours, setHours] = useState(8);
  const [msg, setMsg] = useState<string | null>(null);

  const completedCount = units.filter((u) => u.status === 'Completed').length;
  const inProgressCount = units.filter((u) => u.status === 'In Progress').length;
  const totalHours = units.reduce((s, u) => s + u.lecture_hours, 0);
  const overallPct = units.length ? Math.round((completedCount / units.length) * 100) : 0;

  const visibleSubjects = selectedCode === 'ALL' ? subjects : subjects.filter((s) => s.code === selectedCode);

  const handleStatusChange = async (id: number, status: SyllabusUnit['status']) => {
    await apiFetch(`/api/syllabus/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    onRefresh();
  };

  const handleAddUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/syllabus', {
      method: 'POST',
      body: JSON.stringify({
        department: currentUser.department === 'Administration' ? 'CSE' : currentUser.department,
        semester: 'Semester 5',
        subject_code: subjectCode,
        subject_name: subjectName,
        unit_number: unitNo,
        unit_title: unitTitle,
        topics,
        lecture_hours: hours,
        status: 'Upcoming',
      }),
    });
    setUnitTitle('');
    setTopics('');
    setMsg(`Added Unit ${unitNo} to ${subjectCode.toUpperCase()}.`);
    onRefresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Semester Syllabus &amp; Unit Coverage Tracker
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Track exact units, topics studied, lecture hours, and faculty completion status across current semester subjects
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setSelectedCode('ALL')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
              selectedCode === 'ALL'
                ? 'bg-[#1E3A8A] text-white'
                : 'bg-[#EFF6FF] border border-blue-200 text-slate-700 hover:border-[#1E3A8A]'
            }`}
          >
            All Subjects ({subjects.length})
          </button>
          {subjects.map((sub) => (
            <button
              key={sub.code}
              type="button"
              onClick={() => setSelectedCode(sub.code)}
              className={`px-3 py-1.5 text-xs font-mono font-semibold rounded-lg cursor-pointer ${
                selectedCode === sub.code
                  ? 'bg-[#1E3A8A] text-white'
                  : 'bg-[#EFF6FF] border border-blue-200 text-slate-700 hover:border-[#1E3A8A]'
              }`}
            >
              {sub.code}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-blue-200">
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Syllabus Completed</div>
          <div className="font-mono text-2xl font-bold text-[#1E3A8A] mt-1.5 tabular-nums">{overallPct}%</div>
          <div className="text-xs text-slate-600 mt-0.5">
            {completedCount} of {units.length} units finished
          </div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Active Subjects</div>
          <div className="font-display text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">{subjects.length}</div>
          <div className="text-xs text-slate-600 mt-0.5">Current semester curriculum</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Units In Progress</div>
          <div className="font-display text-2xl font-bold text-amber-700 mt-1.5 tabular-nums">{inProgressCount}</div>
          <div className="text-xs text-slate-600 mt-0.5">Currently being taught</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Total Lecture Hours</div>
          <div className="font-mono text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">{totalHours} hrs</div>
          <div className="text-xs text-slate-600 mt-0.5">Planned instructional hours</div>
        </div>
      </div>

      {msg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium rounded-lg">
          {msg}
        </div>
      )}

      <div className={`grid grid-cols-1 ${canManage ? 'lg:grid-cols-12' : ''} gap-6 items-start`}>
        <div className={`${canManage ? 'lg:col-span-8' : ''} space-y-5`}>
          {visibleSubjects.map((sub) => {
            const done = sub.units.filter((u) => u.status === 'Completed').length;
            const pct = sub.units.length ? Math.round((done / sub.units.length) * 100) : 0;
            return (
              <div
                key={`${sub.dept}-${sub.code}`}
                className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5"
              >
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 mb-3 border-b border-blue-200">
                  <div className="flex items-center gap-2.5">
                    <BookOpenCheck className="w-4 h-4 text-[#1E3A8A]" />
                    <div>
                      <h2 className="font-display text-sm font-semibold text-slate-900">
                        <span className="font-mono text-[#1E3A8A] mr-1.5">{sub.code}</span>
                        {sub.name}
                      </h2>
                      <div className="text-[11px] text-slate-600">
                        {sub.dept} · {sub.semester} · {sub.faculty}
                      </div>
                    </div>
                  </div>
                  <div className="text-left sm:text-right shrink-0">
                    <div className="font-mono text-xs font-bold text-[#1E3A8A] tabular-nums">{pct}% Covered</div>
                    <div className="w-28 h-1.5 bg-blue-100 rounded-xs overflow-hidden mt-1">
                      <div className="h-full bg-[#1E3A8A]" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                        <th className="py-2 px-3 font-semibold">Unit</th>
                        <th className="py-2 px-3 font-semibold">Module &amp; Topics Studied</th>
                        <th className="py-2 px-3 font-semibold text-right">Hrs</th>
                        <th className="py-2 px-3 font-semibold text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-blue-100">
                      {sub.units.map((u) => (
                        <tr key={u.id} className="hover:bg-blue-50/40">
                          <td className="py-2.5 px-3 font-mono font-bold text-[#1E3A8A] whitespace-nowrap">
                            Unit {u.unit_number}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900">{u.unit_title}</div>
                            <div className="text-[11px] text-slate-600 mt-0.5">{u.topics}</div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                            {u.lecture_hours}h
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {canManage ? (
                              <select
                                value={u.status}
                                onChange={(e) => void handleStatusChange(u.id, e.target.value as SyllabusUnit['status'])}
                                className="px-2 py-1 bg-[#EFF6FF] border border-blue-200 rounded text-[11px] font-semibold text-slate-900"
                              >
                                <option value="Completed">Completed</option>
                                <option value="In Progress">In Progress</option>
                                <option value="Upcoming">Upcoming</option>
                              </select>
                            ) : (
                              <span
                                className={`font-semibold ${
                                  u.status === 'Completed'
                                    ? 'text-emerald-700'
                                    : u.status === 'In Progress'
                                    ? 'text-amber-700'
                                    : 'text-slate-500'
                                }`}
                              >
                                {u.status}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>

        {canManage && (
          <div className="lg:col-span-4 bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
            <div className="flex items-center gap-2 pb-3 mb-4 border-b border-blue-200">
              <PlusCircle className="w-4 h-4 text-[#1E3A8A]" />
              <h2 className="font-display text-sm font-semibold text-slate-900">Add Syllabus Unit</h2>
            </div>
            <form onSubmit={handleAddUnit} className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Subject Code</label>
                  <input
                    type="text"
                    value={subjectCode}
                    onChange={(e) => setSubjectCode(e.target.value)}
                    required
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Unit No</label>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={unitNo}
                    onChange={(e) => setUnitNo(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Subject Name</label>
                <input
                  type="text"
                  value={subjectName}
                  onChange={(e) => setSubjectName(e.target.value)}
                  required
                  className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Unit Title</label>
                <input
                  type="text"
                  value={unitTitle}
                  onChange={(e) => setUnitTitle(e.target.value)}
                  required
                  placeholder="e.g., Container Orchestration & CI/CD"
                  className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Topics Covered</label>
                <textarea
                  value={topics}
                  onChange={(e) => setTopics(e.target.value)}
                  required
                  rows={3}
                  placeholder="Comma-separated core topics..."
                  className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Lecture Hours</label>
                <input
                  type="number"
                  min={1}
                  max={25}
                  value={hours}
                  onChange={(e) => setHours(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Save Syllabus Unit
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
