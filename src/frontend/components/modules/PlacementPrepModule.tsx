import React, { useEffect, useMemo, useState } from 'react';
import { Briefcase, CheckCircle2, ClipboardCheck, Clock, Play, PlusCircle, Trophy } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type {
  AptitudeQuestion,
  MockTestAttempt,
  PlacementApplication,
  PlacementDrive,
  TrainingSubmission,
  TrainingTask,
  UserProfile,
} from '../../../types/visioncampus.ts';

interface PlacementPrepModuleProps {
  currentUser: UserProfile;
  drives: PlacementDrive[];
  applications: PlacementApplication[];
  tasks: TrainingTask[];
  submissions: TrainingSubmission[];
  questions: AptitudeQuestion[];
  attempts: MockTestAttempt[];
  onRefresh: () => void;
}

interface ReviewItem {
  id: number;
  selected_index: number;
  correct_index: number;
  is_correct: boolean;
  explanation: string;
}

const TOPICS = ['All Topics', 'Quantitative', 'Logical Reasoning', 'Technical & CS', 'Verbal'] as const;

export const PlacementPrepModule: React.FC<PlacementPrepModuleProps> = ({
  currentUser,
  drives,
  applications,
  tasks,
  submissions,
  questions,
  attempts,
  onRefresh,
}) => {
  const canManage = ['super_admin', 'campus_admin', 'hod', 'faculty'].includes(currentUser.role);
  const isStudent = currentUser.role === 'student';

  const [activeTab, setActiveTab] = useState<'aptitude' | 'tasks' | 'drives'>('aptitude');
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Mock Test Runner state
  const [topicFilter, setTopicFilter] = useState<(typeof TOPICS)[number]>('All Topics');
  const [testRunning, setTestRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [submittingTest, setSubmittingTest] = useState(false);
  const [testResult, setTestResult] = useState<{
    score_pct: number;
    correct_answers: number;
    total_questions: number;
    review: ReviewItem[];
  } | null>(null);

  // Add Aptitude Question state (Staff/Admin)
  const [qTopic, setQTopic] = useState<AptitudeQuestion['topic']>('Quantitative');
  const [qDiff, setQDiff] = useState<AptitudeQuestion['difficulty']>('Medium');
  const [qText, setQText] = useState('');
  const [qOpts, setQOpts] = useState(['', '', '', '']);
  const [qCorrect, setQCorrect] = useState(0);
  const [qExp, setQExp] = useState('');

  // Task submission state
  const [taskNotes, setTaskNotes] = useState<Record<number, string>>({});
  // Add Task state (Staff/Admin)
  const [tTitle, setTTitle] = useState('');
  const [tTrack, setTTrack] = useState<TrainingTask['track']>('Homework');
  const [tDesc, setTDesc] = useState('');
  const [tDue, setTDue] = useState(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
  const [tPoints, setTPoints] = useState(20);

  // Add Drive state (Staff/Admin)
  const [dCompany, setDCompany] = useState('');
  const [dRole, setDRole] = useState('');
  const [dCtc, setDCtc] = useState('8.5 LPA');
  const [dMinCgpa, setDMinCgpa] = useState(7.5);
  const [dDate, setDDate] = useState(new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10));
  const [dMode, setDMode] = useState<PlacementDrive['location_mode']>('On-Campus');
  const [dDepts, setDDepts] = useState('CSE, ECE');

  const testQuestions = useMemo(() => {
    const list = topicFilter === 'All Topics' ? questions : questions.filter((q) => q.topic === topicFilter);
    return list.slice(0, 8);
  }, [questions, topicFilter]);

  useEffect(() => {
    if (!testRunning) return;
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [testRunning]);

  const completedTasksCount = isStudent
    ? submissions.length
    : new Set(submissions.map((s) => s.task_id)).size;

  const avgMockScore = attempts.length
    ? (attempts.reduce((s, a) => s + a.score_pct, 0) / attempts.length).toFixed(1)
    : '0.0';

  const startMockTest = () => {
    setAnswers({});
    setTestResult(null);
    setElapsedSec(0);
    setTestRunning(true);
    setMsg(null);
    setErrMsg(null);
  };

  const handleSubmitMockTest = async () => {
    if (Object.keys(answers).length === 0) {
      setErrMsg('Please answer at least one question before submitting.');
      return;
    }
    setSubmittingTest(true);
    setErrMsg(null);
    try {
      const res = await apiFetch<{
        score_pct: number;
        correct_answers: number;
        total_questions: number;
        review: ReviewItem[];
      }>('/api/placement/mock-tests/submit', {
        method: 'POST',
        body: JSON.stringify({
          answers,
          topic_filter: topicFilter,
          time_taken_sec: Math.max(5, elapsedSec),
        }),
      });
      setTestRunning(false);
      setTestResult(res);
      setMsg(`Mock test scored: ${res.correct_answers}/${res.total_questions} (${res.score_pct}%).`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to submit mock test');
    } finally {
      setSubmittingTest(false);
    }
  };

  const handleAddQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErrMsg(null);
    try {
      await apiFetch('/api/placement/questions', {
        method: 'POST',
        body: JSON.stringify({
          topic: qTopic,
          difficulty: qDiff,
          question_text: qText,
          options: qOpts,
          correct_index: qCorrect,
          explanation: qExp,
        }),
      });
      setQText('');
      setQOpts(['', '', '', '']);
      setQExp('');
      setMsg('New aptitude question added to test bank.');
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Could not add question');
    }
  };

  const handleSubmitTask = async (task: TrainingTask) => {
    setMsg(null);
    setErrMsg(null);
    try {
      await apiFetch(`/api/placement/tasks/${task.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ submission_note: taskNotes[task.id] || `Completed ${task.title}` }),
      });
      setMsg(`Submitted "${task.title}" (+${task.points} pts).`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to submit task');
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErrMsg(null);
    try {
      await apiFetch('/api/placement/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: tTitle,
          track: tTrack,
          description: tDesc,
          due_date: tDue,
          points: tPoints,
          target_department: 'All',
        }),
      });
      setTTitle('');
      setTDesc('');
      setMsg('New training/homework task assigned.');
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to create task');
    }
  };

  const handleApplyDrive = async (drive: PlacementDrive) => {
    setMsg(null);
    setErrMsg(null);
    try {
      await apiFetch(`/api/placement/drives/${drive.id}/apply`, { method: 'POST' });
      setMsg(`Applied to ${drive.company_name} (${drive.role_title}).`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to apply');
    }
  };

  const handleCreateDrive = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErrMsg(null);
    try {
      await apiFetch('/api/placement/drives', {
        method: 'POST',
        body: JSON.stringify({
          company_name: dCompany,
          role_title: dRole,
          ctc_lpa: dCtc,
          min_cgpa: dMinCgpa,
          max_backlogs: 0,
          drive_date: dDate,
          location_mode: dMode,
          eligible_depts: dDepts,
        }),
      });
      setDCompany('');
      setDRole('');
      setMsg(`Published placement drive for ${dCompany}.`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to create placement drive');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Placement Cell, Training Tasks &amp; Aptitude Mock Tests
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Practice timed aptitude and technical mock tests, complete placement homework tasks, and apply to campus drives
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 shrink-0">
          {[
            { id: 'aptitude' as const, label: 'Aptitude & Mock Tests' },
            { id: 'tasks' as const, label: 'Training & Homework Tasks' },
            { id: 'drives' as const, label: 'Placement Drives' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer transition-colors ${
                activeTab === tab.id
                  ? 'bg-[#1E3A8A] text-white'
                  : 'bg-[#EFF6FF] border border-blue-200 text-slate-700 hover:border-[#1E3A8A]'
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
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Mock Test Average</div>
          <div className="font-mono text-2xl font-bold text-[#1E3A8A] mt-1.5 tabular-nums">{avgMockScore}%</div>
          <div className="text-xs text-slate-600 mt-0.5">{attempts.length} recorded attempt(s)</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Training &amp; HW Tasks</div>
          <div className="font-display text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {completedTasksCount} / {tasks.length}
          </div>
          <div className="text-xs text-slate-600 mt-0.5">Assignments completed</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Open Campus Drives</div>
          <div className="font-display text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums">
            {drives.filter((d) => d.status === 'Open').length}
          </div>
          <div className="text-xs text-slate-600 mt-0.5">{applications.length} application(s) logged</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Question Bank</div>
          <div className="font-display text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">{questions.length}</div>
          <div className="text-xs text-slate-600 mt-0.5">Quant, Logical, Verbal &amp; CS</div>
        </div>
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

      {/* TAB 1: APTITUDE & MOCK TESTS */}
      {activeTab === 'aptitude' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 mb-4 border-b border-blue-200">
              <div className="flex items-center gap-2">
                <Trophy className="w-4 h-4 text-[#1E3A8A]" />
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Interactive Aptitude &amp; Technical Mock Test
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={topicFilter}
                  disabled={testRunning}
                  onChange={(e) => setTopicFilter(e.target.value as (typeof TOPICS)[number])}
                  className="px-3 py-1.5 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                >
                  {TOPICS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                {!testRunning ? (
                  <button
                    type="button"
                    onClick={startMockTest}
                    className="px-3.5 py-1.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{testResult ? 'Retake Mock Test' : 'Start Timed Mock Test'}</span>
                  </button>
                ) : (
                  <div className="px-3 py-1.5 bg-white border border-[#1E3A8A] rounded-lg font-mono text-xs font-bold text-[#1E3A8A] flex items-center gap-1.5 tabular-nums">
                    <Clock className="w-3.5 h-3.5" />
                    <span>
                      {String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:{String(elapsedSec % 60).padStart(2, '0')}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {!testRunning && !testResult && (
              <div className="p-6 bg-white border border-blue-200 rounded-lg text-xs text-slate-700 space-y-2">
                <div className="font-semibold text-slate-900">
                  Ready to practice {testQuestions.length} curated questions ({topicFilter})
                </div>
                <p className="text-slate-600">
                  Select a topic filter above and click <strong>Start Timed Mock Test</strong>. Your score, accuracy percentage, and step-by-step explanations are evaluated instantly on submission.
                </p>
              </div>
            )}

            {(testRunning || testResult) && (
              <div className="space-y-4">
                {testResult && (
                  <div className="p-4 bg-white border-2 border-[#1E3A8A] rounded-lg flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">
                        Mock Test Score Summary
                      </div>
                      <div className="font-display text-xl font-bold text-slate-900 mt-0.5 tabular-nums">
                        {testResult.correct_answers} / {testResult.total_questions} Correct ({testResult.score_pct}%)
                      </div>
                    </div>
                    <div className="font-mono text-xs text-slate-600 tabular-nums">
                      Time taken: {elapsedSec}s
                    </div>
                  </div>
                )}

                {testQuestions.map((q, idx) => {
                  const rev = testResult?.review.find((r) => r.id === q.id);
                  return (
                    <div key={q.id} className="p-4 bg-white border border-blue-200 rounded-lg space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs font-semibold text-slate-900">
                          <span className="font-mono text-[#1E3A8A] mr-2">Q{idx + 1}.</span>
                          {q.question_text}
                        </div>
                        <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap shrink-0">
                          {q.topic} · {q.difficulty}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {q.options.map((opt, optIdx) => {
                          const picked = answers[q.id] === optIdx;
                          let optStyle = 'bg-[#EFF6FF]/60 border-blue-200 text-slate-800 hover:border-[#1E3A8A]';
                          if (rev) {
                            if (optIdx === rev.correct_index) {
                              optStyle = 'bg-emerald-50 border-emerald-500 text-emerald-900 font-semibold';
                            } else if (picked && !rev.is_correct) {
                              optStyle = 'bg-red-50 border-red-400 text-red-900';
                            } else {
                              optStyle = 'bg-white border-slate-200 text-slate-500';
                            }
                          } else if (picked) {
                            optStyle = 'bg-[#1E3A8A] border-[#1E3A8A] text-white font-semibold';
                          }

                          return (
                            <button
                              key={optIdx}
                              type="button"
                              disabled={!testRunning}
                              onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: optIdx }))}
                              className={`px-3 py-2 text-left text-xs rounded-lg border transition-colors cursor-pointer ${optStyle}`}
                            >
                              <span className="font-mono mr-2">{String.fromCharCode(65 + optIdx)}.</span>
                              {opt}
                            </button>
                          );
                        })}
                      </div>

                      {rev && (
                        <div className="text-[11px] text-slate-700 bg-blue-50/70 border border-blue-200 rounded p-2.5">
                          <span className={`font-semibold ${rev.is_correct ? 'text-emerald-700' : 'text-red-700'}`}>
                            {rev.is_correct ? 'Correct: ' : 'Explanation: '}
                          </span>
                          {rev.explanation}
                        </div>
                      )}
                    </div>
                  );
                })}

                {testRunning && (
                  <div className="flex items-center justify-between pt-2">
                    <span className="text-xs text-slate-600 tabular-nums">
                      Answered {Object.keys(answers).length} of {testQuestions.length} questions
                    </span>
                    <button
                      type="button"
                      disabled={submittingTest}
                      onClick={() => void handleSubmitMockTest()}
                      className="px-5 py-2.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      {submittingTest ? 'Scoring...' : 'Submit Mock Test'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="lg:col-span-4 space-y-6">
            <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
              <h2 className="font-display text-sm font-semibold text-slate-900 pb-3 mb-3 border-b border-blue-200">
                Recent Mock Test Scores
              </h2>
              <div className="divide-y divide-blue-200/70 max-h-72 overflow-y-auto pr-1">
                {attempts.length === 0 ? (
                  <div className="text-xs text-slate-500 py-4">No mock tests attempted yet.</div>
                ) : (
                  attempts.map((a) => (
                    <div key={a.id} className="py-2.5 text-xs flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{a.topic_filter}</div>
                        <div className="text-[11px] text-slate-600">
                          {a.student_name} · {a.correct_answers}/{a.total_questions} · {a.time_taken_sec}s
                        </div>
                      </div>
                      <span className="font-mono font-bold text-[#1E3A8A] tabular-nums shrink-0">{a.score_pct}%</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {canManage && (
              <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
                <div className="flex items-center gap-2 pb-3 mb-3 border-b border-blue-200">
                  <PlusCircle className="w-4 h-4 text-[#1E3A8A]" />
                  <h2 className="font-display text-sm font-semibold text-slate-900">Add Aptitude Question</h2>
                </div>
                <form onSubmit={handleAddQuestion} className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={qTopic}
                      onChange={(e) => setQTopic(e.target.value as AptitudeQuestion['topic'])}
                      className="px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                    >
                      <option value="Quantitative">Quantitative</option>
                      <option value="Logical Reasoning">Logical Reasoning</option>
                      <option value="Technical & CS">Technical &amp; CS</option>
                      <option value="Verbal">Verbal</option>
                    </select>
                    <select
                      value={qDiff}
                      onChange={(e) => setQDiff(e.target.value as AptitudeQuestion['difficulty'])}
                      className="px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                    >
                      <option value="Easy">Easy</option>
                      <option value="Medium">Medium</option>
                      <option value="Hard">Hard</option>
                    </select>
                  </div>
                  <textarea
                    value={qText}
                    onChange={(e) => setQText(e.target.value)}
                    required
                    rows={2}
                    placeholder="Question prompt..."
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  />
                  {qOpts.map((val, i) => (
                    <input
                      key={i}
                      type="text"
                      value={val}
                      onChange={(e) => setQOpts((prev) => prev.map((x, idx) => (idx === i ? e.target.value : x)))}
                      required
                      placeholder={`Option ${String.fromCharCode(65 + i)}`}
                      className="w-full px-3 py-1.5 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                    />
                  ))}
                  <select
                    value={qCorrect}
                    onChange={(e) => setQCorrect(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  >
                    <option value={0}>Correct Answer: Option A</option>
                    <option value={1}>Correct Answer: Option B</option>
                    <option value={2}>Correct Answer: Option C</option>
                    <option value={3}>Correct Answer: Option D</option>
                  </select>
                  <input
                    type="text"
                    value={qExp}
                    onChange={(e) => setQExp(e.target.value)}
                    placeholder="Solution explanation"
                    className="w-full px-3 py-1.5 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  />
                  <button
                    type="submit"
                    className="w-full py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    Add Question
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: TRAINING & HOMEWORK TASKS */}
      {activeTab === 'tasks' && (
        <div className={`grid grid-cols-1 ${canManage ? 'lg:grid-cols-12' : ''} gap-6 items-start`}>
          <div className={`${canManage ? 'lg:col-span-8' : ''} bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5`}>
            <div className="flex items-center gap-2 pb-3 mb-4 border-b border-blue-200">
              <ClipboardCheck className="w-4 h-4 text-[#1E3A8A]" />
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Placement Training &amp; Homework Assignments
              </h2>
            </div>

            <div className="space-y-3">
              {tasks.map((task) => {
                const mySub = submissions.find((s) => s.task_id === task.id && s.user_id === currentUser.id);
                const totalSubCount = submissions.filter((s) => s.task_id === task.id).length;
                return (
                  <div key={task.id} className="p-4 bg-white border border-blue-200 rounded-lg space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-900">{task.title}</div>
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          {task.track} · {task.target_department} · Assigned by {task.created_by}
                        </div>
                      </div>
                      <div className="text-left sm:text-right font-mono text-[11px] shrink-0">
                        <div className="font-bold text-[#1E3A8A] tabular-nums">{task.points} pts</div>
                        <div className="text-slate-500">Due {task.due_date}</div>
                      </div>
                    </div>

                    <p className="text-xs text-slate-700">{task.description}</p>

                    {isStudent ? (
                      mySub ? (
                        <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800 flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Submitted: {mySub.submission_note}
                          </span>
                          <span className="font-mono text-[11px] font-semibold">{mySub.status}</span>
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row gap-2 pt-1">
                          <input
                            type="text"
                            value={taskNotes[task.id] || ''}
                            onChange={(e) => setTaskNotes((p) => ({ ...p, [task.id]: e.target.value }))}
                            placeholder="Add GitHub link or solution summary..."
                            className="flex-1 px-3 py-1.5 bg-[#EFF6FF] border border-blue-200 rounded-lg text-xs text-slate-900"
                          />
                          <button
                            type="button"
                            onClick={() => void handleSubmitTask(task)}
                            className="px-3.5 py-1.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer"
                          >
                            Submit Task
                          </button>
                        </div>
                      )
                    ) : (
                      <div className="text-[11px] font-mono text-slate-600 pt-1">
                        {totalSubCount} student submission(s) recorded
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {canManage && (
            <div className="lg:col-span-4 bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
              <div className="flex items-center gap-2 pb-3 mb-4 border-b border-blue-200">
                <PlusCircle className="w-4 h-4 text-[#1E3A8A]" />
                <h2 className="font-display text-sm font-semibold text-slate-900">Assign Training / HW Task</h2>
              </div>
              <form onSubmit={handleCreateTask} className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Task Title</label>
                  <input
                    type="text"
                    value={tTitle}
                    onChange={(e) => setTTitle(e.target.value)}
                    required
                    placeholder="e.g., HW 03: Graph BFS & Shortest Paths"
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Track</label>
                    <select
                      value={tTrack}
                      onChange={(e) => setTTrack(e.target.value as TrainingTask['track'])}
                      className="w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                    >
                      <option value="Homework">Homework</option>
                      <option value="DSA & Coding">DSA &amp; Coding</option>
                      <option value="Aptitude">Aptitude</option>
                      <option value="System Design">System Design</option>
                      <option value="Soft Skills & HR">Soft Skills &amp; HR</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Points</label>
                    <input
                      type="number"
                      min={5}
                      value={tPoints}
                      onChange={(e) => setTPoints(Number(e.target.value))}
                      className="w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Due Date</label>
                  <input
                    type="date"
                    value={tDue}
                    onChange={(e) => setTDue(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Instructions</label>
                  <textarea
                    value={tDesc}
                    onChange={(e) => setTDesc(e.target.value)}
                    rows={3}
                    placeholder="Instructions and expected deliverables..."
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Publish Assignment
                </button>
              </form>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PLACEMENT DRIVES */}
      {activeTab === 'drives' && (
        <div className={`grid grid-cols-1 ${canManage ? 'lg:grid-cols-12' : ''} gap-6 items-start`}>
          <div className={`${canManage ? 'lg:col-span-8' : ''} bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5`}>
            <div className="flex items-center gap-2 pb-3 mb-4 border-b border-blue-200">
              <Briefcase className="w-4 h-4 text-[#1E3A8A]" />
              <h2 className="font-display text-sm font-semibold text-slate-900">Campus Recruitment Drives</h2>
            </div>

            <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                    <th className="py-2.5 px-3 font-semibold">Company &amp; Role</th>
                    <th className="py-2.5 px-3 font-semibold">CTC</th>
                    <th className="py-2.5 px-3 font-semibold">Eligibility</th>
                    <th className="py-2.5 px-3 font-semibold">Drive Date</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Status / Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-blue-100">
                  {drives.map((dr) => {
                    const myApp = applications.find((a) => a.drive_id === dr.id && a.user_id === currentUser.id);
                    const eligible = currentUser.gpa >= dr.min_cgpa;
                    return (
                      <tr key={dr.id} className="hover:bg-blue-50/40">
                        <td className="py-3 px-3">
                          <div className="font-semibold text-slate-900">{dr.company_name}</div>
                          <div className="text-[11px] text-slate-600">
                            {dr.role_title} · {dr.location_mode}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono font-bold text-[#1E3A8A] whitespace-nowrap">{dr.ctc_lpa}</td>
                        <td className="py-3 px-3 text-slate-700 font-mono text-[11px]">
                          CGPA ≥ {dr.min_cgpa} · {dr.eligible_depts}
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-slate-700">{dr.drive_date}</td>
                        <td className="py-3 px-3 text-right">
                          {isStudent ? (
                            myApp ? (
                              <span className="font-semibold text-emerald-700">{myApp.status}</span>
                            ) : !eligible ? (
                              <span className="text-[11px] text-red-700 font-medium">CGPA &lt; {dr.min_cgpa}</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleApplyDrive(dr)}
                                className="px-3 py-1.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-[11px] font-semibold rounded-md cursor-pointer"
                              >
                                Apply Now
                              </button>
                            )
                          ) : (
                            <span className="font-mono text-[11px] text-slate-700">
                              {applications.filter((a) => a.drive_id === dr.id).length} applicant(s)
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {canManage && (
            <div className="lg:col-span-4 bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
              <div className="flex items-center gap-2 pb-3 mb-4 border-b border-blue-200">
                <PlusCircle className="w-4 h-4 text-[#1E3A8A]" />
                <h2 className="font-display text-sm font-semibold text-slate-900">Publish Placement Drive</h2>
              </div>
              <form onSubmit={handleCreateDrive} className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Company Name</label>
                  <input
                    type="text"
                    value={dCompany}
                    onChange={(e) => setDCompany(e.target.value)}
                    required
                    placeholder="e.g., Infosys Specialist"
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Role Title</label>
                  <input
                    type="text"
                    value={dRole}
                    onChange={(e) => setDRole(e.target.value)}
                    required
                    placeholder="e.g., Software Development Engineer"
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">CTC Package</label>
                    <input
                      type="text"
                      value={dCtc}
                      onChange={(e) => setDCtc(e.target.value)}
                      required
                      className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Min CGPA</label>
                    <input
                      type="number"
                      step="0.1"
                      min={5}
                      max={10}
                      value={dMinCgpa}
                      onChange={(e) => setDMinCgpa(Number(e.target.value))}
                      className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Drive Date</label>
                    <input
                      type="date"
                      value={dDate}
                      onChange={(e) => setDDate(e.target.value)}
                      className="w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Mode</label>
                    <select
                      value={dMode}
                      onChange={(e) => setDMode(e.target.value as PlacementDrive['location_mode'])}
                      className="w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                    >
                      <option value="On-Campus">On-Campus</option>
                      <option value="Hybrid">Hybrid</option>
                      <option value="Virtual">Virtual</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Eligible Departments</label>
                  <input
                    type="text"
                    value={dDepts}
                    onChange={(e) => setDDepts(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Publish Drive
                </button>
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
