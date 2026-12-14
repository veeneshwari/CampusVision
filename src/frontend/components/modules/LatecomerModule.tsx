import React, { useMemo, useState } from 'react';
import { Building2, CalendarX2, Clock, CreditCard, Download, IdCard, PenLine, PlusCircle, ScanLine, Search, ShieldAlert } from 'lucide-react';
import { apiFetch, downloadCsv } from '../../lib/api.ts';
import type { LatecomerRecord, UserProfile } from '../../../types/visioncampus.ts';

interface LatecomerModuleProps {
  currentUser: UserProfile;
  latecomers: LatecomerRecord[];
  usersList: UserProfile[];
  onRefresh: () => void;
}

interface ScanLookupResponse {
  person: {
    id: number;
    name: string;
    email: string;
    role: string;
    department: string;
    roll_or_emp_id: string;
    phone: string;
    semester_or_designation: string;
    attendance_pct: number;
    status: string;
  };
  measured: {
    entry_mode: 'scanned';
    scanned_id_code: string;
    shift: 'Shift 1' | 'Shift 2';
    cutoff_time: string;
    arrival_time: string;
    minutes_late: number;
    monthly_prior_count: number;
    next_monthly_count: number;
    will_trigger_leave: boolean;
  };
}

const SHIFT_CUTOFFS: Record<'Shift 1' | 'Shift 2', { label: string; cutoff: string; defaultArrival: string; minutes: number }> = {
  'Shift 1': { label: 'Shift 1 (08:20 AM)', cutoff: '08:20', defaultArrival: '08:35', minutes: 8 * 60 + 20 },
  'Shift 2': { label: 'Shift 2 (01:00 PM)', cutoff: '13:00', defaultArrival: '13:15', minutes: 13 * 60 },
};

const CORE_DEPARTMENTS = ['CSE', 'ECE', 'MECH', 'MBA'];

function computeMinutesLateForShift(shift: 'Shift 1' | 'Shift 2', arrival: string): number {
  const [hhStr, mmStr] = arrival.split(':');
  const hh = Number(hhStr);
  const mm = Number(mmStr);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return 15;
  const total = hh * 60 + mm;
  const cutoff = SHIFT_CUTOFFS[shift].minutes;
  return Math.max(1, total - cutoff);
}

interface MonthlySummaryItem {
  key: string;
  personName: string;
  department: string;
  roleType: 'student' | 'staff';
  month: string;
  monthlyCount: number;
  shift1Count: number;
  shift2Count: number;
  leaveDaysDeducted: number;
  latestDate: string;
}

export const LatecomerModule: React.FC<LatecomerModuleProps> = ({
  currentUser,
  latecomers,
  usersList,
  onRefresh,
}) => {
  // Top 2-mode toggle: 'scanned' (ID Card Scanned -> Auto-Measured) vs 'manual' (Manual Entry)
  const [entryMode, setEntryMode] = useState<'scanned' | 'manual'>('scanned');
  const [entryFilter, setEntryFilter] = useState<'all' | 'scanned' | 'manual'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'id_held' | 'high_risk' | 'leave_penalty'>('all');
  const [shiftFilter, setShiftFilter] = useState<'all' | 'Shift 1' | 'Shift 2'>('all');
  const [selectedDept, setSelectedDept] = useState<string>('ALL');

  // ID Card Scan Desk state
  const [scanCodeInput, setScanCodeInput] = useState<string>('24CSE1056');
  const [scanResult, setScanResult] = useState<ScanLookupResponse | null>(null);
  const [scanReason, setScanReason] = useState<string>('');
  const [scanIdCollected, setScanIdCollected] = useState<boolean>(true);
  const [scanBusy, setScanBusy] = useState<boolean>(false);

  // Manual Entry form state
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [personName, setPersonName] = useState('');
  const [roleType, setRoleType] = useState<'student' | 'staff'>('student');
  const [department, setDepartment] = useState(
    currentUser.department === 'Administration' || currentUser.department === 'Campus Security' ? 'CSE' : currentUser.department
  );
  const [shift, setShift] = useState<'Shift 1' | 'Shift 2'>('Shift 1');
  const [arrivalTime, setArrivalTime] = useState('08:35');
  const [minutesLate, setMinutesLate] = useState(15);
  const [idCollected, setIdCollected] = useState(true);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<{ text: string; tone: 'emerald' | 'amber' | 'red' } | null>(null);

  // Super Admin, Campus Admin, and Security can mark/log latecomers and manage ID card holds
  const canLog = ['super_admin', 'campus_admin', 'security'].includes(currentUser.role);
  const isDeptScopedStaff = currentUser.role === 'hod' || currentUser.role === 'faculty';
  const canSplitDepartments = ['super_admin', 'campus_admin', 'security'].includes(currentUser.role);
  const isSuperAdmin = currentUser.role === 'super_admin';

  const scannedCount = useMemo(
    () => latecomers.filter((l) => l.entry_mode === 'scanned').length,
    [latecomers]
  );
  const manualCount = useMemo(
    () => latecomers.filter((l) => l.entry_mode !== 'scanned').length,
    [latecomers]
  );

  const quickScanMembers = useMemo(() => {
    const preferredIds = ['24CSE1056', '24ECE2015', '24CSE1018', '24CSE1042'];
    const matched = preferredIds
      .map((code) => usersList.find((u) => u.roll_or_emp_id === code))
      .filter((u): u is UserProfile => Boolean(u));
    if (matched.length > 0) return matched;
    return usersList.filter((u) => u.role === 'student').slice(0, 4);
  }, [usersList]);

  const departmentList = useMemo(() => {
    const set = new Set<string>(CORE_DEPARTMENTS);
    for (const l of latecomers) {
      if (l.department) set.add(l.department);
    }
    return Array.from(set);
  }, [latecomers]);

  const deptBreakdown = useMemo(() => {
    return departmentList.map((dept) => {
      const rows = latecomers.filter((l) => l.department === dept);
      const shift1 = rows.filter((r) => (r.shift || 'Shift 1') === 'Shift 1').length;
      const shift2 = rows.filter((r) => r.shift === 'Shift 2').length;
      const scanned = rows.filter((r) => r.entry_mode === 'scanned').length;
      const manual = rows.length - scanned;
      const penalizedPeople = new Set(
        rows
          .filter((r) => r.role_type !== 'staff' && (r.leave_penalty_applied === 1 || (r.monthly_late_count ?? 0) >= 6))
          .map((r) => `${r.person_name.toLowerCase()}|${String(r.date).slice(0, 7)}`)
      ).size;
      return {
        dept,
        total: rows.length,
        shift1,
        shift2,
        scanned,
        manual,
        penalizedPeople,
      };
    });
  }, [departmentList, latecomers]);

  const monthlyLeaveRegister = useMemo<MonthlySummaryItem[]>(() => {
    const map = new Map<string, MonthlySummaryItem & { rowCount: number }>();
    for (const l of latecomers) {
      const month = String(l.date || '').slice(0, 7);
      const personIdKey = l.user_id ? `u:${l.user_id}` : `n:${l.person_name.trim().toLowerCase()}`;
      const key = `${personIdKey}|${month}`;
      const existing = map.get(key);
      const recordShift = l.shift === 'Shift 2' ? 'Shift 2' : 'Shift 1';
      if (existing) {
        existing.rowCount += 1;
        existing.monthlyCount = Math.max(existing.rowCount, l.monthly_late_count ?? existing.monthlyCount);
        if (recordShift === 'Shift 1') existing.shift1Count += 1;
        else existing.shift2Count += 1;
        existing.leaveDaysDeducted = existing.roleType === 'student' ? Math.floor(existing.monthlyCount / 6) : 0;
        if (l.date > existing.latestDate) existing.latestDate = l.date;
      } else {
        const count = Math.max(1, l.monthly_late_count ?? 1);
        const rType = l.role_type === 'staff' ? 'staff' : 'student';
        map.set(key, {
          key,
          personName: l.person_name,
          department: l.department,
          roleType: rType,
          month,
          rowCount: 1,
          monthlyCount: count,
          shift1Count: recordShift === 'Shift 1' ? 1 : 0,
          shift2Count: recordShift === 'Shift 2' ? 1 : 0,
          leaveDaysDeducted: rType === 'student' ? Math.floor(count / 6) : 0,
          latestDate: l.date,
        });
      }
    }
    return Array.from(map.values())
      .filter((item) => item.roleType === 'student')
      .sort((a, b) => b.monthlyCount - a.monthlyCount || b.latestDate.localeCompare(a.latestDate));
  }, [latecomers]);

  const filtered = useMemo(() => {
    return latecomers.filter((l) => {
      if (canSplitDepartments && selectedDept !== 'ALL' && l.department !== selectedDept) return false;
      const mode = l.entry_mode === 'scanned' ? 'scanned' : 'manual';
      if (entryFilter !== 'all' && mode !== entryFilter) return false;
      const recordShift = l.shift === 'Shift 2' ? 'Shift 2' : 'Shift 1';
      if (shiftFilter !== 'all' && recordShift !== shiftFilter) return false;
      if (statusFilter === 'id_held') return l.id_card_collected === 1 && l.id_card_returned === 0;
      if (statusFilter === 'high_risk') return (l.ml_risk_score ?? 0) >= 60 || l.repeat_count >= 3;
      if (statusFilter === 'leave_penalty') {
        return l.role_type !== 'staff' && (l.leave_penalty_applied === 1 || (l.monthly_late_count ?? 0) >= 6);
      }
      return true;
    });
  }, [canSplitDepartments, entryFilter, latecomers, selectedDept, shiftFilter, statusFilter]);

  const totalLeaveStudents = monthlyLeaveRegister.filter((m) => m.leaveDaysDeducted >= 1).length;
  const warningStudents = monthlyLeaveRegister.filter((m) => m.monthlyCount === 5).length;

  const handleSelectDirectoryPerson = (uid: string) => {
    setSelectedUserId(uid);
    const match = usersList.find((u) => String(u.id) === uid);
    if (match) {
      setPersonName(match.name);
      setDepartment(match.department);
      setRoleType(match.role === 'student' ? 'student' : 'staff');
    }
  };

  const handleShiftChange = (nextShift: 'Shift 1' | 'Shift 2') => {
    setShift(nextShift);
    const defaultTime = SHIFT_CUTOFFS[nextShift].defaultArrival;
    setArrivalTime(defaultTime);
    setMinutesLate(computeMinutesLateForShift(nextShift, defaultTime));
  };

  const handleArrivalTimeChange = (nextTime: string) => {
    setArrivalTime(nextTime);
    setMinutesLate(computeMinutesLateForShift(shift, nextTime));
  };

  const handleScanLookup = async (overrideCode?: string) => {
    const code = (overrideCode ?? scanCodeInput).trim();
    if (!code) {
      setMsg({ tone: 'amber', text: 'Enter or scan a Student/Staff College ID card first.' });
      return;
    }
    setScanBusy(true);
    setMsg(null);
    try {
      const data = await apiFetch<ScanLookupResponse>(`/api/latecomers/scan-lookup/${encodeURIComponent(code)}`);
      setScanResult(data);
    } catch (err) {
      setScanResult(null);
      setMsg({
        tone: 'red',
        text: err instanceof Error ? err.message : 'ID card lookup failed',
      });
    } finally {
      setScanBusy(false);
    }
  };

  const submitScannedRecord = async (lookup: ScanLookupResponse) => {
    setSubmitting(true);
    setMsg(null);
    try {
      const res = await apiFetch<{
        id: number;
        entry_mode: 'scanned' | 'manual';
        scanned_id_code: string | null;
        person_name: string;
        shift: string;
        arrival_time: string;
        minutes_late: number;
        monthly_late_count: number;
        leave_penalty_applied: number;
        leave_days_deducted: number;
        triggered_new_leave: boolean;
      }>('/api/latecomers', {
        method: 'POST',
        body: JSON.stringify({
          entry_mode: 'scanned',
          scanned_id_code: lookup.person.roll_or_emp_id,
          user_id: lookup.person.id,
          person_name: lookup.person.name,
          role_type: lookup.person.role === 'student' ? 'student' : 'staff',
          department: lookup.person.department,
          shift: lookup.measured.shift,
          arrival_time: lookup.measured.arrival_time,
          minutes_late: lookup.measured.minutes_late,
          id_card_collected: scanIdCollected,
          reason:
            scanReason.trim() ||
            `ID Card Scanned (${lookup.person.roll_or_emp_id}) · Auto-measured ${lookup.measured.minutes_late}m late (${lookup.measured.shift})`,
          date: new Date().toISOString().slice(0, 10),
        }),
      });
      setScanReason('');
      if (res.triggered_new_leave) {
        setMsg({
          tone: 'red',
          text: `ID Scanned (${lookup.person.roll_or_emp_id}) · Auto-measured at ${res.arrival_time} (+${res.minutes_late}m). Monthly late #${res.monthly_late_count} triggered 1-Day Leave and notified Super Admin.`,
        });
      } else if (res.monthly_late_count === 5 && lookup.person.role === 'student') {
        setMsg({
          tone: 'amber',
          text: `ID Scanned (${lookup.person.roll_or_emp_id}) · Auto-measured at ${res.arrival_time} (+${res.minutes_late}m). Monthly late #5/5 — Final warning issued.`,
        });
      } else {
        setMsg({
          tone: 'emerald',
          text: `ID Scanned (${lookup.person.roll_or_emp_id}) · Auto-measured ${res.shift} arrival at ${res.arrival_time} (+${res.minutes_late}m late). Monthly count: ${res.monthly_late_count}.`,
        });
      }
      onRefresh();
    } catch (err) {
      setMsg({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Failed to log scanned ID card',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogManualLatecomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setMsg(null);
    try {
      const res = await apiFetch<{
        id: number;
        monthly_late_count: number;
        leave_penalty_applied: number;
        leave_days_deducted: number;
        triggered_new_leave: boolean;
      }>('/api/latecomers', {
        method: 'POST',
        body: JSON.stringify({
          entry_mode: 'manual',
          user_id: selectedUserId ? Number(selectedUserId) : null,
          person_name: personName,
          role_type: roleType,
          department,
          shift,
          arrival_time: arrivalTime,
          minutes_late: minutesLate,
          id_card_collected: idCollected,
          reason: reason || `Manual Entry · Late arrival (${shift} · cutoff ${SHIFT_CUTOFFS[shift].cutoff})`,
          date: new Date().toISOString().slice(0, 10),
        }),
      });
      setPersonName('');
      setSelectedUserId('');
      setReason('');
      if (res.triggered_new_leave) {
        setMsg({
          tone: 'red',
          text: `Manual Entry logged (${shift}). Monthly late #${res.monthly_late_count}: 6th-day repeat rule triggered — 1 Day Leave automatically applied (${res.leave_days_deducted} day total) and Super Admin notified.`,
        });
      } else if (res.monthly_late_count === 5 && roleType === 'student') {
        setMsg({
          tone: 'amber',
          text: `Manual Entry logged (${shift}). Monthly late #5/5 — Final warning issued; next repeat in this month applies 1 Day Leave.`,
        });
      } else {
        setMsg({
          tone: 'emerald',
          text: `Manual Entry logged for ${shift} (cutoff ${SHIFT_CUTOFFS[shift].cutoff}). Monthly count: ${res.monthly_late_count}.`,
        });
      }
      onRefresh();
    } catch (err) {
      setMsg({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Failed to log latecomer',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCollectId = async (id: number) => {
    await apiFetch(`/api/latecomers/${id}/collect-id`, { method: 'PATCH' });
    onRefresh();
  };

  const handleReturnId = async (id: number) => {
    await apiFetch(`/api/latecomers/${id}/return-id`, { method: 'PATCH' });
    onRefresh();
  };

  return (
    <div className="space-y-6">
      {/* Top 2-Type Selector & Entry Measurement Overview */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">
              Latecomer Capture Type · Scanned (Auto-Measured) vs Manual Entry
            </p>
            <p className="text-xs text-slate-600 mt-0.5">
              Select <span className="font-semibold text-slate-900">ID Card Scanned</span> for automatic arrival time, shift &amp; delay measurement, or <span className="font-semibold text-slate-900">Manual Entry</span> to log details manually.
            </p>
          </div>

          {/* Top 2-Type Selector */}
          <div className="flex flex-wrap items-center gap-2">
            {canLog && (
              <div className="flex items-center gap-1 p-1 bg-white border border-blue-200 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setEntryMode('scanned');
                    setMsg(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    entryMode === 'scanned'
                      ? 'bg-[#1E3A8A] text-white shadow-sm'
                      : 'text-slate-700 hover:text-[#1E3A8A]'
                  }`}
                >
                  <ScanLine className="w-3.5 h-3.5" />
                  <span>ID Card Scanned (Auto)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEntryMode('manual');
                    setMsg(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    entryMode === 'manual'
                      ? 'bg-[#1E3A8A] text-white shadow-sm'
                      : 'text-slate-700 hover:text-[#1E3A8A]'
                  }`}
                >
                  <PenLine className="w-3.5 h-3.5" />
                  <span>Manual Entry</span>
                </button>
              </div>
            )}

            {/* Dashboard Filter Toggle for Entry Source (All Roles) */}
            <div className="flex items-center gap-1 p-1 bg-white border border-blue-200 rounded-lg">
              {[
                { id: 'all', label: `All Logs (${latecomers.length})` },
                { id: 'scanned', label: `ID Scanned (${scannedCount})` },
                { id: 'manual', label: `Manual Entry (${manualCount})` },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setEntryFilter(opt.id as 'all' | 'scanned' | 'manual')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    entryFilter === opt.id
                      ? 'bg-[#1E3A8A] text-white shadow-sm'
                      : 'text-slate-600 hover:text-[#1E3A8A]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Shift Cutoff, Measurement Split & Policy Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">ID Scanned vs Manual</p>
          <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {scannedCount} Scanned · {manualCount} Manual
          </p>
          <p className="mt-0.5 text-xs text-slate-600">Auto-measured ID scans vs manual desk logs</p>
        </div>
        <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Shift Cutoffs</p>
          <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">08:20 AM · 01:00 PM</p>
          <p className="mt-0.5 text-xs text-slate-600">Shift 1 (08:20) &amp; Shift 2 (13:00) auto-thresholds</p>
        </div>
        <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Monthly Rule</p>
          <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">5 Days &rarr; 6th = 1d Leave</p>
          <p className="mt-0.5 text-xs text-slate-600">6th repeat in a month = 1 day leave</p>
        </div>
        <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">
            {isDeptScopedStaff ? 'Department Scope' : 'Leave Penalties (Active)'}
          </p>
          <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {isDeptScopedStaff ? currentUser.department : `${totalLeaveStudents} Student${totalLeaveStudents === 1 ? '' : 's'}`}
          </p>
          <p className="mt-0.5 text-xs text-slate-600">
            {isDeptScopedStaff
              ? `${currentUser.role === 'hod' ? 'HOD' : 'Faculty'} view restricted to ${currentUser.department}`
              : `${warningStudents} at 5/5 final monthly warning`}
          </p>
        </div>
      </div>

      {msg && (
        <div
          className={`p-3 border text-xs font-medium rounded-lg ${
            msg.tone === 'red'
              ? 'bg-red-50 border-red-200 text-red-800'
              : msg.tone === 'amber'
              ? 'bg-amber-50 border-amber-200 text-amber-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* Strict Marking Desk: Super Admin & Security ONLY */}
      {canLog ? (
        entryMode === 'scanned' ? (
          <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-blue-200 pb-3">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-[#1E3A8A]" />
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    ID Card Scanned Desk (Automatic Shift &amp; Delay Measurement)
                  </h2>
                  <p className="text-xs text-slate-600">
                    Scan student/staff ID card to reflect Name, Dept, Shift (08:20 / 13:00), live Arrival Time &amp; Minutes Late automatically.
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-medium text-[#1E3A8A] bg-white border border-blue-200 px-2.5 py-1 rounded-md whitespace-nowrap">
                Mode: ID Card Scanned ·{' '}
                {currentUser.role === 'super_admin'
                  ? 'Super Admin'
                  : currentUser.role === 'campus_admin'
                  ? 'Campus Admin'
                  : 'Campus Security'}
              </span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 text-xs">
              <input
                type="text"
                value={scanCodeInput}
                onChange={(e) => setScanCodeInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleScanLookup();
                  }
                }}
                placeholder="Scan or enter College ID (e.g. 24CSE1056, 24ECE2015, 24CSE1018)"
                className="flex-1 px-3 py-2 bg-white border border-blue-200 rounded-lg font-mono text-slate-900"
              />
              <button
                type="button"
                disabled={scanBusy}
                onClick={() => void handleScanLookup()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Search className="w-3.5 h-3.5" />
                <span>{scanBusy ? 'Scanning...' : 'Scan ID (Auto-Measure)'}</span>
              </button>
            </div>

            {quickScanMembers.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-[11px] text-slate-500">Quick IDs:</span>
                {quickScanMembers.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => {
                      setScanCodeInput(u.roll_or_emp_id);
                      void handleScanLookup(u.roll_or_emp_id);
                    }}
                    className="px-2.5 py-1 bg-white border border-blue-200 hover:border-[#1E3A8A] rounded-md text-[11px] font-mono text-slate-700 cursor-pointer"
                  >
                    {u.roll_or_emp_id} · {u.name.split(' ')[0]}
                  </button>
                ))}
              </div>
            )}

            {scanResult ? (
              <div className="bg-white border border-blue-200 rounded-lg p-4 space-y-3 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div>
                    <div className="text-sm font-bold text-slate-900">
                      {scanResult.person.name}{' '}
                      <span className="font-mono text-[#1E3A8A]">({scanResult.person.roll_or_emp_id})</span>
                    </div>
                    <div className="text-slate-600 mt-0.5">
                      {scanResult.person.department} · {scanResult.person.semester_or_designation} ·{' '}
                      {scanResult.person.role === 'student' ? 'Student' : 'Staff'}
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-50 border border-blue-200 text-[#1E3A8A] font-semibold rounded">
                    <ScanLine className="w-3.5 h-3.5" />
                    ID Card Reflected · Auto-Measured
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="bg-blue-50/60 border border-blue-100 rounded-md p-2.5">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Auto Shift</div>
                    <div className="font-mono font-bold text-slate-900 mt-0.5">
                      {scanResult.measured.shift} ({scanResult.measured.cutoff_time})
                    </div>
                  </div>
                  <div className="bg-blue-50/60 border border-blue-100 rounded-md p-2.5">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Live Scan Time</div>
                    <div className="font-mono font-bold text-slate-900 mt-0.5 tabular-nums">
                      {scanResult.measured.arrival_time}
                    </div>
                  </div>
                  <div className="bg-blue-50/60 border border-blue-100 rounded-md p-2.5">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Auto Delay</div>
                    <div className="font-mono font-bold text-red-700 mt-0.5 tabular-nums">
                      +{scanResult.measured.minutes_late} min late
                    </div>
                  </div>
                  <div className="bg-blue-50/60 border border-blue-100 rounded-md p-2.5">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Monthly Count</div>
                    <div className="font-mono font-bold text-slate-900 mt-0.5 tabular-nums">
                      #{scanResult.measured.next_monthly_count}
                      {scanResult.measured.will_trigger_leave ? ' (1d Leave!)' : ''}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
                  <input
                    type="text"
                    value={scanReason}
                    onChange={(e) => setScanReason(e.target.value)}
                    placeholder="Optional remark (auto-filled with ID Scan telemetry if left blank)"
                    className="flex-1 px-3 py-2 bg-white border border-blue-200 rounded-lg"
                  />
                  <label className="flex items-center gap-2 text-slate-700 font-medium whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={scanIdCollected}
                      onChange={(e) => setScanIdCollected(e.target.checked)}
                      className="rounded border-blue-300"
                    />
                    <span>Hold Campus ID Card</span>
                  </label>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void submitScannedRecord(scanResult)}
                    className="px-4 py-2 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    {submitting ? 'Logging...' : 'Confirm Auto-Measured Entry'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="bg-white border border-dashed border-blue-200 rounded-lg px-4 py-3 text-xs text-slate-600">
                Scan any College ID above (e.g. <span className="font-mono font-semibold text-slate-800">24CSE1056</span>) or click a Quick ID chip to auto-measure Shift, Arrival Time, Minutes Late, and Monthly Leave status.
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleLogManualLatecomer} className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-blue-200 pb-3">
              <div className="flex items-center gap-2">
                <PlusCircle className="w-4 h-4 text-[#1E3A8A]" />
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Manual Latecomer Entry &amp; ID Card Hold
                </h2>
              </div>
              <span className="text-[11px] font-medium text-[#1E3A8A] bg-white border border-blue-200 px-2.5 py-1 rounded-md">
                Mode: Manual Entry ·{' '}
                {currentUser.role === 'super_admin'
                  ? 'Super Admin'
                  : currentUser.role === 'campus_admin'
                  ? 'Campus Admin'
                  : 'Campus Security'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <label className="block">
                <span className="text-slate-700">Select From Directory</span>
                <select
                  value={selectedUserId}
                  onChange={(e) => handleSelectDirectoryPerson(e.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-blue-200 rounded-lg bg-white"
                >
                  <option value="">Manual entry...</option>
                  {usersList.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.roll_or_emp_id} · {u.department})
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
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-slate-700">Department</span>
                  <select
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="mt-1 w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg"
                  >
                    {departmentList.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-slate-700">Category</span>
                  <select
                    value={roleType}
                    onChange={(e) => setRoleType(e.target.value === 'staff' ? 'staff' : 'student')}
                    className="mt-1 w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg"
                  >
                    <option value="student">Student</option>
                    <option value="staff">Staff</option>
                  </select>
                </label>
              </div>
              <label className="block">
                <span className="text-slate-700">Shift Session</span>
                <select
                  value={shift}
                  onChange={(e) => handleShiftChange(e.target.value === 'Shift 2' ? 'Shift 2' : 'Shift 1')}
                  className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg font-medium text-slate-900"
                >
                  <option value="Shift 1">Shift 1 · Cutoff 08:20 AM</option>
                  <option value="Shift 2">Shift 2 · Cutoff 01:00 PM (13:00)</option>
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-slate-700">Arrival Time</span>
                  <input
                    type="time"
                    required
                    value={arrivalTime}
                    onChange={(e) => handleArrivalTimeChange(e.target.value)}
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
                  placeholder="Transit delay, medical, traffic, etc."
                  className="mt-1 w-full px-3 py-2 bg-white border border-blue-200 rounded-lg"
                />
              </label>
              <div className="flex flex-col justify-end gap-2">
                <label className="flex items-center gap-2 text-slate-700 font-medium">
                  <input
                    type="checkbox"
                    checked={idCollected}
                    onChange={(e) => setIdCollected(e.target.checked)}
                    className="rounded border-blue-300"
                  />
                  <span>Collect Campus ID Card</span>
                </label>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2 px-4 bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  {submitting ? 'Logging...' : 'Save Manual Entry'}
                </button>
              </div>
            </div>
          </form>
        )
      ) : (
        <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-slate-700">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#1E3A8A] shrink-0" />
            <span>
              {isDeptScopedStaff
                ? `Read-only department tracking for ${currentUser.department}. Showing both ID Scanned (auto-measured) and Manual Entry records.`
                : 'Read-only tracking workspace. Showing both ID Scanned (auto-measured) and Manual Entry records.'}
            </span>
          </div>
        </div>
      )}

      {/* Department-Wise Split Breakdown for Super Admin, Campus Admin, Security */}
      {canSplitDepartments && (
        <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#1E3A8A]" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                Department-Wise Latecomer Split
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-blue-200 rounded-lg">
              <button
                type="button"
                onClick={() => setSelectedDept('ALL')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  selectedDept === 'ALL' ? 'bg-[#1E3A8A] text-white' : 'text-slate-600 hover:text-[#1E3A8A]'
                }`}
              >
                All Depts ({latecomers.length})
              </button>
              {departmentList.map((dept) => {
                const count = latecomers.filter((l) => l.department === dept).length;
                return (
                  <button
                    key={dept}
                    type="button"
                    onClick={() => setSelectedDept(dept)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      selectedDept === dept ? 'bg-[#1E3A8A] text-white' : 'text-slate-600 hover:text-[#1E3A8A]'
                    }`}
                  >
                    {dept} ({count})
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {deptBreakdown.map((item) => {
              const active = selectedDept === item.dept;
              return (
                <button
                  key={item.dept}
                  type="button"
                  onClick={() => setSelectedDept(active ? 'ALL' : item.dept)}
                  className={`text-left rounded-lg border p-3.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1E3A8A] text-white border-[#1E3A8A]'
                      : 'bg-white text-slate-900 border-blue-200 hover:border-[#1E3A8A]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className={`font-display text-sm font-bold ${active ? 'text-white' : 'text-[#1E3A8A]'}`}>
                      {item.dept}
                    </span>
                    <span className={`font-mono text-lg font-bold tabular-nums ${active ? 'text-white' : 'text-slate-900'}`}>
                      {item.total}
                    </span>
                  </div>
                  <div className={`mt-2 grid grid-cols-2 gap-1 text-[11px] font-mono tabular-nums ${active ? 'text-blue-100' : 'text-slate-600'}`}>
                    <span>Scanned: {item.scanned}</span>
                    <span>Manual: {item.manual}</span>
                    <span>S1: {item.shift1} · S2: {item.shift2}</span>
                    <span>Leave: {item.penalizedPeople}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Monthly 5-Day Limit -> 6th-Day 1-Day Leave Penalty Monitor */}
      {(isSuperAdmin || canSplitDepartments || isDeptScopedStaff) && monthlyLeaveRegister.length > 0 && (
        <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-center gap-2">
              <CalendarX2 className="w-4 h-4 text-[#1E3A8A]" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                {isSuperAdmin
                  ? 'Super Admin Monthly Leave Penalty Monitor (6th Late = 1-Day Leave)'
                  : 'Monthly Student Repeat Tracker (5 Days Free · 6th Day = 1-Day Leave)'}
              </h2>
            </div>
            <span className="text-xs font-mono text-slate-600 tabular-nums">
              {totalLeaveStudents} Leave Applied · {warningStudents} At 5/5 Limit
            </span>
          </div>

          <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                  <th className="py-2.5 px-3 font-semibold">Student</th>
                  <th className="py-2.5 px-3 font-semibold">Dept</th>
                  <th className="py-2.5 px-3 font-semibold">Month</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Monthly Lates</th>
                  <th className="py-2.5 px-3 font-semibold">Shift Split</th>
                  <th className="py-2.5 px-3 font-semibold">Leave Action Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-blue-100">
                {monthlyLeaveRegister
                  .filter((m) => !canSplitDepartments || selectedDept === 'ALL' || m.department === selectedDept)
                  .slice(0, 12)
                  .map((m) => (
                    <tr key={m.key} className="hover:bg-blue-50/40">
                      <td className="py-2.5 px-3 font-medium text-slate-900">{m.personName}</td>
                      <td className="py-2.5 px-3 text-slate-700">{m.department}</td>
                      <td className="py-2.5 px-3 font-mono text-slate-600">{m.month}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                        {m.monthlyCount} / 5
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600">
                        S1: {m.shift1Count} · S2: {m.shift2Count}
                      </td>
                      <td className="py-2.5 px-3">
                        {m.leaveDaysDeducted >= 1 ? (
                          <span className="inline-block px-2 py-0.5 bg-red-50 border border-red-200 text-red-700 font-semibold rounded">
                            {m.leaveDaysDeducted} Day Leave Deducted ({m.monthlyCount}th Repeat)
                          </span>
                        ) : m.monthlyCount === 5 ? (
                          <span className="inline-block px-2 py-0.5 bg-amber-50 border border-amber-200 text-amber-800 font-semibold rounded">
                            5/5 Final Warning (Next = 1d Leave)
                          </span>
                        ) : (
                          <span className="text-slate-600 font-medium">
                            Within Limit ({5 - m.monthlyCount} remaining)
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Records Table */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#1E3A8A]" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Latecomer &amp; Repeat Risk Register ({filtered.length})
              {canSplitDepartments && selectedDept !== 'ALL' ? ` · ${selectedDept}` : ''}
              {isDeptScopedStaff ? ` · ${currentUser.department} Department` : ''}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Shift Filter */}
            <div className="flex items-center gap-1 p-1 bg-white border border-blue-200 rounded-lg">
              {[
                { id: 'all', label: 'All Shifts' },
                { id: 'Shift 1', label: 'Shift 1 (08:20)' },
                { id: 'Shift 2', label: 'Shift 2 (13:00)' },
              ].map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setShiftFilter(s.id as 'all' | 'Shift 1' | 'Shift 2')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    shiftFilter === s.id ? 'bg-[#1E3A8A] text-white shadow-sm' : 'text-slate-600 hover:text-[#1E3A8A]'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {/* Status Filter */}
            <div className="flex items-center gap-1 p-1 bg-white border border-blue-200 rounded-lg">
              {[
                { id: 'all', label: 'All' },
                { id: 'id_held', label: 'ID Held' },
                { id: 'high_risk', label: 'High Risk' },
                { id: 'leave_penalty', label: '1d Leave (6+)' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setStatusFilter(t.id as 'all' | 'id_held' | 'high_risk' | 'leave_penalty')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    statusFilter === t.id ? 'bg-[#1E3A8A] text-white shadow-sm' : 'text-slate-600 hover:text-[#1E3A8A]'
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
                  ['Date', 'Name', 'Role', 'Dept', 'Entry Mode', 'Scanned ID', 'Shift', 'Arrival', 'Minutes Late', 'Monthly Count', 'Leave Status', 'ID Status', 'Repeat Risk %'],
                  filtered.map((l) => {
                    const mCount = l.monthly_late_count ?? l.repeat_count;
                    const leaveStatus =
                      l.role_type !== 'staff' && (l.leave_penalty_applied === 1 || mCount >= 6)
                        ? `${Math.max(1, l.leave_days_deducted ?? Math.floor(mCount / 6))} Day Leave`
                        : l.role_type !== 'staff' && mCount === 5
                        ? '5/5 Warning'
                        : 'Normal';
                    return [
                      l.date,
                      l.person_name,
                      l.role_type,
                      l.department,
                      l.entry_mode === 'scanned' ? 'ID Card Scanned' : 'Manual Entry',
                      l.scanned_id_code || l.roll_or_emp_id || '',
                      l.shift || 'Shift 1',
                      l.arrival_time,
                      l.minutes_late,
                      mCount,
                      leaveStatus,
                      l.id_card_returned ? 'Returned' : l.id_card_collected ? 'Held' : 'None',
                      l.ml_risk_score ?? '',
                    ];
                  })
                )
              }
              className="px-3 py-1.5 bg-white border border-blue-200 hover:bg-blue-50 text-[#1E3A8A] text-xs font-medium rounded-lg flex items-center gap-1.5 cursor-pointer"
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
                <th className="py-2.5 px-3 font-semibold">Entry Source</th>
                <th className="py-2.5 px-3 font-semibold">Shift</th>
                <th className="py-2.5 px-3 font-semibold">Arrival</th>
                <th className="py-2.5 px-3 font-semibold text-right">Monthly</th>
                <th className="py-2.5 px-3 font-semibold">Leave Penalty</th>
                <th className="py-2.5 px-3 font-semibold">ID Card</th>
                <th className="py-2.5 px-3 font-semibold text-right">Risk</th>
                {canLog && <th className="py-2.5 px-3 font-semibold text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-blue-100">
              {filtered.map((l) => {
                const recordShift = l.shift === 'Shift 2' ? 'Shift 2' : 'Shift 1';
                const monthlyCount = l.monthly_late_count ?? l.repeat_count;
                const isStudent = l.role_type !== 'staff';
                const leaveDays = isStudent ? Math.floor(monthlyCount / 6) : 0;
                const isScanned = l.entry_mode === 'scanned';
                return (
                  <tr key={l.id} className="hover:bg-blue-50/40">
                    <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">{l.date}</td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-900">
                        {l.person_name}{' '}
                        <span className="text-[10px] uppercase tracking-wide text-slate-500">({l.role_type})</span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate max-w-xs">{l.reason}</div>
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-700">{l.department}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {isScanned ? (
                        <div className="inline-flex flex-col">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-blue-50 border border-blue-200 text-[#1E3A8A] font-semibold rounded">
                            <ScanLine className="w-3 h-3" />
                            <span>ID Scanned</span>
                          </span>
                          <span className="text-[10px] font-mono text-slate-500 mt-0.5">
                            {l.scanned_id_code || l.roll_or_emp_id || 'Auto-Measured'}
                          </span>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-100 border border-slate-200 text-slate-700 font-medium rounded">
                          <PenLine className="w-3 h-3" />
                          <span>Manual Entry</span>
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono whitespace-nowrap text-slate-700">
                      {recordShift} ({recordShift === 'Shift 2' ? '13:00' : '08:20'})
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {l.arrival_time} (+{l.minutes_late}m)
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-800">
                      {monthlyCount}x
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {!isStudent ? (
                        <span className="text-slate-500">Staff Record</span>
                      ) : leaveDays >= 1 ? (
                        <span className="px-2 py-0.5 bg-red-50 border border-red-200 text-red-700 font-semibold rounded">
                          {leaveDays}d Leave (6th+)
                        </span>
                      ) : monthlyCount === 5 ? (
                        <span className="px-2 py-0.5 bg-amber-50 border border-amber-200 text-amber-800 font-semibold rounded">
                          5/5 Warning
                        </span>
                      ) : (
                        <span className="text-slate-600">{monthlyCount}/5</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {l.id_card_collected === 0 ? (
                        <span className="text-slate-500">Not Collected</span>
                      ) : l.id_card_returned === 1 ? (
                        <span className="text-emerald-700 font-medium">Returned</span>
                      ) : (
                        <span className="text-amber-700 font-semibold">Held at Gate</span>
                      )}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                        l.ml_risk_tier === 'High'
                          ? 'text-red-600'
                          : l.ml_risk_tier === 'Moderate'
                          ? 'text-amber-600'
                          : 'text-emerald-700'
                      }`}
                    >
                      {l.ml_risk_score?.toFixed(1)}% · {l.ml_risk_tier}
                    </td>
                    {canLog && (
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {l.id_card_collected === 0 ? (
                          <button
                            type="button"
                            onClick={() => void handleCollectId(l.id)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:underline cursor-pointer"
                          >
                            <IdCard className="w-3.5 h-3.5" />
                            <span>Hold ID</span>
                          </button>
                        ) : l.id_card_returned === 0 ? (
                          <button
                            type="button"
                            onClick={() => void handleReturnId(l.id)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A8A] hover:underline cursor-pointer"
                          >
                            <IdCard className="w-3.5 h-3.5" />
                            <span>Return ID</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">Cleared</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={canLog ? 11 : 10} className="py-6 text-center text-slate-500">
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
