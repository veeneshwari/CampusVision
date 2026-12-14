import React, { useMemo, useState } from 'react';
import { MessageSquarePlus, Star } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type { FeedbackEntry, UserProfile } from '../../../types/visioncampus.ts';

interface FeedbackModuleProps {
  currentUser: UserProfile;
  feedbackEntries: FeedbackEntry[];
  onRefresh: () => void;
}

const CATEGORIES: Array<FeedbackEntry['category']> = [
  'Course & Faculty',
  'Labs & Infrastructure',
  'Canteen & Hostel',
  'Library & Portal',
];

export const FeedbackModule: React.FC<FeedbackModuleProps> = ({
  currentUser,
  feedbackEntries,
  onRefresh,
}) => {
  const canReview = ['super_admin', 'campus_admin', 'hod', 'faculty'].includes(currentUser.role);

  const [category, setCategory] = useState<FeedbackEntry['category']>('Course & Faculty');
  const [subjectArea, setSubjectArea] = useState('');
  const [rating, setRating] = useState(5);
  const [comments, setComments] = useState('');
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [filterCat, setFilterCat] = useState<'All' | FeedbackEntry['category']>('All');
  const [responseDrafts, setResponseDrafts] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const visible = useMemo(() => {
    if (filterCat === 'All') return feedbackEntries;
    return feedbackEntries.filter((f) => f.category === filterCat);
  }, [feedbackEntries, filterCat]);

  const avgRating = feedbackEntries.length
    ? (feedbackEntries.reduce((s, f) => s + f.rating, 0) / feedbackEntries.length).toFixed(1)
    : '0.0';
  const openCount = feedbackEntries.filter((f) => f.status === 'Open').length;
  const actionedCount = feedbackEntries.filter((f) => f.status === 'Action Taken' || f.status === 'Reviewed').length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setMsg(null);
    setErrMsg(null);
    try {
      await apiFetch('/api/feedback', {
        method: 'POST',
        body: JSON.stringify({
          category,
          subject_or_area: subjectArea,
          rating,
          comments,
          is_anonymous: isAnonymous,
        }),
      });
      setSubjectArea('');
      setComments('');
      setRating(5);
      setMsg('Thank you — your feedback has been recorded.');
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to submit feedback');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRespond = async (id: number, status: FeedbackEntry['status']) => {
    setMsg(null);
    setErrMsg(null);
    try {
      await apiFetch(`/api/feedback/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          admin_response: responseDrafts[id] || `Marked ${status} by ${currentUser.name}`,
        }),
      });
      setMsg(`Feedback #${id} updated to ${status}.`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to update feedback');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Student &amp; Campus Feedback Portal
        </h1>
        <p className="text-xs text-slate-600 mt-1">
          Submit ratings and suggestions for courses, labs, canteen, and campus facilities with optional anonymity
        </p>
      </div>

      {/* KPI Strip */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-blue-200">
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Total Feedback</div>
          <div className="font-display text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">{feedbackEntries.length}</div>
          <div className="text-xs text-slate-600 mt-0.5">Submitted entries</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Average Rating</div>
          <div className="font-mono text-2xl font-bold text-[#1E3A8A] mt-1.5 tabular-nums">{avgRating} / 5.0</div>
          <div className="text-xs text-slate-600 mt-0.5">Campus satisfaction score</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Awaiting Review</div>
          <div className="font-display text-2xl font-bold text-amber-700 mt-1.5 tabular-nums">{openCount}</div>
          <div className="text-xs text-slate-600 mt-0.5">Open submissions</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Reviewed / Actioned</div>
          <div className="font-display text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums">{actionedCount}</div>
          <div className="text-xs text-slate-600 mt-0.5">Resolved with response</div>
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Submit Feedback Form */}
        <div className="lg:col-span-5 bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
          <div className="flex items-center gap-2 pb-3 mb-4 border-b border-blue-200">
            <MessageSquarePlus className="w-4 h-4 text-[#1E3A8A]" />
            <h2 className="font-display text-sm font-semibold text-slate-900">Share Feedback</h2>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Feedback Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as FeedbackEntry['category'])}
                className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Subject, Faculty, or Facility Area</label>
              <input
                type="text"
                value={subjectArea}
                onChange={(e) => setSubjectArea(e.target.value)}
                required
                placeholder="e.g., CS502 Machine Learning or CSE-LAB-304"
                className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1.5">Overall Rating</label>
              <div className="flex items-center gap-1.5">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating(star)}
                    className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                      star <= rating
                        ? 'bg-[#1E3A8A] border-[#1E3A8A] text-white'
                        : 'bg-white border-blue-200 text-slate-400 hover:border-[#1E3A8A]'
                    }`}
                    aria-label={`Rate ${star} stars`}
                  >
                    <Star className="w-4 h-4 fill-current" />
                  </button>
                ))}
                <span className="ml-2 font-mono text-xs font-semibold text-slate-700 tabular-nums">{rating} / 5</span>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Detailed Feedback</label>
              <textarea
                value={comments}
                onChange={(e) => setComments(e.target.value)}
                required
                rows={4}
                placeholder="Write constructive feedback or suggestions for improvement..."
                className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isAnonymous}
                onChange={(e) => setIsAnonymous(e.target.checked)}
                className="accent-[#1E3A8A]"
              />
              <span>Submit anonymously (hide my name from faculty/admin view)</span>
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
            >
              {submitting ? 'Submitting...' : 'Submit Feedback'}
            </button>
          </form>
        </div>

        {/* Feedback Ledger */}
        <div className="lg:col-span-7 bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 mb-4 border-b border-blue-200">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              {canReview ? 'Feedback Inbox & Responses' : 'My Submitted Feedback'}
            </h2>
            <div className="flex flex-wrap gap-1">
              {(['All', ...CATEGORIES] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setFilterCat(c)}
                  className={`px-2 py-1 text-[10px] font-semibold rounded cursor-pointer ${
                    filterCat === c ? 'bg-[#1E3A8A] text-white' : 'bg-white border border-blue-200 text-slate-700'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            {visible.length === 0 ? (
              <div className="p-8 bg-white border border-blue-200 rounded-lg text-center text-xs text-slate-500">
                No feedback entries in this category yet.
              </div>
            ) : (
              visible.map((fb) => (
                <div key={fb.id} className="p-4 bg-white border border-blue-200 rounded-lg space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-slate-900">{fb.subject_or_area}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {fb.category} · {fb.author_name} · {fb.department}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono text-xs font-bold text-[#1E3A8A] tabular-nums">{fb.rating}.0 / 5</div>
                      <div
                        className={`text-[11px] font-semibold ${
                          fb.status === 'Action Taken'
                            ? 'text-emerald-700'
                            : fb.status === 'Reviewed'
                            ? 'text-[#1E3A8A]'
                            : 'text-amber-700'
                        }`}
                      >
                        {fb.status}
                      </div>
                    </div>
                  </div>

                  <p className="text-xs text-slate-700 leading-relaxed">{fb.comments}</p>

                  {fb.admin_response && (
                    <div className="p-2.5 bg-blue-50/70 border border-blue-200 rounded text-[11px] text-slate-700">
                      <span className="font-semibold text-[#1E3A8A]">Response: </span>
                      {fb.admin_response}
                    </div>
                  )}

                  {canReview && fb.status === 'Open' && (
                    <div className="pt-2 border-t border-blue-100 flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={responseDrafts[fb.id] || ''}
                        onChange={(e) => setResponseDrafts((prev) => ({ ...prev, [fb.id]: e.target.value }))}
                        placeholder="Write response or action taken..."
                        className="flex-1 px-2.5 py-1.5 bg-[#EFF6FF] border border-blue-200 rounded text-xs text-slate-900"
                      />
                      <div className="flex gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleRespond(fb.id, 'Reviewed')}
                          className="px-2.5 py-1.5 border border-blue-300 text-[#1E3A8A] text-[11px] font-semibold rounded hover:bg-blue-50 cursor-pointer"
                        >
                          Mark Reviewed
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRespond(fb.id, 'Action Taken')}
                          className="px-2.5 py-1.5 bg-[#1E3A8A] text-white text-[11px] font-semibold rounded hover:bg-[#172554] cursor-pointer"
                        >
                          Action Taken
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
