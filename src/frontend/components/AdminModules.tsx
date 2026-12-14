import React, { useState } from 'react';
import { Archive, Download, Printer, Save, UserPlus } from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile, downloadCsv } from '../lib/api.ts';
import {
  ROLE_LABELS,
  type AppSettings,
  type AuditLog,
  type Complaint,
  type Department,
  type GatePass,
  type LatecomerRecord,
  type UserProfile,
  type UserRole,
} from '../../types/visioncampus.ts';

interface UsersDeptsProps {
  currentUser: UserProfile;
  users: UserProfile[];
  departments: Department[];
  onRefresh: () => void;
  onUsersChange?: React.Dispatch<React.SetStateAction<UserProfile[]>>;
}

export const UsersDepartmentsModule: React.FC<UsersDeptsProps> = ({
  currentUser,
  users,
  departments,
  onRefresh,
  onUsersChange,
}) => {
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('Vision@2026');
  const isSuperAdmin = currentUser.role === 'super_admin';
  const canManageUsers = currentUser.role === 'super_admin' || currentUser.role === 'campus_admin';
  const [role, setRole] = useState<UserRole>(isSuperAdmin ? 'student' : 'faculty');
  const [department, setDepartment] = useState('CSE');
  const [rollId, setRollId] = useState('');
  const [designation, setDesignation] = useState(isSuperAdmin ? 'B.Tech Semester 5' : 'Assistant Professor');
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [creatingUser, setCreatingUser] = useState(false);
  const [updatingUserId, setUpdatingUserId] = useState<number | null>(null);
  const [creatingDept, setCreatingDept] = useState(false);

  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editDept, setEditDept] = useState('');
  const [editDesignation, setEditDesignation] = useState('');

  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');
  const [deptBuilding, setDeptBuilding] = useState('');

  const filteredUsers = users.filter((u) => {
    const matchRole = roleFilter === 'all' || u.role === roleFilter;
    const q = search.toLowerCase();
    const matchSearch =
      !q ||
      u.name.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.roll_or_emp_id.toLowerCase().includes(q) ||
      u.department.toLowerCase().includes(q);
    return matchRole && matchSearch;
  });

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingUser) return;
    setMsg(null);
    setErrMsg(null);
    setCreatingUser(true);
    try {
      const res = await apiFetch<{ id: number; user?: UserProfile }>('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          name,
          email,
          password,
          role,
          department,
          roll_or_emp_id: rollId || undefined,
          semester_or_designation: designation,
        }),
      });
      if (res.user && onUsersChange) {
        onUsersChange((prev) => [...prev, res.user!]);
      }
      setName('');
      setEmail('');
      setRollId('');
      setMsg('User account created immediately and added to the directory.');
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to create user');
    } finally {
      setCreatingUser(false);
    }
  };

  const handleToggleUserStatus = async (u: UserProfile) => {
    const nextStatus = u.status === 'active' ? 'inactive' : 'active';
    setErrMsg(null);
    setMsg(null);
    setUpdatingUserId(u.id);
    try {
      const res = await apiFetch<{ ok: boolean; user?: UserProfile }>(`/api/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res.user && onUsersChange) {
        onUsersChange((prev) => prev.map((item) => (item.id === u.id ? res.user! : item)));
      }
      setMsg(`${u.name} is now ${nextStatus}.`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to update status');
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleRoleChange = async (u: UserProfile, newRole: UserRole) => {
    setErrMsg(null);
    setMsg(null);
    setUpdatingUserId(u.id);
    try {
      const res = await apiFetch<{ ok: boolean; user?: UserProfile }>(`/api/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ role: newRole }),
      });
      if (res.user && onUsersChange) {
        onUsersChange((prev) => prev.map((item) => (item.id === u.id ? res.user! : item)));
      }
      setMsg(`Updated role for ${u.name} to ${ROLE_LABELS[newRole]}.`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to update user role');
    } finally {
      setUpdatingUserId(null);
    }
  };

  const startEditUser = (u: UserProfile) => {
    setEditingUserId(u.id);
    setEditName(u.name);
    setEditDept(u.department);
    setEditDesignation(u.semester_or_designation);
  };

  const handleSaveUserEdit = async (u: UserProfile) => {
    setErrMsg(null);
    setMsg(null);
    setUpdatingUserId(u.id);
    try {
      const res = await apiFetch<{ ok: boolean; user?: UserProfile }>(`/api/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim() || u.name,
          department: editDept.trim() || u.department,
          semester_or_designation: editDesignation.trim() || u.semester_or_designation,
        }),
      });
      if (res.user && onUsersChange) {
        onUsersChange((prev) => prev.map((item) => (item.id === u.id ? res.user! : item)));
      }
      setEditingUserId(null);
      setMsg(`Saved changes for ${editName.trim() || u.name}.`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to save user changes');
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleAssignHod = async (deptId: number, hodUserId: string) => {
    setErrMsg(null);
    setMsg(null);
    try {
      await apiFetch(`/api/departments/${deptId}/hod`, {
        method: 'PATCH',
        body: JSON.stringify({ hod_user_id: hodUserId ? Number(hodUserId) : null }),
      });
      setMsg('Department HOD assignment updated.');
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to assign HOD');
    }
  };

  const handleCreateDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingDept) return;
    setErrMsg(null);
    setMsg(null);
    setCreatingDept(true);
    try {
      await apiFetch('/api/departments', {
        method: 'POST',
        body: JSON.stringify({ code: deptCode, name: deptName, building: deptBuilding }),
      });
      setDeptCode('');
      setDeptName('');
      setDeptBuilding('');
      setMsg('Academic department added.');
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to add department');
    } finally {
      setCreatingDept(false);
    }
  };

  const hodCandidates = users.filter((u) => u.role === 'hod' || u.role === 'faculty');

  return (
    <div className="space-y-6">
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

      {/* Departments & HOD Assignments */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-blue-200 pb-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Academic Departments &amp; HOD Assignments
            </h2>
            <p className="text-xs text-slate-600">
              {isSuperAdmin ? 'Assign Heads of Department and manage academic blocks.' : 'Department directory overview.'}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                <th className="py-2.5 px-3 font-semibold">Code</th>
                <th className="py-2.5 px-3 font-semibold">Department Name</th>
                <th className="py-2.5 px-3 font-semibold">Building</th>
                <th className="py-2.5 px-3 font-semibold text-right">Students</th>
                <th className="py-2.5 px-3 font-semibold text-right">Faculty</th>
                <th className="py-2.5 px-3 font-semibold">Assigned HOD</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-blue-100">
              {departments.map((d) => (
                <tr key={d.id}>
                  <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">{d.code}</td>
                  <td className="py-2.5 px-3 font-medium text-slate-800">{d.name}</td>
                  <td className="py-2.5 px-3 text-slate-600">{d.building}</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">{d.student_count}</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">{d.faculty_count}</td>
                  <td className="py-2.5 px-3">
                    {isSuperAdmin ? (
                      <select
                        value={d.hod_user_id ?? ''}
                        onChange={(e) => void handleAssignHod(d.id, e.target.value)}
                        className="px-2 py-1 border border-blue-200 rounded text-xs bg-white"
                      >
                        <option value="">Unassigned</option>
                        {hodCandidates.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} ({c.department})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-slate-700">{d.hod_name || 'Unassigned'}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {isSuperAdmin && (
          <form onSubmit={handleCreateDept} className="pt-3 border-t border-blue-200 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <input
              type="text"
              required
              placeholder="Dept Code (e.g. CIVIL)"
              value={deptCode}
              onChange={(e) => setDeptCode(e.target.value)}
              className="px-3 py-2 bg-white border border-blue-200 rounded-lg"
            />
            <input
              type="text"
              required
              placeholder="Department Full Name"
              value={deptName}
              onChange={(e) => setDeptName(e.target.value)}
              className="px-3 py-2 bg-white border border-blue-200 rounded-lg"
            />
            <input
              type="text"
              required
              placeholder="Building / Block"
              value={deptBuilding}
              onChange={(e) => setDeptBuilding(e.target.value)}
              className="px-3 py-2 bg-white border border-blue-200 rounded-lg"
            />
            <button
              type="submit"
              disabled={creatingDept}
              className="px-4 py-2 bg-[#1E3A8A] hover:bg-[#172554] disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
            >
              {creatingDept ? 'Adding...' : 'Add Department'}
            </button>
          </form>
        )}
      </div>

      {/* Create New User Account (Super Admin for Students & Staff; Campus Admin for Staff only) */}
      {canManageUsers && (
        <form onSubmit={handleCreateUser} className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-blue-200 pb-3">
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#1E3A8A]" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                {isSuperAdmin ? 'Create Student / Staff Account & Assign Role' : 'Create Staff Account & Assign Role'}
              </h2>
            </div>
            {!isSuperAdmin && (
              <span className="text-[11px] font-medium text-[#1E3A8A]">
                Student accounts are created exclusively by Super Admin
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <input
              type="text"
              required
              placeholder="Full Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="px-3 py-2 bg-white border border-blue-200 rounded-lg"
            />
            <input
              type="email"
              required
              placeholder="Email Address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="px-3 py-2 bg-white border border-blue-200 rounded-lg"
            />
            <input
              type="password"
              required
              placeholder="Initial Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="px-3 py-2 bg-white border border-blue-200 rounded-lg"
            />
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="px-3 py-2 border border-blue-200 rounded-lg bg-white"
            >
              {(Object.keys(ROLE_LABELS) as UserRole[])
                .filter((r) => isSuperAdmin || r !== 'student')
                .map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
            </select>
            <input
              type="text"
              required
              placeholder="Department (e.g. CSE)"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="px-3 py-2 bg-white border border-blue-200 rounded-lg"
            />
            <input
              type="text"
              placeholder="Roll No / Emp ID"
              value={rollId}
              onChange={(e) => setRollId(e.target.value)}
              className="px-3 py-2 bg-white border border-blue-200 rounded-lg"
            />
            <input
              type="text"
              placeholder="Semester / Designation"
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
              className="px-3 py-2 bg-white border border-blue-200 rounded-lg"
            />
            <button
              type="submit"
              disabled={creatingUser}
              className="px-4 py-2 bg-[#1E3A8A] hover:bg-[#172554] disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
            >
              {creatingUser ? 'Creating...' : 'Create Account'}
            </button>
          </div>
        </form>
      )}

      {/* Directory Table */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Student &amp; Staff Directory ({filteredUsers.length})
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, ID, email..."
              className="px-3 py-1.5 text-xs bg-white border border-blue-200 rounded-lg w-52"
            />
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-blue-200 rounded-lg bg-white"
            >
              <option value="all">All Roles</option>
              {(Object.keys(ROLE_LABELS) as UserRole[]).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                <th className="py-2.5 px-3 font-semibold">Name &amp; Email</th>
                <th className="py-2.5 px-3 font-semibold">ID</th>
                <th className="py-2.5 px-3 font-semibold">Department</th>
                <th className="py-2.5 px-3 font-semibold">Role</th>
                <th className="py-2.5 px-3 font-semibold">Status</th>
                {canManageUsers && <th className="py-2.5 px-3 font-semibold text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-blue-100">
              {filteredUsers.map((u) => {
                const isEditing = editingUserId === u.id;
                const isBusy = updatingUserId === u.id;
                return (
                  <tr key={u.id} className="hover:bg-blue-50/40">
                    <td className="py-2.5 px-3">
                      {isEditing ? (
                        <div className="space-y-1">
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="w-full px-2 py-1 border border-blue-300 rounded bg-white text-xs"
                          />
                          <input
                            type="text"
                            value={editDesignation}
                            onChange={(e) => setEditDesignation(e.target.value)}
                            placeholder="Semester / Designation"
                            className="w-full px-2 py-1 border border-blue-200 rounded bg-white text-[11px]"
                          />
                        </div>
                      ) : (
                        <>
                          <div className="font-medium text-slate-900">{u.name}</div>
                          <div className="text-[11px] font-mono text-slate-500">{u.email}</div>
                        </>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700">{u.roll_or_emp_id}</td>
                    <td className="py-2.5 px-3 text-slate-700">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editDept}
                          onChange={(e) => setEditDept(e.target.value)}
                          className="w-24 px-2 py-1 border border-blue-300 rounded bg-white text-xs"
                        />
                      ) : (
                        u.department
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      {isSuperAdmin && u.id !== currentUser.id ? (
                        <select
                          value={u.role}
                          disabled={isBusy}
                          onChange={(e) => void handleRoleChange(u, e.target.value as UserRole)}
                          className="px-2 py-1 border border-blue-200 rounded bg-white text-xs"
                        >
                          {(Object.keys(ROLE_LABELS) as UserRole[]).map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS[r]}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-slate-700">{ROLE_LABELS[u.role]}</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className={u.status === 'active' ? 'text-emerald-700 font-medium' : 'text-red-600 font-medium'}>
                        {u.status === 'active' ? 'Active' : 'Deactivated'}
                      </span>
                    </td>
                    {canManageUsers && (
                      <td className="py-2.5 px-3 text-right space-x-2 whitespace-nowrap">
                        {!isSuperAdmin && u.role === 'student' ? (
                          <span className="text-[11px] text-slate-400">Super Admin Only</span>
                        ) : isEditing ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSaveUserEdit(u)}
                              className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                            >
                              {isBusy ? 'Saving...' : 'Save'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingUserId(null)}
                              className="text-xs text-slate-500 hover:underline cursor-pointer"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => startEditUser(u)}
                              className="text-xs font-medium text-slate-700 hover:text-[#1E3A8A] hover:underline cursor-pointer"
                            >
                              Edit
                            </button>
                            {u.id !== currentUser.id && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleUserStatus(u)}
                                className="text-xs font-medium text-[#1E3A8A] hover:underline cursor-pointer"
                              >
                                {isBusy ? 'Updating...' : u.status === 'active' ? 'Deactivate' : 'Activate'}
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

interface ReportsAuditProps {
  currentUserRole: UserRole;
  auditLogs: AuditLog[];
  latecomers: LatecomerRecord[];
  gatePasses: GatePass[];
  complaints: Complaint[];
}

export const ReportsAuditModule: React.FC<ReportsAuditProps> = ({
  currentUserRole,
  auditLogs,
  latecomers,
  gatePasses,
  complaints,
}) => {
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [downloadingCleanZip, setDownloadingCleanZip] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const handleDownloadZip = async () => {
    setDownloadingZip(true);
    setExportError(null);
    try {
      await downloadAuthenticatedFile('/api/export/bundle.zip', 'visioncampus_code_and_datasets.zip');
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'ZIP export failed');
    } finally {
      setDownloadingZip(false);
    }
  };

  const handleDownloadCleanZip = async () => {
    setDownloadingCleanZip(true);
    setExportError(null);
    try {
      await downloadAuthenticatedFile('/api/export/clean-workspace.zip', 'visioncampus_clean_source.zip');
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Clean ZIP export failed');
    } finally {
      setDownloadingCleanZip(false);
    }
  };

  return (
    <div className="space-y-6">
      {exportError && (
        <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-lg">
          {exportError}
        </div>
      )}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            College-Wide Reports &amp; Audit Trail
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Export module CSV reports, inspect system logs, or download the clean source code and model training datasets.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 no-print">
          {currentUserRole === 'super_admin' && (
            <>
              <button
                type="button"
                disabled={downloadingCleanZip}
                onClick={() => void handleDownloadCleanZip()}
                className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>{downloadingCleanZip ? 'Preparing Clean ZIP...' : 'Download Clean Project (.zip)'}</span>
              </button>
              <button
                type="button"
                disabled={downloadingZip}
                onClick={() => void handleDownloadZip()}
                className="px-3.5 py-2 bg-[#1E3A8A] hover:bg-[#172554] disabled:opacity-60 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>{downloadingZip ? 'Preparing ZIP...' : 'Download Code & Datasets (.zip)'}</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() =>
              downloadCsv(
                'visioncampus_latecomers_report.csv',
                ['ID', 'Name', 'Role', 'Department', 'Date', 'Arrival', 'Minutes Late', 'ID Held', 'ID Returned', 'Repeat Risk %'],
                latecomers.map((l) => [
                  l.id,
                  l.person_name,
                  l.role_type,
                  l.department,
                  l.date,
                  l.arrival_time,
                  l.minutes_late,
                  l.id_card_collected,
                  l.id_card_returned,
                  l.ml_risk_score ?? '',
                ])
              )
            }
            className="px-3 py-2 bg-white border border-blue-200 hover:bg-blue-50 text-[#1E3A8A] text-xs font-medium rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Latecomers CSV
          </button>
          <button
            type="button"
            onClick={() =>
              downloadCsv(
                'visioncampus_gate_passes_report.csv',
                ['Token', 'Student', 'Dept', 'Type', 'Departure', 'Expected Return', 'Actual Exit', 'Actual Return', 'Status'],
                gatePasses.map((g) => [
                  g.qr_token,
                  g.student_name,
                  g.department,
                  g.pass_type,
                  g.departure_time,
                  g.expected_return,
                  g.actual_exit_time,
                  g.actual_return_time,
                  g.status,
                ])
              )
            }
            className="px-3 py-2 bg-white border border-blue-200 hover:bg-blue-50 text-[#1E3A8A] text-xs font-medium rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Gate Passes CSV
          </button>
          <button
            type="button"
            onClick={() =>
              downloadCsv(
                'visioncampus_complaints_report.csv',
                ['ID', 'Title', 'Category', 'Room', 'Priority', 'Suggested Priority', 'Status', 'Assigned To'],
                complaints.map((c) => [
                  c.id,
                  c.title,
                  c.category,
                  c.location_room,
                  c.priority,
                  c.ml_predicted_priority,
                  c.status,
                  c.assigned_to_name,
                ])
              )
            }
            className="px-3 py-2 bg-white border border-blue-200 hover:bg-blue-50 text-[#1E3A8A] text-xs font-medium rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Complaints CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3 py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-medium rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print Report
          </button>
        </div>
      </div>

      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
        <h3 className="font-display text-sm font-semibold text-slate-900 mb-3">
          System Activity &amp; Security Audit Log ({auditLogs.length})
        </h3>
        <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                <th className="py-2.5 px-3 font-semibold">Timestamp</th>
                <th className="py-2.5 px-3 font-semibold">Actor</th>
                <th className="py-2.5 px-3 font-semibold">Module</th>
                <th className="py-2.5 px-3 font-semibold">Action</th>
                <th className="py-2.5 px-3 font-semibold">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-blue-100">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="py-2 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                    {new Date(log.created_at).toLocaleString()}
                  </td>
                  <td className="py-2 px-3 font-medium text-slate-800">
                    {log.actor_name} <span className="text-slate-400">({log.actor_role})</span>
                  </td>
                  <td className="py-2 px-3 text-slate-700">{log.module}</td>
                  <td className="py-2 px-3 font-mono text-[11px] text-[#1E3A8A]">{log.action}</td>
                  <td className="py-2 px-3 text-slate-600">{log.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

interface SettingsProps {
  settings: AppSettings;
  onSave: (next: AppSettings) => Promise<void>;
}

export const SettingsModule: React.FC<SettingsProps> = ({ settings, onSave }) => {
  const [form, setForm] = useState<AppSettings>(settings);
  const [saved, setSaved] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSave(form);
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  return (
    <form onSubmit={handleSubmit} className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-6 max-w-2xl space-y-5">
      <div>
        <h2 className="font-display text-base font-semibold text-slate-900">
          Application &amp; Geo-Fence Configuration
        </h2>
        <p className="text-xs text-slate-600 mt-0.5">
          Configure campus GPS perimeter coordinates, latecomer cutoff threshold, and automatic complaint priority rules.
        </p>
      </div>

      {saved && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium rounded-lg">
          Settings saved successfully.
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
        <label className="block sm:col-span-2">
          <span className="font-medium text-slate-700">Institution Name</span>
          <input
            type="text"
            value={form.campus_name}
            onChange={(e) => setForm({ ...form, campus_name: e.target.value })}
            className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
          />
        </label>
        <label className="block">
          <span className="font-medium text-slate-700">Campus Gate Latitude</span>
          <input
            type="number"
            step="0.0001"
            value={form.geofence_lat}
            onChange={(e) => setForm({ ...form, geofence_lat: Number(e.target.value) })}
            className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono tabular-nums"
          />
        </label>
        <label className="block">
          <span className="font-medium text-slate-700">Campus Gate Longitude</span>
          <input
            type="number"
            step="0.0001"
            value={form.geofence_lng}
            onChange={(e) => setForm({ ...form, geofence_lng: Number(e.target.value) })}
            className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono tabular-nums"
          />
        </label>
        <label className="block">
          <span className="font-medium text-slate-700">Geo-Fence Radius (meters)</span>
          <input
            type="number"
            min={50}
            max={5000}
            value={form.geofence_radius_m}
            onChange={(e) => setForm({ ...form, geofence_radius_m: Number(e.target.value) })}
            className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono tabular-nums"
          />
        </label>
        <label className="block">
          <span className="font-medium text-slate-700">Latecomer Cutoff Time</span>
          <input
            type="time"
            value={form.latecomer_cutoff_time}
            onChange={(e) => setForm({ ...form, latecomer_cutoff_time: e.target.value })}
            className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono"
          />
        </label>
      </div>

      <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700">
        <input
          type="checkbox"
          checked={form.ml_auto_triage}
          onChange={(e) => setForm({ ...form, ml_auto_triage: e.target.checked })}
          className="rounded border-blue-300"
        />
        <span>Automatically assign priority levels on newly submitted maintenance complaints</span>
      </label>

      <button
        type="submit"
        className="px-4 py-2.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg flex items-center gap-2"
      >
        <Save className="w-4 h-4" />
        <span>Save Application Settings</span>
      </button>
    </form>
  );
};
