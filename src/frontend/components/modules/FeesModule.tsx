import React, { useMemo, useState } from 'react';
import { CreditCard, PlusCircle, Printer, Receipt } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type { FeeRecord, UserProfile } from '../../../types/visioncampus.ts';

interface FeesModuleProps {
  currentUser: UserProfile;
  fees: FeeRecord[];
  usersList: UserProfile[];
  onRefresh: () => void;
}

export const FeesModule: React.FC<FeesModuleProps> = ({
  currentUser,
  fees,
  usersList,
  onRefresh,
}) => {
  const isAdmin = currentUser.role === 'super_admin' || currentUser.role === 'campus_admin';
  const canPay = isAdmin || currentUser.role === 'student';

  const [statusFilter, setStatusFilter] = useState<'All' | 'Due' | 'Paid'>('All');
  const [paymentMethod, setPaymentMethod] = useState<'UPI' | 'Campus Card' | 'Net Banking'>('UPI');
  const [payingId, setPayingId] = useState<number | null>(null);
  const [selectedReceipt, setSelectedReceipt] = useState<FeeRecord | null>(
    fees.find((f) => f.status === 'Paid') || null
  );
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const studentOptions = useMemo(() => usersList.filter((u) => u.role === 'student'), [usersList]);
  const [formUserId, setFormUserId] = useState<number>(studentOptions[0]?.id ?? 0);
  const [formCategory, setFormCategory] = useState<FeeRecord['fee_category']>('Exam & Lab Fee');
  const [formSemester, setFormSemester] = useState('Semester 5');
  const [formDesc, setFormDesc] = useState('');
  const [formAmount, setFormAmount] = useState(3500);
  const [formDueDate, setFormDueDate] = useState(new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10));
  const [creating, setCreating] = useState(false);

  const visibleFees = useMemo(() => {
    if (statusFilter === 'Due') return fees.filter((f) => f.status !== 'Paid');
    if (statusFilter === 'Paid') return fees.filter((f) => f.status === 'Paid');
    return fees;
  }, [fees, statusFilter]);

  const totalBilled = fees.reduce((s, f) => s + f.amount, 0);
  const totalPaid = fees.filter((f) => f.status === 'Paid').reduce((s, f) => s + f.amount, 0);
  const totalDue = fees.filter((f) => f.status !== 'Paid').reduce((s, f) => s + f.amount, 0);
  const overdueCount = fees.filter((f) => f.status === 'Overdue').length;

  const handlePay = async (fee: FeeRecord) => {
    setPayingId(fee.id);
    setMsg(null);
    setErrMsg(null);
    try {
      const res = await apiFetch<{ receipt_no: string; paid_at: string }>(`/api/fees/${fee.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({ payment_method: paymentMethod }),
      });
      setSelectedReceipt({
        ...fee,
        status: 'Paid',
        payment_method: paymentMethod,
        receipt_no: res.receipt_no,
        paid_at: res.paid_at,
      });
      setMsg(`Payment successful! Receipt ${res.receipt_no} generated for ₹${fee.amount.toLocaleString()}.`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to process fee payment');
    } finally {
      setPayingId(null);
    }
  };

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = formUserId || studentOptions[0]?.id;
    if (!targetId) return;
    setCreating(true);
    setMsg(null);
    setErrMsg(null);
    try {
      await apiFetch('/api/fees', {
        method: 'POST',
        body: JSON.stringify({
          user_id: targetId,
          semester: formSemester,
          fee_category: formCategory,
          description: formDesc || `${formCategory} (${formSemester})`,
          amount: formAmount,
          due_date: formDueDate,
        }),
      });
      setFormDesc('');
      setMsg('New fee invoice issued.');
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to issue fee invoice');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Tuition &amp; Campus Fees Payment
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Review semester fee invoices, complete instant digital payments, and print verified fee receipts
          </p>
        </div>
        {canPay && (
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">Payment Mode:</span>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as 'UPI' | 'Campus Card' | 'Net Banking')}
              className="px-3 py-2 bg-[#EFF6FF] border border-blue-200 rounded-lg text-xs text-slate-900"
            >
              <option value="UPI">UPI Instant Pay</option>
              <option value="Campus Card">Campus Debit / Credit Card</option>
              <option value="Net Banking">Net Banking</option>
            </select>
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-blue-200 no-print">
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Total Billed</div>
          <div className="font-mono text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            ₹{totalBilled.toLocaleString()}
          </div>
          <div className="text-xs text-slate-600 mt-0.5">{fees.length} fee invoice(s)</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Total Paid</div>
          <div className="font-mono text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums">
            ₹{totalPaid.toLocaleString()}
          </div>
          <div className="text-xs text-slate-600 mt-0.5">Cleared with digital receipt</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Balance Due</div>
          <div className={`font-mono text-2xl font-bold mt-1.5 tabular-nums ${totalDue > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
            ₹{totalDue.toLocaleString()}
          </div>
          <div className="text-xs text-slate-600 mt-0.5">Pending semester dues</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Overdue Alerts</div>
          <div className={`font-display text-2xl font-bold mt-1.5 tabular-nums ${overdueCount > 0 ? 'text-red-700' : 'text-slate-900'}`}>
            {overdueCount}
          </div>
          <div className="text-xs text-slate-600 mt-0.5">Past scheduled due date</div>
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Fee Ledger */}
        <div className="lg:col-span-8 bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 no-print">
          <div className="flex items-center justify-between gap-3 pb-3 mb-4 border-b border-blue-200">
            <div className="flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#1E3A8A]" />
              <h2 className="font-display text-sm font-semibold text-slate-900">Fee Ledger &amp; Invoices</h2>
            </div>
            <div className="flex items-center gap-1">
              {(['All', 'Due', 'Paid'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md cursor-pointer ${
                    statusFilter === tab
                      ? 'bg-[#1E3A8A] text-white'
                      : 'bg-white border border-blue-200 text-slate-700 hover:border-[#1E3A8A]'
                  }`}
                >
                  {tab === 'Due' ? 'Pending / Overdue' : tab}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                  {currentUser.role !== 'student' && <th className="py-2.5 px-3 font-semibold">Student</th>}
                  <th className="py-2.5 px-3 font-semibold">Fee Particulars</th>
                  <th className="py-2.5 px-3 font-semibold">Due Date</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Amount</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-blue-100">
                {visibleFees.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No fee records match this filter.
                    </td>
                  </tr>
                ) : (
                  visibleFees.map((f) => (
                    <tr key={f.id} className="hover:bg-blue-50/40">
                      {currentUser.role !== 'student' && (
                        <td className="py-3 px-3">
                          <div className="font-semibold text-slate-900">{f.student_name}</div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {f.roll_or_emp_id} · {f.department}
                          </div>
                        </td>
                      )}
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-900">{f.fee_category}</div>
                        <div className="text-[11px] text-slate-600">
                          {f.semester} · {f.description}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-slate-700">{f.due_date}</td>
                      <td className="py-3 px-3 text-right font-mono font-bold tabular-nums text-slate-900">
                        ₹{f.amount.toLocaleString()}
                      </td>
                      <td
                        className={`py-3 px-3 font-semibold ${
                          f.status === 'Paid' ? 'text-emerald-700' : f.status === 'Overdue' ? 'text-red-700' : 'text-amber-700'
                        }`}
                      >
                        {f.status}
                      </td>
                      <td className="py-3 px-3 text-right">
                        {f.status === 'Paid' ? (
                          <button
                            type="button"
                            onClick={() => setSelectedReceipt(f)}
                            className="px-2.5 py-1 border border-blue-200 hover:border-[#1E3A8A] text-[#1E3A8A] text-[11px] font-semibold rounded-md whitespace-nowrap cursor-pointer"
                          >
                            View Receipt
                          </button>
                        ) : canPay ? (
                          <button
                            type="button"
                            disabled={payingId === f.id}
                            onClick={() => void handlePay(f)}
                            className="px-3 py-1.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-[11px] font-semibold rounded-md whitespace-nowrap cursor-pointer"
                          >
                            {payingId === f.id ? 'Processing...' : `Pay ₹${f.amount.toLocaleString()}`}
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">Pending</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right Column: Official Printable Receipt + Admin Create Invoice */}
        <div className="lg:col-span-4 space-y-6">
          <div className="bg-white border-2 border-[#1E3A8A] rounded-xl overflow-hidden shadow-[0_2px_8px_rgba(30,58,138,0.08)]">
            <div className="bg-[#1E3A8A] text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-blue-200" />
                <span className="font-display text-sm font-bold">Official Fee Receipt</span>
              </div>
              {selectedReceipt && (
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-2.5 py-1 bg-white/15 hover:bg-white/25 text-white text-[11px] font-semibold rounded flex items-center gap-1 cursor-pointer no-print"
                >
                  <Printer className="w-3 h-3" />
                  <span>Print</span>
                </button>
              )}
            </div>
            {!selectedReceipt ? (
              <div className="p-6 text-xs text-slate-500 text-center">
                Select a paid invoice or complete a payment to generate a printable receipt.
              </div>
            ) : (
              <div className="p-5 space-y-3 text-xs">
                <div className="flex items-center justify-between border-b border-blue-100 pb-2.5">
                  <span className="text-slate-500">Receipt No</span>
                  <span className="font-mono font-bold text-[#1E3A8A]">{selectedReceipt.receipt_no}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Student</span>
                  <span className="font-semibold text-slate-900">{selectedReceipt.student_name}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Roll / Dept</span>
                  <span className="font-mono text-slate-700">
                    {selectedReceipt.roll_or_emp_id} · {selectedReceipt.department}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Category</span>
                  <span className="text-slate-800 font-medium">{selectedReceipt.fee_category}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Semester</span>
                  <span className="text-slate-800">{selectedReceipt.semester}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Payment Mode</span>
                  <span className="text-slate-800">{selectedReceipt.payment_method || 'UPI'}</span>
                </div>
                <div className="pt-2.5 border-t border-blue-100 flex items-center justify-between">
                  <span className="font-semibold text-slate-800">Amount Paid</span>
                  <span className="font-mono text-base font-bold text-emerald-700 tabular-nums">
                    ₹{selectedReceipt.amount.toLocaleString()}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 pt-1">
                  Paid on {selectedReceipt.paid_at ? new Date(selectedReceipt.paid_at).toLocaleString() : 'Verified'}
                </div>
              </div>
            )}
          </div>

          {isAdmin && studentOptions.length > 0 && (
            <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 no-print">
              <div className="flex items-center gap-2 pb-3 mb-4 border-b border-blue-200">
                <PlusCircle className="w-4 h-4 text-[#1E3A8A]" />
                <h2 className="font-display text-sm font-semibold text-slate-900">Issue Fee Invoice</h2>
              </div>
              <form onSubmit={handleCreateInvoice} className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Student</label>
                  <select
                    value={formUserId || studentOptions[0]?.id}
                    onChange={(e) => setFormUserId(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  >
                    {studentOptions.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name} ({st.roll_or_emp_id})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Category</label>
                    <select
                      value={formCategory}
                      onChange={(e) => setFormCategory(e.target.value as FeeRecord['fee_category'])}
                      className="w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                    >
                      <option value="Tuition Fee">Tuition Fee</option>
                      <option value="Exam & Lab Fee">Exam &amp; Lab Fee</option>
                      <option value="Hostel & Transport">Hostel &amp; Transport</option>
                      <option value="Library & Misc">Library &amp; Misc</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Semester</label>
                    <input
                      type="text"
                      value={formSemester}
                      onChange={(e) => setFormSemester(e.target.value)}
                      className="w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Amount (₹)</label>
                    <input
                      type="number"
                      min={50}
                      value={formAmount}
                      onChange={(e) => setFormAmount(Number(e.target.value))}
                      className="w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Due Date</label>
                    <input
                      type="date"
                      value={formDueDate}
                      onChange={(e) => setFormDueDate(e.target.value)}
                      className="w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Description</label>
                  <input
                    type="text"
                    value={formDesc}
                    onChange={(e) => setFormDesc(e.target.value)}
                    placeholder="Optional note or fee breakdown"
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  />
                </div>
                <button
                  type="submit"
                  disabled={creating}
                  className="w-full py-2.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {creating ? 'Issuing...' : 'Create Fee Demand'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
