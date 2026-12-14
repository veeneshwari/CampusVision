import React, { useMemo, useState } from 'react';
import { BookOpenCheck, Download, Eye, FileText, PlusCircle, Trash2, Upload, X } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type { SyllabusNote, SyllabusUnit, UserProfile } from '../../../types/visioncampus.ts';

interface SyllabusModuleProps {
  currentUser: UserProfile;
  units: SyllabusUnit[];
  notes: SyllabusNote[];
  onRefresh: () => void;
}

type SemesterTermFilter = 'Current' | 'Previous' | 'Upcoming' | 'ALL';

function resolveTerm(u: { semester_term?: string; semester?: string }): 'Previous' | 'Current' | 'Upcoming' {
  if (u.semester_term === 'Previous' || u.semester_term === 'Current' || u.semester_term === 'Upcoming') {
    return u.semester_term;
  }
  const sem = (u.semester || '').toLowerCase();
  if (sem.includes('4') || sem.includes('prev')) return 'Previous';
  if (sem.includes('6') || sem.includes('upcom')) return 'Upcoming';
  return 'Current';
}

export const SyllabusModule: React.FC<SyllabusModuleProps> = ({
  currentUser,
  units,
  notes,
  onRefresh,
}) => {
  const canManage = ['super_admin', 'campus_admin', 'hod'].includes(currentUser.role);
  const canPublishNotes = currentUser.role === 'faculty';
  const isHod = currentUser.role === 'hod';
  const isAdmin = currentUser.role === 'super_admin' || currentUser.role === 'campus_admin';
  const hasSideForm = canManage || canPublishNotes;

  const [termFilter, setTermFilter] = useState<SemesterTermFilter>('Current');
  const [selectedCode, setSelectedCode] = useState<string>('ALL');
  const [activeNoteModal, setActiveNoteModal] = useState<SyllabusNote | null>(null);

  // Add syllabus unit form state (HOD / Admins only)
  const [semesterTerm, setSemesterTerm] = useState<'Previous' | 'Current' | 'Upcoming'>('Current');
  const [semesterName, setSemesterName] = useState('Semester 5');
  const [subjectCode, setSubjectCode] = useState('CS505');
  const [subjectName, setSubjectName] = useState('Cloud Native DevOps');
  const [unitNo, setUnitNo] = useState(1);
  const [unitTitle, setUnitTitle] = useState('');
  const [topics, setTopics] = useState('');
  const [hours, setHours] = useState(8);

  // Publish faculty study notes form state (Faculty only)
  const uniqueSubjectOptions = useMemo(() => {
    const map = new Map<string, { code: string; name: string; semester: string; term: 'Previous' | 'Current' | 'Upcoming' }>();
    for (const u of units) {
      const term = resolveTerm(u);
      const key = `${term}-${u.subject_code}`;
      if (!map.has(key)) {
        map.set(key, { code: u.subject_code, name: u.subject_name, semester: u.semester, term });
      }
    }
    return Array.from(map.values());
  }, [units]);

  const [noteSubjectKey, setNoteSubjectKey] = useState<string>(() => {
    const first = uniqueSubjectOptions[0];
    return first ? `${first.term}-${first.code}` : '';
  });
  const [noteUnitNumber, setNoteUnitNumber] = useState<string>('1');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [noteFileName, setNoteFileName] = useState<string | null>(null);
  const [noteFileDataUrl, setNoteFileDataUrl] = useState<string | null>(null);
  const [publishingNote, setPublishingNote] = useState(false);

  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const selectedNoteSubject = useMemo(() => {
    if (noteSubjectKey) {
      const found = uniqueSubjectOptions.find((s) => `${s.term}-${s.code}` === noteSubjectKey);
      if (found) return found;
    }
    return uniqueSubjectOptions[0] || null;
  }, [noteSubjectKey, uniqueSubjectOptions]);

  const unitsForNoteSubject = useMemo(() => {
    if (!selectedNoteSubject) return [];
    return units.filter(
      (u) => resolveTerm(u) === selectedNoteSubject.term && u.subject_code === selectedNoteSubject.code
    );
  }, [units, selectedNoteSubject]);

  const termCounts = useMemo(() => {
    const countTerm = (term: 'Previous' | 'Current' | 'Upcoming') => {
      const list = units.filter((u) => resolveTerm(u) === term);
      const subj = new Set(list.map((u) => `${u.department}-${u.subject_code}`)).size;
      return { units: list.length, subjects: subj };
    };
    return {
      Current: countTerm('Current'),
      Previous: countTerm('Previous'),
      Upcoming: countTerm('Upcoming'),
    };
  }, [units]);

  const termUnits = useMemo(() => {
    if (termFilter === 'ALL') return units;
    return units.filter((u) => resolveTerm(u) === termFilter);
  }, [units, termFilter]);

  const termNotes = useMemo(() => {
    return notes.filter((n) => {
      if (termFilter !== 'ALL' && resolveTerm(n) !== termFilter) return false;
      if (selectedCode !== 'ALL' && n.subject_code !== selectedCode) return false;
      return true;
    });
  }, [notes, termFilter, selectedCode]);

  const subjects = useMemo(() => {
    const map = new Map<
      string,
      {
        code: string;
        name: string;
        dept: string;
        semester: string;
        term: 'Previous' | 'Current' | 'Upcoming';
        faculty: string;
        units: SyllabusUnit[];
      }
    >();
    for (const u of termUnits) {
      const term = resolveTerm(u);
      const key = `${u.department}-${term}-${u.subject_code}`;
      if (!map.has(key)) {
        map.set(key, {
          code: u.subject_code,
          name: u.subject_name,
          dept: u.department,
          semester: u.semester,
          term,
          faculty: u.faculty_name,
          units: [],
        });
      }
      map.get(key)!.units.push(u);
    }
    return Array.from(map.values());
  }, [termUnits]);

  const visibleSubjects =
    selectedCode === 'ALL' ? subjects : subjects.filter((s) => s.code === selectedCode);

  const handleTermSelect = (next: SemesterTermFilter) => {
    setTermFilter(next);
    setSelectedCode('ALL');
  };

  const handleFormTermChange = (nextTerm: 'Previous' | 'Current' | 'Upcoming') => {
    setSemesterTerm(nextTerm);
    setSemesterName(
      nextTerm === 'Previous' ? 'Semester 4' : nextTerm === 'Upcoming' ? 'Semester 6' : 'Semester 5'
    );
  };

  const handleAddUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErrMsg(null);
    try {
      await apiFetch('/api/syllabus', {
        method: 'POST',
        body: JSON.stringify({
          department: currentUser.department === 'Administration' ? 'CSE' : currentUser.department,
          semester: semesterName,
          semester_term: semesterTerm,
          subject_code: subjectCode,
          subject_name: subjectName,
          unit_number: unitNo,
          unit_title: unitTitle,
          topics,
          lecture_hours: hours,
        }),
      });
      setUnitTitle('');
      setTopics('');
      setTermFilter(semesterTerm);
      setMsg(`Added Unit ${unitNo} to ${subjectCode.toUpperCase()} (${semesterTerm} Semester · ${semesterName}).`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to save syllabus unit');
    }
  };

  const handleNoteFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setNoteFileName(null);
      setNoteFileDataUrl(null);
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setErrMsg('Study notes attachment must be 3 MB or smaller.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setNoteFileName(file.name);
        setNoteFileDataUrl(reader.result);
        setErrMsg(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handlePublishNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedNoteSubject) {
      setErrMsg('No syllabus subject available for your department yet.');
      return;
    }
    setPublishingNote(true);
    setMsg(null);
    setErrMsg(null);
    try {
      await apiFetch('/api/syllabus/notes', {
        method: 'POST',
        body: JSON.stringify({
          semester: selectedNoteSubject.semester,
          semester_term: selectedNoteSubject.term,
          subject_code: selectedNoteSubject.code,
          subject_name: selectedNoteSubject.name,
          unit_number: noteUnitNumber === 'ALL' ? null : Number(noteUnitNumber),
          title: noteTitle,
          content: noteContent,
          file_name: noteFileName,
          file_data_url: noteFileDataUrl,
        }),
      });
      setNoteTitle('');
      setNoteContent('');
      setNoteFileName(null);
      setNoteFileDataUrl(null);
      setTermFilter(selectedNoteSubject.term);
      setMsg(`Study notes published for ${selectedNoteSubject.code} — visible to Students and HOD.`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to publish study notes');
    } finally {
      setPublishingNote(false);
    }
  };

  const handleDeleteNote = async (note: SyllabusNote) => {
    setMsg(null);
    setErrMsg(null);
    try {
      await apiFetch(`/api/syllabus/notes/${note.id}`, { method: 'DELETE' });
      if (activeNoteModal?.id === note.id) setActiveNoteModal(null);
      setMsg(`Removed study note "${note.title}".`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to delete study note');
    }
  };

  const buildTextDownloadHref = (note: SyllabusNote) => {
    const body = [
      `${note.subject_code} - ${note.subject_name}`,
      `${note.semester} (${note.semester_term} Semester)${note.unit_number ? ` · Unit ${note.unit_number}` : ''}`,
      `Uploaded by: ${note.faculty_name} (${note.department})`,
      `Title: ${note.title}`,
      '----------------------------------------',
      note.content,
    ].join('\n');
    return `data:text/plain;charset=utf-8,${encodeURIComponent(body)}`;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Semester Syllabus &amp; Study Notes
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Browse curriculum units, module topics, and Faculty-shared study notes for Current, Previous, and Upcoming semesters
          </p>
        </div>

        {/* Semester Term Tabs */}
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#EFF6FF] border border-blue-200 rounded-lg shrink-0">
          {(
            [
              { id: 'Current', label: `Current Semester (${termCounts.Current.subjects})` },
              { id: 'Previous', label: `Previous Semester (${termCounts.Previous.subjects})` },
              { id: 'Upcoming', label: `Upcoming Semester (${termCounts.Upcoming.subjects})` },
              { id: 'ALL', label: 'All Semesters' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleTermSelect(tab.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                termFilter === tab.id
                  ? 'bg-[#1E3A8A] text-white shadow-sm'
                  : 'text-slate-700 hover:text-[#1E3A8A]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-blue-200">
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Current Semester</div>
          <div className="font-display text-2xl font-bold text-[#1E3A8A] mt-1.5 tabular-nums">
            {termCounts.Current.subjects} Subjects
          </div>
          <div className="text-xs text-slate-600 mt-0.5">{termCounts.Current.units} syllabus units</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Previous Semester</div>
          <div className="font-display text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {termCounts.Previous.subjects} Subjects
          </div>
          <div className="text-xs text-slate-600 mt-0.5">{termCounts.Previous.units} syllabus units</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Upcoming Semester</div>
          <div className="font-display text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {termCounts.Upcoming.subjects} Subjects
          </div>
          <div className="text-xs text-slate-600 mt-0.5">{termCounts.Upcoming.units} syllabus units</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Faculty Study Notes</div>
          <div className="font-mono text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums">
            {termNotes.length} Notes
          </div>
          <div className="text-xs text-slate-600 mt-0.5">
            {notes.length} total · Student &amp; HOD View
          </div>
        </div>
      </div>

      {isHod && (
        <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-[#1E3A8A] font-medium">
            <Eye className="w-4 h-4 shrink-0" />
            <span>
              <strong>HOD Review Access:</strong> Viewing all Faculty-uploaded study notes for{' '}
              <strong>{currentUser.department}</strong> students alongside syllabus units.
            </span>
          </div>
          <span className="font-mono text-[11px] font-semibold text-[#1E3A8A] shrink-0">
            {notes.length} Department Note(s)
          </span>
        </div>
      )}

      {/* Subject Code Filter Strip */}
      <div className="flex flex-wrap gap-1.5">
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
            key={`${sub.term}-${sub.code}`}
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

      {msg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium rounded-lg">
          {msg}
        </div>
      )}
      {errMsg && (
        <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-lg">
          {errMsg}
        </div>
      )}

      <div className={`grid grid-cols-1 ${hasSideForm ? 'lg:grid-cols-12' : ''} gap-6 items-start`}>
        <div className={`${hasSideForm ? 'lg:col-span-8' : ''} space-y-5`}>
          {visibleSubjects.length === 0 ? (
            <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl p-8 text-center text-xs text-slate-600">
              No syllabus units recorded for this semester selection yet.
            </div>
          ) : (
            visibleSubjects.map((sub) => {
              const subjectHours = sub.units.reduce((sum, u) => sum + u.lecture_hours, 0);
              const subjectNotes = notes.filter(
                (n) =>
                  n.subject_code === sub.code &&
                  n.department === sub.dept &&
                  resolveTerm(n) === sub.term
              );

              return (
                <div
                  key={`${sub.dept}-${sub.term}-${sub.code}`}
                  className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-blue-200">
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
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded border ${
                          sub.term === 'Current'
                            ? 'bg-blue-50 border-blue-200 text-[#1E3A8A]'
                            : sub.term === 'Previous'
                            ? 'bg-slate-100 border-slate-200 text-slate-700'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        }`}
                      >
                        {sub.term} Semester
                      </span>
                      <span className="px-2.5 py-1 text-[11px] font-semibold rounded border bg-white border-blue-200 text-emerald-700 font-mono">
                        {subjectNotes.length} Note{subjectNotes.length === 1 ? '' : 's'}
                      </span>
                      <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums">
                        {sub.units.length} Units · {subjectHours} hrs
                      </span>
                    </div>
                  </div>

                  <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                          <th className="py-2 px-3 font-semibold">Unit</th>
                          <th className="py-2 px-3 font-semibold">Module &amp; Topics</th>
                          <th className="py-2 px-3 font-semibold text-right">Lecture Hours</th>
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
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {u.lecture_hours} hrs
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Faculty Study Notes for this Subject */}
                  <div className="pt-1">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E3A8A]">
                        <FileText className="w-3.5 h-3.5" />
                        <span>Faculty Study Notes ({subjectNotes.length})</span>
                      </div>
                      <span className="text-[11px] text-slate-500">
                        Shared by Faculty · Accessible to Students &amp; HOD
                      </span>
                    </div>

                    {subjectNotes.length === 0 ? (
                      <div className="p-3 bg-white border border-dashed border-blue-200 rounded-lg text-[11px] text-slate-500">
                        No Faculty study notes uploaded for {sub.code} yet.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {subjectNotes.map((note) => {
                          const canDelete =
                            isAdmin || (canPublishNotes && note.faculty_id === currentUser.id);
                          return (
                            <div
                              key={note.id}
                              className="p-3 bg-white border border-blue-200 rounded-lg flex flex-col justify-between gap-2.5"
                            >
                              <div>
                                <div className="flex items-start justify-between gap-2">
                                  <h3 className="text-xs font-semibold text-slate-900 leading-snug">
                                    {note.title}
                                  </h3>
                                  <span className="px-2 py-0.5 text-[10px] font-mono font-semibold bg-blue-50 border border-blue-200 text-[#1E3A8A] rounded shrink-0">
                                    {note.unit_number ? `Unit ${note.unit_number}` : 'All Units'}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 mt-1">
                                  By <span className="font-medium text-slate-700">{note.faculty_name}</span> ·{' '}
                                  {new Date(note.created_at).toLocaleDateString()}
                                </div>
                                <p className="text-[11px] text-slate-600 mt-1.5 line-clamp-2 whitespace-pre-line">
                                  {note.content}
                                </p>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-blue-100">
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setActiveNoteModal(note)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#1E3A8A] hover:bg-[#172554] text-white text-[11px] font-semibold rounded cursor-pointer"
                                  >
                                    <Eye className="w-3 h-3" />
                                    <span>View Note</span>
                                  </button>
                                  <a
                                    href={note.file_data_url || buildTextDownloadHref(note)}
                                    download={
                                      note.file_data_url
                                        ? note.file_name || `${note.subject_code}-notes`
                                        : `${note.subject_code}-${note.unit_number ? `unit-${note.unit_number}` : 'notes'}.txt`
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-blue-200 hover:border-[#1E3A8A] text-[#1E3A8A] text-[11px] font-semibold rounded"
                                  >
                                    <Download className="w-3 h-3" />
                                    <span>{note.file_name ? 'File' : 'Download'}</span>
                                  </a>
                                </div>
                                {canDelete && (
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteNote(note)}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-red-700 hover:bg-red-50 rounded text-[11px] font-semibold cursor-pointer"
                                    title="Delete note"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Right Side Panel: Faculty publishes Study Notes; HOD / Admin manages Syllabus Units */}
        {canPublishNotes && (
          <div className="lg:col-span-4 bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
            <div className="flex items-center gap-2 pb-3 mb-4 border-b border-blue-200">
              <Upload className="w-4 h-4 text-[#1E3A8A]" />
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Publish Study Notes
                </h2>
                <p className="text-[11px] text-slate-600">
                  Share lecture notes with {currentUser.department} students &amp; HOD
                </p>
              </div>
            </div>

            <form onSubmit={handlePublishNote} className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Syllabus Subject
                </label>
                <select
                  value={selectedNoteSubject ? `${selectedNoteSubject.term}-${selectedNoteSubject.code}` : ''}
                  onChange={(e) => {
                    setNoteSubjectKey(e.target.value);
                    setNoteUnitNumber('1');
                  }}
                  required
                  className="w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900 font-medium"
                >
                  {uniqueSubjectOptions.map((sub) => (
                    <option key={`${sub.term}-${sub.code}`} value={`${sub.term}-${sub.code}`}>
                      {sub.code} — {sub.name} ({sub.term})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Target Unit
                </label>
                <select
                  value={noteUnitNumber}
                  onChange={(e) => setNoteUnitNumber(e.target.value)}
                  className="w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                >
                  {unitsForNoteSubject.map((u) => (
                    <option key={u.id} value={String(u.unit_number)}>
                      Unit {u.unit_number} — {u.unit_title}
                    </option>
                  ))}
                  <option value="ALL">All Units / Full Subject Notes</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Notes Title
                </label>
                <input
                  type="text"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  required
                  placeholder="e.g., Unit 1 Complete Lecture Notes & Examples"
                  className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Study Notes Content
                </label>
                <textarea
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  required
                  rows={5}
                  placeholder="Key concepts, formulas, definitions, and exam preparation notes for students..."
                  className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Attach Notes File (Optional · PDF / TXT / DOC / Image, max 3 MB)
                </label>
                <input
                  type="file"
                  accept=".pdf,.txt,.md,.doc,.docx,image/png,image/jpeg,image/webp"
                  onChange={handleNoteFileChange}
                  className="w-full text-[11px] text-slate-700 file:mr-2 file:py-1.5 file:px-3 file:rounded-md file:border file:border-blue-200 file:text-[11px] file:font-semibold file:bg-white file:text-[#1E3A8A] hover:file:bg-blue-50"
                />
                {noteFileName && (
                  <div className="mt-1 text-[11px] text-emerald-700 font-medium truncate">
                    Attached: {noteFileName}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={publishingNote}
                className="w-full py-2.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                {publishingNote ? 'Publishing Notes...' : 'Publish Study Notes'}
              </button>
            </form>
          </div>
        )}

        {canManage && (
          <div className="lg:col-span-4 bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
            <div className="flex items-center gap-2 pb-3 mb-4 border-b border-blue-200">
              <PlusCircle className="w-4 h-4 text-[#1E3A8A]" />
              <h2 className="font-display text-sm font-semibold text-slate-900">Add Syllabus Unit</h2>
            </div>
            <form onSubmit={handleAddUnit} className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Semester Period</label>
                  <select
                    value={semesterTerm}
                    onChange={(e) =>
                      handleFormTermChange(e.target.value as 'Previous' | 'Current' | 'Upcoming')
                    }
                    className="w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900 font-medium"
                  >
                    <option value="Current">Current Semester</option>
                    <option value="Previous">Previous Semester</option>
                    <option value="Upcoming">Upcoming Semester</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Semester Label</label>
                  <input
                    type="text"
                    value={semesterName}
                    onChange={(e) => setSemesterName(e.target.value)}
                    required
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  />
                </div>
              </div>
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
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Topics</label>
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

      {/* Full Study Note Viewer Modal (Students, Faculty, HOD, Admins) */}
      {activeNoteModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-blue-200 rounded-xl max-w-2xl w-full max-h-[85vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-5 py-4 bg-[#EFF6FF] border-b border-blue-200 flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#1E3A8A] font-semibold">
                  <span>{activeNoteModal.subject_code}</span>
                  <span>·</span>
                  <span>{activeNoteModal.semester}</span>
                  <span>·</span>
                  <span>{activeNoteModal.unit_number ? `Unit ${activeNoteModal.unit_number}` : 'All Units'}</span>
                </div>
                <h3 className="font-display text-base font-bold text-slate-900 mt-1">
                  {activeNoteModal.title}
                </h3>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  {activeNoteModal.subject_name} · Uploaded by <strong>{activeNoteModal.faculty_name}</strong> ({activeNoteModal.department})
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveNoteModal(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-blue-100 cursor-pointer"
                aria-label="Close note"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">
                {activeNoteModal.content}
              </div>

              {activeNoteModal.file_data_url && (
                <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-800">
                    <span className="font-semibold">Attached File:</span>{' '}
                    <span className="font-mono text-[#1E3A8A]">{activeNoteModal.file_name || 'study-notes'}</span>
                  </div>
                  <a
                    href={activeNoteModal.file_data_url}
                    download={activeNoteModal.file_name || `${activeNoteModal.subject_code}-notes`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Attachment</span>
                  </a>
                </div>
              )}

              {activeNoteModal.file_data_url?.startsWith('data:image/') && (
                <img
                  src={activeNoteModal.file_data_url}
                  alt={activeNoteModal.file_name || activeNoteModal.title}
                  className="max-h-72 rounded-lg border border-blue-200 object-contain mx-auto"
                />
              )}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              <a
                href={activeNoteModal.file_data_url || buildTextDownloadHref(activeNoteModal)}
                download={
                  activeNoteModal.file_data_url
                    ? activeNoteModal.file_name || `${activeNoteModal.subject_code}-notes`
                    : `${activeNoteModal.subject_code}-notes.txt`
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-blue-200 hover:border-[#1E3A8A] text-[#1E3A8A] text-xs font-semibold rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{activeNoteModal.file_data_url ? 'Download Attached File' : 'Download Notes (.txt)'}</span>
              </a>
              <button
                type="button"
                onClick={() => setActiveNoteModal(null)}
                className="px-4 py-1.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg cursor-pointer"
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
