import React, { useState } from 'react';
import { Camera, CheckCircle2, Cpu, Send, ShieldCheck, Wrench } from 'lucide-react';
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
  const [statusFilter, setStatusFilter] = useState<'all' | 'hod' | 'campus_admin' | 'maintenance' | 'resolved'>('all');
  const [category, setCategory] = useState<Complaint['category']>('Electrical');
  const [locationRoom, setLocationRoom] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [photoUrl, setPhotoUrl] = useState<string>('');
  const [sendToMaintenance, setSendToMaintenance] = useState<boolean>(true);
  const [selectedTechId, setSelectedTechId] = useState<string>('');
  const [mlPreview, setMlPreview] = useState<{ predictedPriority: string; confidence: number; estimatedHours: number } | null>(null);
  const [remarksMap, setRemarksMap] = useState<Record<number, string>>({});
  const [completionPhotoMap, setCompletionPhotoMap] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<{ text: string; tone: 'emerald' | 'red' } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Only Super Admin & Campus Admin can forward photo copies to Maintenance Department.
  const isDispatcher = currentUser.role === 'super_admin' || currentUser.role === 'campus_admin';
  const isFaculty = currentUser.role === 'faculty';
  const isHod = currentUser.role === 'hod';
  // Faculty/Staff request HOD; HOD, Security, and Event Coordinator request Campus Admin.
  const isReporterToAdmin = ['hod', 'security', 'event_coordinator'].includes(currentUser.role);
  const canSubmit = isDispatcher || isFaculty || isReporterToAdmin;
  // Campus Admin can resolve directly OR send photo copy to Maintenance; Maintenance resolves dispatched tickets.
  const canResolve = ['super_admin', 'campus_admin', 'maintenance'].includes(currentUser.role);
  const maintenanceStaff = usersList.filter((u) => u.role === 'maintenance');

  const filtered = complaints.filter((c) => {
    const stage = c.routed_stage || 'campus_admin';
    if (statusFilter === 'hod') return stage === 'hod' && c.status !== 'Resolved' && c.status !== 'Closed';
    if (statusFilter === 'campus_admin') return stage === 'campus_admin' && c.status !== 'Resolved' && c.status !== 'Closed';
    if (statusFilter === 'maintenance') return stage === 'maintenance' && c.status !== 'Resolved' && c.status !== 'Closed';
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
    if (!photoUrl) {
      setMsg({
        tone: 'red',
        text: isDispatcher
          ? 'Please attach a photo copy of the complaint issue before sending to Maintenance.'
          : isFaculty
          ? 'Please attach a photo copy of the complaint issue before sending request to HOD.'
          : 'Please attach a photo copy of the complaint issue before sending to Campus Admin.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{
        routed_stage: 'hod' | 'campus_admin' | 'maintenance';
        ml_predicted_priority: string;
        ml_est_hours: number;
      }>('/api/complaints', {
        method: 'POST',
        body: JSON.stringify({
          category,
          location_room: locationRoom,
          title,
          description,
          photo_url: photoUrl,
          send_to_maintenance: isDispatcher ? sendToMaintenance : false,
          assigned_to_id: isDispatcher && sendToMaintenance && selectedTechId ? Number(selectedTechId) : undefined,
        }),
      });
      setTitle('');
      setDescription('');
      setLocationRoom('');
      setPhotoUrl('');
      setSelectedTechId('');
      setMlPreview(null);
      setMsg({
        tone: 'emerald',
        text:
          res.routed_stage === 'maintenance'
            ? `Photo copy complaint sent to Maintenance Department (${res.ml_predicted_priority} priority, est. ${res.ml_est_hours}h).`
            : res.routed_stage === 'hod'
            ? `Complaint request & photo copy sent to HOD (${res.ml_predicted_priority} priority). HOD will forward it to Campus Admin.`
            : `Photo copy complaint sent to Campus Admin (${res.ml_predicted_priority} priority). Campus Admin can resolve or forward to Maintenance.`,
      });
      onRefresh();
    } catch (err) {
      setMsg({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Unable to send complaint photo copy',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateComplaint = async (
    id: number,
    updates: {
      status?: string;
      assigned_to_id?: number;
      resolution_remarks?: string;
      completion_photo_url?: string;
      forward_to_campus_admin?: boolean;
      forward_to_maintenance?: boolean;
    }
  ) => {
    setMsg(null);
    try {
      await apiFetch(`/api/complaints/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      });
      if (updates.forward_to_campus_admin) {
        setMsg({
          tone: 'emerald',
          text: `Complaint #${id} request & photo copy sent to Campus Admin.`,
        });
      } else if (updates.forward_to_maintenance) {
        setMsg({
          tone: 'emerald',
          text: `Complaint #${id} photo copy sent to the Maintenance Department.`,
        });
      }
      onRefresh();
    } catch (err) {
      setMsg({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Unable to update complaint',
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Routing Authority Strip */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
        <div className="flex items-start sm:items-center gap-2.5">
          <ShieldCheck className="w-4 h-4 text-[#1E3A8A] shrink-0 mt-0.5 sm:mt-0" />
          <div>
            <span className="font-semibold text-[#1E3A8A]">
              {isDispatcher
                ? 'Maintenance Photo-Copy Dispatch (Super Admin or Campus Admin):'
                : currentUser.role === 'maintenance'
                ? 'Maintenance Department Queue:'
                : isFaculty
                ? 'Staff Repair Escalation (Staff -> HOD -> Campus Admin -> Maintenance):'
                : 'HOD & Campus Admin Escalation Desk:'}
            </span>{' '}
            <span className="text-slate-700">
              {isDispatcher
                ? 'Either Super Admin or Campus Admin can send complaint photo copies to the Maintenance Department, or Campus Admin can resolve the issue directly.'
                : currentUser.role === 'maintenance'
                ? 'Showing only complaint photo copies forwarded to the Maintenance Department by Super Admin or Campus Admin.'
                : isFaculty
                ? 'Staff submit complaint photo copies to HOD. HOD requests Campus Admin, and Campus Admin dispatches to the Maintenance Department.'
                : 'Review staff requests to forward to Campus Admin, or submit new department complaint requests directly to Campus Admin.'}
            </span>
          </div>
        </div>
      </div>

      {msg && (
        <div
          className={`p-3 border text-xs font-medium rounded-lg ${
            msg.tone === 'red'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* Submit Photo Copy Complaint Form */}
      {canSubmit && (
        <form onSubmit={handleSubmitComplaint} className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-blue-200 pb-3">
            <div className="flex items-center gap-2">
              <Wrench className="w-4 h-4 text-[#1E3A8A]" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                {isDispatcher
                  ? 'Send Complaint Photo Copy to Maintenance Department'
                  : isFaculty
                  ? 'Request Complaint & Repair Through HOD'
                  : 'Send Complaint Photo Copy to Campus Admin'}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => void previewMLTriage()}
              className="text-xs font-medium text-[#1E3A8A] hover:underline flex items-center gap-1 cursor-pointer"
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
              <span className="text-slate-700 font-medium flex items-center gap-1">
                <Camera className="w-3.5 h-3.5 text-[#1E3A8A]" /> Complaint Photo Copy (Required)
              </span>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => handlePhotoUpload(e, setPhotoUrl)}
                className="mt-1 w-full text-[11px] text-slate-600 file:mr-2 file:py-1.5 file:px-2.5 file:rounded file:border file:border-blue-200 file:bg-white file:text-[#1E3A8A]"
              />
            </label>
            {isDispatcher ? (
              <label className="block">
                <span className="text-slate-700">Maintenance Technician (Optional)</span>
                <select
                  value={selectedTechId}
                  onChange={(e) => setSelectedTechId(e.target.value)}
                  disabled={!sendToMaintenance}
                  className="mt-1 w-full px-3 py-2 border border-blue-200 rounded-lg bg-white disabled:bg-slate-100"
                >
                  <option value="">All Maintenance Dept Queue</option>
                  {maintenanceStaff.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.semester_or_designation})
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <div className="pt-5">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2 px-4 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {submitting
                      ? 'Sending...'
                      : isFaculty
                      ? 'Send Request to HOD'
                      : 'Send Photo Copy to Campus Admin'}
                  </span>
                </button>
              </div>
            )}
          </div>

          {photoUrl && (
            <div className="flex items-center gap-3 bg-white border border-blue-200 rounded-lg p-2.5 text-xs">
              <img src={photoUrl} alt="Complaint photo copy preview" className="w-16 h-16 object-cover rounded border border-slate-200" />
              <div className="flex-1">
                <div className="font-semibold text-slate-900">Photo copy attached and ready to send</div>
                <div className="text-slate-500">
                  {isDispatcher
                    ? 'Will be delivered to the Maintenance Department with this complaint.'
                    : isFaculty
                    ? 'Will be delivered to your HOD to request Campus Admin.'
                    : 'Will be delivered to Campus Admin for resolution or Maintenance dispatch.'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPhotoUrl('')}
                className="text-xs font-medium text-red-700 hover:underline cursor-pointer"
              >
                Remove
              </button>
            </div>
          )}

          {isDispatcher && (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 font-medium">
                <input
                  type="checkbox"
                  checked={sendToMaintenance}
                  onChange={(e) => setSendToMaintenance(e.target.checked)}
                  className="rounded border-blue-300"
                />
                <span>Send photo copy straight to Maintenance Department</span>
              </label>
              <button
                type="submit"
                disabled={submitting}
                className="py-2 px-5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {submitting
                    ? 'Sending...'
                    : sendToMaintenance
                    ? 'Send Photo Copy to Maintenance Dept'
                    : 'Save to Campus Admin Desk'}
                </span>
              </button>
            </div>
          )}

          {mlPreview && (
            <div className="p-3 bg-white border border-blue-200 rounded-lg text-xs flex flex-wrap items-center justify-between gap-2">
              <span>
                Suggested Priority: <strong className="text-[#1E3A8A]">{mlPreview.predictedPriority}</strong>
              </span>
              <span className="font-mono text-slate-600">Est. Repair Time: {mlPreview.estimatedHours} hrs</span>
            </div>
          )}
        </form>
      )}

      {/* Complaints List & Maintenance Dispatch Workflow */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Maintenance &amp; Facility Tickets ({filtered.length})
          </h2>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-blue-200 rounded-lg">
            {[
              { id: 'all', label: 'All Tickets' },
              ...(['super_admin', 'hod', 'faculty'].includes(currentUser.role) ? [{ id: 'hod', label: 'With HOD' }] : []),
              ...(currentUser.role !== 'maintenance' ? [{ id: 'campus_admin', label: 'With Campus Admin' }] : []),
              { id: 'maintenance', label: 'Sent to Maintenance' },
              { id: 'resolved', label: 'Resolved' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setStatusFilter(t.id as 'all' | 'hod' | 'campus_admin' | 'maintenance' | 'resolved')}
                className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  statusFilter === t.id ? 'bg-[#1E3A8A] text-white shadow-sm' : 'text-slate-600 hover:text-[#1E3A8A]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-4">
          {filtered.map((c) => {
            const stage = c.routed_stage || 'campus_admin';
            const isOpenTicket = c.status !== 'Resolved' && c.status !== 'Closed';
            return (
              <div key={c.id} className="bg-white border border-blue-200 rounded-xl p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Photo Copy Evidence */}
                <div className="lg:col-span-3 space-y-2">
                  {c.photo_url ? (
                    <img
                      src={c.photo_url}
                      alt={`Complaint photo copy for ${c.title}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-36 object-cover rounded-lg border border-slate-200"
                    />
                  ) : (
                    <div className="w-full h-36 rounded-lg border border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center text-xs text-slate-400">
                      <Wrench className="w-5 h-5 mb-1" />
                      <span>No photo copy uploaded</span>
                    </div>
                  )}
                  {c.completion_photo_url && (
                    <div className="text-[11px] text-emerald-700 font-medium">
                      Completion proof photo attached
                    </div>
                  )}
                </div>

                {/* Ticket Details & Routing Actions */}
                <div className="lg:col-span-9 flex flex-col justify-between space-y-3 text-xs">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-mono text-slate-500">
                        #{c.id} · {c.location_room} · {c.category} · Reported by {c.reporter_name}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded font-semibold border ${
                            stage === 'maintenance'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : stage === 'hod'
                              ? 'bg-blue-50 border-blue-200 text-[#1E3A8A]'
                              : 'bg-amber-50 border-amber-200 text-amber-800'
                          }`}
                        >
                          {stage === 'maintenance'
                            ? `Photo Copy Sent to Maintenance${c.forwarded_by_name ? ` (by ${c.forwarded_by_name})` : ''}`
                            : stage === 'hod'
                            ? 'With HOD (Pending Request to Campus Admin)'
                            : c.forwarded_by_role === 'hod' && c.forwarded_by_name
                            ? `Requested by HOD (${c.forwarded_by_name}) · With Campus Admin`
                            : 'With Campus Admin'}
                        </span>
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
                        Assignee:{' '}
                        {c.assigned_to_name ||
                          (stage === 'maintenance'
                            ? 'Maintenance Dept Queue'
                            : stage === 'hod'
                            ? 'Department HOD Desk'
                            : 'Campus Admin Desk')}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {isHod && isOpenTicket && stage === 'hod' && c.department === currentUser.department && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleUpdateComplaint(c.id, {
                              forward_to_campus_admin: true,
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Send Request to Campus Admin</span>
                        </button>
                      )}

                      {isDispatcher && isOpenTicket && stage === 'campus_admin' && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleUpdateComplaint(c.id, {
                              forward_to_maintenance: true,
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Send Photo Copy to Maintenance</span>
                        </button>
                      )}

                      {isDispatcher && isOpenTicket && stage !== 'hod' && (
                        <select
                          value={c.assigned_to_id ?? ''}
                          onChange={(e) =>
                            void handleUpdateComplaint(c.id, {
                              assigned_to_id: e.target.value ? Number(e.target.value) : undefined,
                              forward_to_maintenance: true,
                            })
                          }
                          className="px-2.5 py-1.5 border border-blue-200 rounded-lg bg-white text-xs"
                        >
                          <option value="">
                            {stage === 'maintenance' ? 'Assign Technician...' : 'Send & Assign Technician...'}
                          </option>
                          {maintenanceStaff.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} ({m.semester_or_designation})
                            </option>
                          ))}
                        </select>
                      )}

                      {canResolve && isOpenTicket && stage !== 'hod' && (
                        <>
                          <input
                            type="text"
                            placeholder="Resolution remarks..."
                            value={remarksMap[c.id] ?? c.resolution_remarks ?? ''}
                            onChange={(e) => setRemarksMap({ ...remarksMap, [c.id]: e.target.value })}
                            className="px-2.5 py-1.5 bg-white border border-blue-200 rounded-lg text-xs w-44"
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
                          {currentUser.role === 'maintenance' && c.status !== 'In Progress' && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleUpdateComplaint(c.id, {
                                  status: 'In Progress',
                                  resolution_remarks: remarksMap[c.id],
                                })
                              }
                              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-lg cursor-pointer"
                            >
                              Start Repair
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              void handleUpdateComplaint(c.id, {
                                status: 'Resolved',
                                resolution_remarks:
                                  remarksMap[c.id] ||
                                  (currentUser.role === 'campus_admin'
                                    ? 'Issue resolved directly by Campus Admin.'
                                    : 'Issue resolved and verified on-site.'),
                                completion_photo_url: completionPhotoMap[c.id],
                              })
                            }
                            className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-lg cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Mark Resolved</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
          {filtered.length === 0 && (
            <div className="bg-white border border-blue-200 rounded-xl p-6 text-center text-xs text-slate-500">
              No complaints match this filter.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
