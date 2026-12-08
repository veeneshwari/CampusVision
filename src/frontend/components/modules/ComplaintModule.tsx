import React, { useState } from 'react';
import { Camera, Cpu, Wrench } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type { Complaint, UserProfile } from '../../../types/visioncampus.ts';

interface ComplaintModuleProps {
  currentUser: UserProfile;
  complaints: Complaint[];
  usersList: UserProfile[];
  onRefresh: () => void;
}

export const ComplaintModule: React.FC<ComplaintModuleProps> = ({
  currentUser,
  complaints,
  usersList,
  onRefresh,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [category, setCategory] = useState<Complaint['category']>('Electrical');
  const [locationRoom, setLocationRoom] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [photoUrl, setPhotoUrl] = useState<string>('');
  const [mlPreview, setMlPreview] = useState<{ predictedPriority: string; confidence: number; estimatedHours: number } | null>(null);
  const [remarksMap, setRemarksMap] = useState<Record<number, string>>({});
  const [completionPhotoMap, setCompletionPhotoMap] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<string | null>(null);

  const canAssign = ['super_admin', 'campus_admin', 'hod'].includes(currentUser.role);
  const canResolve = ['super_admin', 'campus_admin', 'maintenance'].includes(currentUser.role);
  const maintenanceStaff = usersList.filter((u) => u.role === 'maintenance');

  const filtered = complaints.filter((c) => {
    if (statusFilter === 'open') return c.status !== 'Resolved' && c.status !== 'Closed';
    if (statusFilter === 'resolved') return c.status === 'Resolved' || c.status === 'Closed';
    return true;
  });

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>, setter: (val: string) => void) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setter(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const previewMLTriage = async () => {
    const res = await apiFetch<{
      prediction: { predictedPriority: string; confidence: number; estimatedHours: number };
    }>('/api/ml/predict/complaint', {
      method: 'POST',
      body: JSON.stringify({ title, description, category, room: locationRoom }),
    });
    setMlPreview(res.prediction);
  };

  const handleSubmitComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const res = await apiFetch<{ ml_predicted_priority: string; ml_confidence: number; ml_est_hours: number }>(
      '/api/complaints',
      {
        method: 'POST',
        body: JSON.stringify({
          category,
          location_room: locationRoom,
          title,
          description,
          photo_url: photoUrl || undefined,
        }),
      }
    );
    setTitle('');
    setDescription('');
    setLocationRoom('');
    setPhotoUrl('');
    setMlPreview(null);
    setMsg(
      `Complaint logged and assigned ${res.ml_predicted_priority} priority (estimated ${res.ml_est_hours}h turnaround).`
    );
    onRefresh();
  };

  const handleUpdateComplaint = async (
    id: number,
    updates: { status?: string; assigned_to_id?: number; resolution_remarks?: string; completion_photo_url?: string }
  ) => {
    await apiFetch(`/api/complaints/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
    onRefresh();
  };

  return (
    <div className="space-y-6">
      {msg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium rounded-lg">
          {msg}
        </div>
      )}

      {/* Submit Complaint Form */}
      <form onSubmit={handleSubmitComplaint} className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-blue-200 pb-3">
          <div className="flex items-center gap-2">
            <Wrench className="w-4 h-4 text-[#1E3A8A]" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Submit Campus Maintenance Complaint
            </h2>
          </div>
          <button
            type="button"
            onClick={() => void previewMLTriage()}
            className="text-xs font-medium text-[#1E3A8A] hover:underline flex items-center gap-1"
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>Suggest Priority</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <label className="block">
            <span className="text-slate-700">Category</span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as Complaint['category'])}
              className="mt-1 w-full px-3 py-2 border border-blue-200 rounded-lg bg-white"
            >
              <option>Electrical</option>
              <option>Plumbing</option>
              <option>IT &amp; Network</option>
              <option>HVAC / AC</option>
              <option>Furniture</option>
              <option>Civil / Infrastructure</option>
            </select>
          </label>
          <label className="block">
            <span className="text-slate-700">Room / Location</span>
            <input
              type="text"
              required
              placeholder="e.g. CSE-LAB-304"
              value={locationRoom}
              onChange={(e) => setLocationRoom(e.target.value)}
              className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-slate-700">Issue Title</span>
            <input
              type="text"
              required
              placeholder="Brief summary of the issue"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-slate-700">Detailed Description</span>
            <input
              type="text"
              required
              placeholder="Describe symptoms, hazards, or equipment affected..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
            />
          </label>
          <label className="block">
            <span className="text-slate-700 flex items-center gap-1">
              <Camera className="w-3.5 h-3.5" /> Attach Photo (Optional)
            </span>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => handlePhotoUpload(e, setPhotoUrl)}
              className="mt-1 w-full text-[11px] text-slate-600 file:mr-2 file:py-1.5 file:px-2.5 file:rounded file:border file:border-blue-200 file:bg-white file:text-[#1E3A8A]"
            />
          </label>
          <div className="pt-5">
            <button
              type="submit"
              className="w-full py-2 px-4 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg"
            >
              Submit Complaint
            </button>
          </div>
        </div>

        {mlPreview && (
          <div className="p-3 bg-white border border-blue-200 rounded-lg text-xs flex flex-wrap items-center justify-between gap-2">
            <span>
              Suggested Priority: <strong className="text-[#1E3A8A]">{mlPreview.predictedPriority}</strong>
            </span>
            <span className="font-mono text-slate-600">Est. Repair Time: {mlPreview.estimatedHours} hrs</span>
          </div>
        )}
      </form>

      {/* Complaints List & Maintenance Workflow */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Maintenance &amp; Facility Tickets ({filtered.length})
          </h2>
          <div className="flex items-center gap-1 p-1 bg-white border border-blue-200 rounded-lg">
            {[
              { id: 'all', label: 'All Tickets' },
              { id: 'open', label: 'Open / Active' },
              { id: 'resolved', label: 'Resolved' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setStatusFilter(t.id as 'all' | 'open' | 'resolved')}
                className={`px-3 py-1 text-xs font-medium rounded-md ${
                  statusFilter === t.id ? 'bg-[#1E3A8A] text-white shadow-sm' : 'text-slate-600 hover:text-[#1E3A8A]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-4">
          {filtered.map((c) => (
            <div key={c.id} className="bg-white border border-blue-200 rounded-xl p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Photo Evidence */}
              <div className="lg:col-span-3 space-y-2">
                {c.photo_url ? (
                  <img
                    src={c.photo_url}
                    alt={`Issue photo for ${c.title}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-36 object-cover rounded-lg border border-slate-200"
                  />
                ) : (
                  <div className="w-full h-36 rounded-lg border border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center text-xs text-slate-400">
                    <Wrench className="w-5 h-5 mb-1" />
                    <span>No issue photo uploaded</span>
                  </div>
                )}
                {c.completion_photo_url && (
                  <div className="text-[11px] text-emerald-700 font-medium">
                    Completion proof photo attached
                  </div>
                )}
              </div>

              {/* Ticket Details & Actions */}
              <div className="lg:col-span-9 flex flex-col justify-between space-y-3 text-xs">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-mono text-slate-500">
                      #{c.id} · {c.location_room} · {c.category} · Reported by {c.reporter_name}
                    </div>
                    <div className="flex items-center gap-3">
                      <span
                        className={`font-semibold ${
                          c.priority === 'Critical'
                            ? 'text-red-600'
                            : c.priority === 'High'
                              ? 'text-amber-600'
                              : 'text-slate-700'
                        }`}
                      >
                        {c.priority} Priority
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        Est. {c.ml_est_hours ?? 6}h repair
                      </span>
                    </div>
                  </div>
                  <h3 className="font-display text-base font-semibold text-slate-900 mt-1">{c.title}</h3>
                  <p className="text-slate-600 mt-1">{c.description}</p>
                  {c.resolution_remarks && (
                    <div className="mt-2 p-2.5 bg-slate-50 border border-slate-100 rounded-lg text-slate-700">
                      <strong>Resolution Remarks:</strong> {c.resolution_remarks}
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-blue-100 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-medium text-slate-700">
                      Status:{' '}
                      <strong
                        className={
                          c.status === 'Resolved' || c.status === 'Closed' ? 'text-emerald-700' : 'text-[#1E3A8A]'
                        }
                      >
                        {c.status}
                      </strong>
                    </span>
                    <span className="text-slate-500">
                      Assignee: {c.assigned_to_name || 'Unassigned'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canAssign && (
                      <select
                        value={c.assigned_to_id ?? ''}
                        onChange={(e) =>
                          void handleUpdateComplaint(c.id, {
                            assigned_to_id: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                        className="px-2.5 py-1.5 border border-blue-200 rounded-lg bg-white text-xs"
                      >
                        <option value="">Assign Technician...</option>
                        {maintenanceStaff.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({m.semester_or_designation})
                          </option>
                        ))}
                      </select>
                    )}

                    {canResolve && c.status !== 'Resolved' && c.status !== 'Closed' && (
                      <>
                        <input
                          type="text"
                          placeholder="Resolution remarks..."
                          value={remarksMap[c.id] ?? c.resolution_remarks ?? ''}
                          onChange={(e) => setRemarksMap({ ...remarksMap, [c.id]: e.target.value })}
                          className="px-2.5 py-1.5 bg-white border border-blue-200 rounded-lg text-xs w-48"
                        />
                        <label className="px-2.5 py-1.5 bg-white border border-blue-200 rounded-lg cursor-pointer hover:bg-blue-50">
                          <span>{completionPhotoMap[c.id] ? 'Photo Ready' : 'Completion Photo'}</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) =>
                              handlePhotoUpload(e, (val) => setCompletionPhotoMap({ ...completionPhotoMap, [c.id]: val }))
                            }
                          />
                        </label>
                        {c.status !== 'In Progress' && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleUpdateComplaint(c.id, {
                                status: 'In Progress',
                                resolution_remarks: remarksMap[c.id],
                              })
                            }
                            className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-lg"
                          >
                            Start Repair
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            void handleUpdateComplaint(c.id, {
                              status: 'Resolved',
                              resolution_remarks: remarksMap[c.id] || 'Issue resolved and verified on-site.',
                              completion_photo_url: completionPhotoMap[c.id],
                            })
                          }
                          className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-lg"
                        >
                          Mark Resolved
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
