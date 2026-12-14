import React, { useMemo, useState } from 'react';
import { Award, GraduationCap, PlusCircle, Printer, Trash2 } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type { ExamResult, UserProfile } from '../../../types/visioncampus.ts';

interface ExamResultModuleProps {
  currentUser: UserProfile;
  examResults: ExamResult[];
  usersList: UserProfile[];
  onRefresh: () => void;
}

function previewGrade(internal: number, external: number) {
  const total = internal + external;
  const passed = total >= 40 && external >= 20;
  if (!passed) return { total, grade: 'F', gp: 0, status: 'Backlog' as const };
  if (total >= 90) return { total, grade: 'O', gp: 10, status: 'Pass' as const };
  if (total >= 80) return { total, grade: 'A+', gp: 9, status: 'Pass' as const };
  if (total >= 70) return { total, grade: 'A', gp: 8, status: 'Pass' as const };
  if (total >= 60) return { total, grade: 'B+', gp: 7, status: 'Pass' as const };
  if (total >= 50) return { total, grade: 'B', gp: 6, status: 'Pass' as const };
  return { total, grade: 'C', gp: 5, status: 'Pass' as const };
}

export const ExamResultModule: React.FC<ExamResultModuleProps> = ({
  currentUser,
  examResults,
  usersList,
  onRefresh,
}) => {
  const canManage = ['super_admin', 'campus_admin', 'hod', 'faculty'].includes(currentUser.role);
  const isInternalOnlyRole = currentUser.role === 'faculty';
  const canDelete = ['super_admin', 'campus_admin', 'hod'].includes(currentUser.role);

  const studentChoices = useMemo(() => {
    const map = new Map<number, { id: number; name: string; roll: string; dept: string }>();
    for (const r of examResults) {
      map.set(r.user_id, { id: r.user_id, name: r.student_name, roll: r.roll_or_emp_id, dept: r.department });
    }
    for (const u of usersList) {
      if (u.role === 'student' && !map.has(u.id)) {
        map.set(u.id, { id: u.id, name: u.name, roll: u.roll_or_emp_id, dept: u.department });
      }
    }
    return Array.from(map.values());
  }, [examResults, usersList]);

  const [selectedStudentId, setSelectedStudentId] = useState<number | 'all'>(
    currentUser.role === 'student' ? currentUser.id : studentChoices[0]?.id ?? 'all'
  );
  const [selectedSemester, setSelectedSemester] = useState<string>('All');

  // Publish result form state
  const [formUserId, setFormUserId] = useState<number>(studentChoices[0]?.id ?? 0);
  const [formSemester, setFormSemester] = useState('Semester 5');
  const [formCode, setFormCode] = useState('CS501');
  const [formSubject, setFormSubject] = useState('Distributed Systems & Cloud Computing');
  const [formCredits, setFormCredits] = useState(4);
  const [formInternal, setFormInternal] = useState(34);
  const [formExternal, setFormExternal] = useState(50);
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const studentScopedResults = useMemo(() => {
    if (currentUser.role === 'student') return examResults;
    if (selectedStudentId === 'all') return examResults;
    return examResults.filter((r) => r.user_id === selectedStudentId);
  }, [examResults, currentUser.role, selectedStudentId]);

  const semesters = useMemo(() => {
    const parseSemNo = (s: string) => {
      const m = s.match(/\d+/);
      return m ? Number(m[0]) : 999;
    };
    const set = Array.from(new Set(studentScopedResults.map((r) => r.semester))).sort(
      (a, b) => parseSemNo(a) - parseSemNo(b) || a.localeCompare(b)
    );
    return ['All', ...set];
  }, [studentScopedResults]);

  const semesterSummaries = useMemo(() => {
    const parseSemNo = (s: string) => {
      const m = s.match(/\d+/);
      return m ? Number(m[0]) : 999;
    };
    const map = new Map<
      string,
      { semester: string; subjects: number; credits: number; points: number; pass: number; backlog: number }
    >();
    for (const r of studentScopedResults) {
      const entry = map.get(r.semester) || {
        semester: r.semester,
        subjects: 0,
        credits: 0,
        points: 0,
        pass: 0,
        backlog: 0,
      };
      entry.subjects += 1;
      if (r.marks_stage !== 'internal_only') {
        entry.credits += r.credits;
        entry.points += r.credits * r.grade_points;
        if (r.status === 'Pass') entry.pass += 1;
        else if (r.status === 'Backlog') entry.backlog += 1;
      }
      map.set(r.semester, entry);
    }
    return Array.from(map.values())
      .sort((a, b) => parseSemNo(a.semester) - parseSemNo(b.semester) || a.semester.localeCompare(b.semester))
      .map((s) => ({
        ...s,
        sgpa: s.credits > 0 ? (s.points / s.credits).toFixed(2) : '—',
      }));
  }, [studentScopedResults]);

  const visibleResults = useMemo(() => {
    const parseSemNo = (s: string) => {
      const m = s.match(/\d+/);
      return m ? Number(m[0]) : 999;
    };
    const list =
      selectedSemester === 'All'
        ? [...studentScopedResults]
        : studentScopedResults.filter((r) => r.semester === selectedSemester);
    return list.sort(
      (a, b) =>
        parseSemNo(a.semester) - parseSemNo(b.semester) ||
        a.subject_code.localeCompare(b.subject_code)
    );
  }, [studentScopedResults, selectedSemester]);

  const finalizedScopedResults = useMemo(
    () => studentScopedResults.filter((r) => r.marks_stage !== 'internal_only'),
    [studentScopedResults]
  );

  const finalizedVisibleResults = useMemo(
    () => visibleResults.filter((r) => r.marks_stage !== 'internal_only'),
    [visibleResults]
  );

  const cgpa = useMemo(() => {
    const creds = finalizedScopedResults.reduce((s, r) => s + r.credits, 0);
    const pts = finalizedScopedResults.reduce((s, r) => s + r.credits * r.grade_points, 0);
    return creds > 0 ? (pts / creds).toFixed(2) : '0.00';
  }, [finalizedScopedResults]);

  const sgpa = useMemo(() => {
    const creds = finalizedVisibleResults.reduce((s, r) => s + r.credits, 0);
    const pts = finalizedVisibleResults.reduce((s, r) => s + r.credits * r.grade_points, 0);
    return creds > 0 ? (pts / creds).toFixed(2) : '0.00';
  }, [finalizedVisibleResults]);

  const totalCredits = finalizedVisibleResults.reduce((s, r) => s + r.credits, 0);
  const passCount = finalizedVisibleResults.filter((r) => r.status === 'Pass').length;
  const backlogCount = finalizedVisibleResults.filter((r) => r.status === 'Backlog').length;
  const activeStudentMeta =
    currentUser.role === 'student'
      ? { name: currentUser.name, roll: currentUser.roll_or_emp_id, dept: currentUser.department }
      : selectedStudentId === 'all'
      ? null
      : studentChoices.find((s) => s.id === selectedStudentId) || null;

  const livePreview = previewGrade(formInternal, formExternal);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = formUserId || studentChoices[0]?.id;
    if (!targetId) return;
    setSubmitting(true);
    setMsg(null);
    setErrMsg(null);
    try {
      const payload = isInternalOnlyRole
        ? {
            user_id: targetId,
            semester: formSemester,
            subject_code: formCode,
            subject_name: formSubject,
            credits: formCredits,
            internal_marks: formInternal,
          }
        : {
            user_id: targetId,
            semester: formSemester,
            subject_code: formCode,
            subject_name: formSubject,
            credits: formCredits,
            internal_marks: formInternal,
            external_marks: formExternal,
          };
      const res = await apiFetch<{ total_marks: number; grade: string; status: string; marks_stage?: string }>('/api/exam-results', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setSelectedStudentId(targetId);
      setMsg(
        res.marks_stage === 'internal_only'
          ? `Published Internal Marks for ${formCode.toUpperCase()} (${formInternal}/40 · Internal Only).`
          : `Published ${formCode.toUpperCase()} (${res.total_marks}/100 · Grade ${res.grade} · ${res.status}).`
      );
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to publish exam result');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: number) => {
    setMsg(null);
    setErrMsg(null);
    try {
      await apiFetch(`/api/exam-results/${id}`, { method: 'DELETE' });
      setMsg('Result entry removed.');
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to delete entry');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Examination Results &amp; Grade Transcript
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Semester-wise internal and external marks, credit-weighted SGPA/CGPA computation, and printable grade sheet
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="px-4 py-2.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Printer className="w-4 h-4" />
          <span>Print Marksheet</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-blue-200">
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Cumulative CGPA</div>
          <div className="font-display text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">{cgpa}</div>
          <div className="text-xs text-slate-600 mt-0.5">Out of 10.00 grade scale</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">
            {selectedSemester === 'All' ? 'Overall SGPA' : `${selectedSemester} SGPA`}
          </div>
          <div className="font-display text-2xl font-bold text-[#1E3A8A] mt-1.5 tabular-nums">{sgpa}</div>
          <div className="text-xs text-slate-600 mt-0.5">Weighted by subject credits</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Evaluated Credits</div>
          <div className="font-display text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">{totalCredits}</div>
          <div className="text-xs text-slate-600 mt-0.5">{visibleResults.length} subject entries</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Pass / Backlog</div>
          <div className="font-display text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            <span className="text-emerald-700">{passCount}</span>
            <span className="text-slate-400 mx-1">/</span>
            <span className={backlogCount > 0 ? 'text-red-700' : 'text-slate-700'}>{backlogCount}</span>
          </div>
          <div className="text-xs text-slate-600 mt-0.5">
            {backlogCount === 0 ? 'All clear standing' : 'Supplementary exam required'}
          </div>
        </div>
      </div>

      {msg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium rounded-lg no-print">
          {msg}
        </div>
      )}
      {errMsg && (
        <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-lg no-print">
          {errMsg}
        </div>
      )}

      {/* Semester-Wise Previous Results Strip */}
      {semesterSummaries.length > 0 && (
        <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="font-display text-xs font-semibold uppercase tracking-wider text-[#1E3A8A]">
              Semester-Wise Academic Performance ({semesterSummaries.length} Semesters)
            </h2>
            {selectedSemester !== 'All' && (
              <button
                type="button"
                onClick={() => setSelectedSemester('All')}
                className="text-[11px] font-semibold text-[#1E3A8A] hover:underline cursor-pointer no-print"
              >
                Show All Semesters
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {semesterSummaries.map((sem) => {
              const active = selectedSemester === sem.semester;
              return (
                <button
                  key={sem.semester}
                  type="button"
                  onClick={() => setSelectedSemester(active ? 'All' : sem.semester)}
                  className={`text-left p-3.5 rounded-lg border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1E3A8A] border-[#1E3A8A] text-white'
                      : 'bg-white border-blue-200 hover:border-[#1E3A8A] text-slate-900'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold">{sem.semester}</span>
                    <span
                      className={`font-mono text-xs font-bold px-2 py-0.5 rounded ${
                        active ? 'bg-white/15 text-white' : 'bg-blue-50 text-[#1E3A8A]'
                      }`}
                    >
                      SGPA {sem.sgpa}
                    </span>
                  </div>
                  <div className={`text-[11px] mt-1.5 ${active ? 'text-blue-100' : 'text-slate-600'}`}>
                    {sem.subjects} Subjects · {sem.credits} Credits ·{' '}
                    <span className={active ? 'text-emerald-200 font-semibold' : 'text-emerald-700 font-semibold'}>
                      {sem.pass} Pass
                    </span>
                    {sem.backlog > 0 && (
                      <span className={active ? 'text-rose-200 font-semibold' : 'text-red-700 font-semibold'}>
                        {' '}
                        · {sem.backlog} Backlog
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className={`grid grid-cols-1 ${canManage ? 'lg:grid-cols-12' : ''} gap-6 items-start`}>
        {/* Marksheet Table */}
        <div className={`${canManage ? 'lg:col-span-8' : ''} bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5`}>
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pb-4 mb-4 border-b border-blue-200">
            <div className="flex items-center gap-2.5">
              <GraduationCap className="w-5 h-5 text-[#1E3A8A]" />
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  {activeStudentMeta ? `${activeStudentMeta.name} (${activeStudentMeta.roll})` : 'All Students Grade Ledger'}
                </h2>
                <div className="text-[11px] text-slate-600">
                  {activeStudentMeta ? `${activeStudentMeta.dept} · Official Marksheet` : 'Department Examination Ledger'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 no-print">
              {canManage && (
                <select
                  value={selectedStudentId}
                  onChange={(e) => {
                    const v = e.target.value;
                    setSelectedStudentId(v === 'all' ? 'all' : Number(v));
                    setSelectedSemester('All');
                  }}
                  className="px-3 py-1.5 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                >
                  <option value="all">All Students</option>
                  {studentChoices.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.name} ({st.roll})
                    </option>
                  ))}
                </select>
              )}

              <div className="flex flex-wrap items-center gap-1">
                {semesters.map((sem) => (
                  <button
                    key={sem}
                    type="button"
                    onClick={() => setSelectedSemester(sem)}
                    className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                      selectedSemester === sem
                        ? 'bg-[#1E3A8A] text-white'
                        : 'bg-white border border-blue-200 text-slate-700 hover:border-[#1E3A8A]'
                    }`}
                  >
                    {sem}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                  {selectedStudentId === 'all' && <th className="py-2.5 px-3 font-semibold">Student</th>}
                  <th className="py-2.5 px-3 font-semibold">Sem</th>
                  <th className="py-2.5 px-3 font-semibold">Code</th>
                  <th className="py-2.5 px-3 font-semibold">Subject</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Cr</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Int (40)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Ext (60)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Total</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Grade</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Status</th>
                  {canDelete && <th className="py-2.5 px-3 font-semibold text-right no-print">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-blue-100">
                {visibleResults.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-8 px-4 text-center text-slate-500">
                      No examination results published for the selected filter yet.
                    </td>
                  </tr>
                ) : (
                  visibleResults.map((r) => (
                    <tr key={r.id} className="hover:bg-blue-50/40">
                      {selectedStudentId === 'all' && (
                        <td className="py-2.5 px-3 font-medium text-slate-900">
                          {r.student_name}
                          <div className="font-mono text-[10px] text-slate-500">{r.roll_or_emp_id}</div>
                        </td>
                      )}
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">{r.semester}</td>
                      <td className="py-2.5 px-3 font-mono font-semibold text-[#1E3A8A]">{r.subject_code}</td>
                      <td className="py-2.5 px-3 font-medium text-slate-900">{r.subject_name}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">{r.credits}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">{r.internal_marks}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {r.marks_stage === 'internal_only' ? <span className="text-slate-400">Pending</span> : r.external_marks}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                        {r.marks_stage === 'internal_only' ? `${r.internal_marks}/40` : r.total_marks}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-[#1E3A8A]">
                        {r.marks_stage === 'internal_only' ? <span className="text-slate-400">—</span> : r.grade}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-semibold ${
                          r.marks_stage === 'internal_only'
                            ? 'text-amber-700'
                            : r.status === 'Pass'
                            ? 'text-emerald-700'
                            : 'text-red-700'
                        }`}
                      >
                        {r.status}
                      </td>
                      {canDelete && (
                        <td className="py-2.5 px-3 text-right no-print">
                          <button
                            type="button"
                            onClick={() => void handleDelete(r.id)}
                            className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                            title="Delete mark entry"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <div className="flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5 text-[#1E3A8A]" />
              <span>Grading Scale: O (90–100) · A+ (80–89) · A (70–79) · B+ (60–69) · B (50–59) · C (40–49)</span>
            </div>
            <span className="font-mono">Controller of Examinations</span>
          </div>
        </div>

        {/* Staff Result Publishing Form */}
        {canManage && studentChoices.length > 0 && (
          <div className="lg:col-span-4 bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 no-print">
            <div className="flex items-center gap-2 pb-3 mb-4 border-b border-blue-200">
              <PlusCircle className="w-4 h-4 text-[#1E3A8A]" />
              <h2 className="font-display text-sm font-semibold text-slate-900">
                {isInternalOnlyRole ? 'Publish Internal Marks' : 'Publish Subject Marks'}
              </h2>
            </div>
            <form onSubmit={handlePublish} className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Student</label>
                <select
                  value={formUserId || studentChoices[0]?.id}
                  onChange={(e) => setFormUserId(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                >
                  {studentChoices.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.name} ({st.roll})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Semester</label>
                  <input
                    type="text"
                    value={formSemester}
                    onChange={(e) => setFormSemester(e.target.value)}
                    required
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Subject Code</label>
                  <input
                    type="text"
                    value={formCode}
                    onChange={(e) => setFormCode(e.target.value)}
                    required
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Subject Name</label>
                <input
                  type="text"
                  value={formSubject}
                  onChange={(e) => setFormSubject(e.target.value)}
                  required
                  className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                />
              </div>
              <div className={`grid ${isInternalOnlyRole ? 'grid-cols-2' : 'grid-cols-3'} gap-2.5`}>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Credits</label>
                  <input
                    type="number"
                    min={1}
                    max={6}
                    value={formCredits}
                    onChange={(e) => setFormCredits(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Internal /40</label>
                  <input
                    type="number"
                    min={0}
                    max={40}
                    value={formInternal}
                    onChange={(e) => setFormInternal(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                  />
                </div>
                {!isInternalOnlyRole && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">External /60</label>
                    <input
                      type="number"
                      min={0}
                      max={60}
                      value={formExternal}
                      onChange={(e) => setFormExternal(Number(e.target.value))}
                      className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                    />
                  </div>
                )}
              </div>

              <div className="p-3 bg-white border border-blue-200 rounded-lg flex items-center justify-between text-xs">
                <span className="text-slate-600">
                  {isInternalOnlyRole ? 'Internal Marks Only:' : 'Computed Score:'}
                </span>
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {isInternalOnlyRole
                    ? `${formInternal}/40 (External by HOD/Admin)`
                    : `${livePreview.total}/100 · Grade ${livePreview.grade} (${livePreview.status})`}
                </span>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                {submitting
                  ? 'Publishing...'
                  : isInternalOnlyRole
                  ? 'Publish Internal Marks'
                  : 'Publish Result'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
