import React, { useMemo, useState } from 'react';
import { BookMarked, BookOpen, PlusCircle, RotateCcw, Search } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type { LibraryBook, LibraryIssue, UserProfile } from '../../../types/visioncampus.ts';

interface LibraryModuleProps {
  currentUser: UserProfile;
  books: LibraryBook[];
  issues: LibraryIssue[];
  usersList: UserProfile[];
  onRefresh: () => void;
}

const CATEGORIES = ['All', 'Computer Science', 'Electronics', 'Mathematics', 'Management', 'Reference'] as const;

export const LibraryModule: React.FC<LibraryModuleProps> = ({
  currentUser,
  books,
  issues,
  usersList,
  onRefresh,
}) => {
  const canManage = ['super_admin', 'campus_admin', 'hod', 'faculty'].includes(currentUser.role);

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('All');
  const [loanFilter, setLoanFilter] = useState<'Active' | 'All'>('Active');
  const [borrowerId, setBorrowerId] = useState<number>(currentUser.id);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Add Book form
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [isbn, setIsbn] = useState('');
  const [bookCategory, setBookCategory] = useState<LibraryBook['category']>('Computer Science');
  const [shelf, setShelf] = useState('Rack CS-05 · Shelf A');
  const [copies, setCopies] = useState(4);
  const [year, setYear] = useState(2024);
  const [adding, setAdding] = useState(false);

  const borrowerOptions = useMemo(
    () => usersList.filter((u) => u.status === 'active' && (u.role === 'student' || u.role === 'faculty' || u.id === currentUser.id)),
    [usersList, currentUser.id]
  );

  const filteredBooks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return books.filter((b) => {
      if (category !== 'All' && b.category !== category) return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q) ||
        b.isbn.toLowerCase().includes(q) ||
        b.shelf_location.toLowerCase().includes(q)
      );
    });
  }, [books, search, category]);

  const visibleIssues = useMemo(() => {
    if (loanFilter === 'Active') return issues.filter((i) => i.status !== 'Returned');
    return issues;
  }, [issues, loanFilter]);

  const totalAvailable = books.reduce((s, b) => s + b.available_copies, 0);
  const totalCopies = books.reduce((s, b) => s + b.total_copies, 0);
  const activeLoansCount = issues.filter((i) => i.status === 'Issued' || i.status === 'Overdue').length;
  const overdueCount = issues.filter((i) => i.status === 'Overdue').length;

  const handleBorrow = async (book: LibraryBook) => {
    setBusyId(book.id);
    setMsg(null);
    setErrMsg(null);
    try {
      const res = await apiFetch<{ due_date: string }>('/api/library/borrow', {
        method: 'POST',
        body: JSON.stringify({
          book_id: book.id,
          user_id: canManage ? borrowerId : currentUser.id,
        }),
      });
      setMsg(`Issued "${book.title}". Due on ${res.due_date}.`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Could not borrow book');
    } finally {
      setBusyId(null);
    }
  };

  const handleReturn = async (issue: LibraryIssue) => {
    setBusyId(issue.id);
    setMsg(null);
    setErrMsg(null);
    try {
      await apiFetch(`/api/library/issues/${issue.id}/return`, { method: 'PATCH' });
      setMsg(`Returned "${issue.book_title}" to ${issue.borrower_name}'s loan history.`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to mark book returned');
    } finally {
      setBusyId(null);
    }
  };

  const handleAddBook = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdding(true);
    setMsg(null);
    setErrMsg(null);
    try {
      await apiFetch('/api/library/books', {
        method: 'POST',
        body: JSON.stringify({
          title,
          author,
          isbn,
          category: bookCategory,
          shelf_location: shelf,
          total_copies: copies,
          published_year: year,
        }),
      });
      setTitle('');
      setAuthor('');
      setIsbn('');
      setMsg(`Added "${title}" to the Central Library catalog.`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to add book');
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Campus Central Library &amp; Book Circulation
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Search textbooks and reference racks, check copy availability, borrow titles, and track 14-day due dates
          </p>
        </div>
        {canManage && borrowerOptions.length > 0 && (
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">Issue To:</span>
            <select
              value={borrowerId}
              onChange={(e) => setBorrowerId(Number(e.target.value))}
              className="px-3 py-2 bg-[#EFF6FF] border border-blue-200 rounded-lg text-xs text-slate-900"
            >
              {borrowerOptions.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.roll_or_emp_id})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-blue-200">
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Catalog Titles</div>
          <div className="font-display text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">{books.length}</div>
          <div className="text-xs text-slate-600 mt-0.5">{totalCopies} total physical volumes</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Copies on Shelf</div>
          <div className="font-display text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums">{totalAvailable}</div>
          <div className="text-xs text-slate-600 mt-0.5">Ready for immediate checkout</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Active Loans</div>
          <div className="font-display text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">{activeLoansCount}</div>
          <div className="text-xs text-slate-600 mt-0.5">14-day standard lending window</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Overdue Books</div>
          <div className={`font-display text-2xl font-bold mt-1.5 tabular-nums ${overdueCount > 0 ? 'text-red-700' : 'text-slate-900'}`}>
            {overdueCount}
          </div>
          <div className="text-xs text-slate-600 mt-0.5">Past scheduled return date</div>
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

      {/* Catalog Search & Table */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pb-4 mb-4 border-b border-blue-200">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#1E3A8A]" />
            <h2 className="font-display text-sm font-semibold text-slate-900">Library Book Catalog</h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search title, author, ISBN, rack..."
                className="pl-8 pr-3 py-1.5 bg-white border border-blue-200 rounded-lg text-xs text-slate-900 w-60 focus:outline-none focus:border-[#1E3A8A]"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                    category === cat
                      ? 'bg-[#1E3A8A] text-white'
                      : 'bg-white border border-blue-200 text-slate-700 hover:border-[#1E3A8A]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                <th className="py-2.5 px-3 font-semibold">Title &amp; Author</th>
                <th className="py-2.5 px-3 font-semibold">ISBN</th>
                <th className="py-2.5 px-3 font-semibold">Category</th>
                <th className="py-2.5 px-3 font-semibold">Rack / Shelf</th>
                <th className="py-2.5 px-3 font-semibold text-right">Available</th>
                <th className="py-2.5 px-3 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-blue-100">
              {filteredBooks.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No library books match your search query.
                  </td>
                </tr>
              ) : (
                filteredBooks.map((book) => (
                  <tr key={book.id} className="hover:bg-blue-50/40">
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-900">{book.title}</div>
                      <div className="text-[11px] text-slate-600">
                        {book.author} · {book.published_year}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-600">{book.isbn}</td>
                    <td className="py-3 px-3 text-slate-700">{book.category}</td>
                    <td className="py-3 px-3 font-mono text-slate-700">{book.shelf_location}</td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums">
                      <span className={book.available_copies > 0 ? 'font-bold text-emerald-700' : 'font-bold text-red-700'}>
                        {book.available_copies}
                      </span>
                      <span className="text-slate-400"> / {book.total_copies}</span>
                    </td>
                    <td className="py-3 px-3 text-right">
                      <button
                        type="button"
                        disabled={book.available_copies <= 0 || busyId === book.id}
                        onClick={() => void handleBorrow(book)}
                        className="px-3 py-1.5 bg-[#1E3A8A] hover:bg-[#172554] disabled:bg-slate-200 disabled:text-slate-500 text-white text-[11px] font-semibold rounded-md whitespace-nowrap cursor-pointer"
                      >
                        {book.available_copies <= 0 ? 'Checked Out' : busyId === book.id ? 'Issuing...' : canManage ? 'Issue Copy' : 'Borrow Book'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bottom Split: Loans Ledger + Add Book */}
      <div className={`grid grid-cols-1 ${canManage ? 'lg:grid-cols-12' : ''} gap-6 items-start`}>
        <div className={`${canManage ? 'lg:col-span-8' : ''} bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5`}>
          <div className="flex items-center justify-between pb-3 mb-4 border-b border-blue-200">
            <div className="flex items-center gap-2">
              <BookMarked className="w-4 h-4 text-[#1E3A8A]" />
              <h2 className="font-display text-sm font-semibold text-slate-900">Issued Books &amp; Return Ledger</h2>
            </div>
            <div className="flex items-center gap-1">
              {(['Active', 'All'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setLoanFilter(tab)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md cursor-pointer ${
                    loanFilter === tab
                      ? 'bg-[#1E3A8A] text-white'
                      : 'bg-white border border-blue-200 text-slate-700'
                  }`}
                >
                  {tab === 'Active' ? 'Active Loans' : 'All History'}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                  <th className="py-2.5 px-3 font-semibold">Book Title</th>
                  <th className="py-2.5 px-3 font-semibold">Borrower</th>
                  <th className="py-2.5 px-3 font-semibold">Issued</th>
                  <th className="py-2.5 px-3 font-semibold">Due Date</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-blue-100">
                {visibleIssues.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No circulation records in this view.
                    </td>
                  </tr>
                ) : (
                  visibleIssues.map((iss) => (
                    <tr key={iss.id} className="hover:bg-blue-50/40">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">{iss.book_title}</div>
                        <div className="font-mono text-[10px] text-slate-500">{iss.isbn}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{iss.borrower_name}</div>
                        <div className="font-mono text-[10px] text-slate-500">
                          {iss.roll_or_emp_id} · {iss.department}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">{iss.issued_date}</td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">{iss.due_date}</td>
                      <td
                        className={`py-2.5 px-3 font-semibold ${
                          iss.status === 'Overdue'
                            ? 'text-red-700'
                            : iss.status === 'Returned'
                            ? 'text-emerald-700'
                            : 'text-[#1E3A8A]'
                        }`}
                      >
                        {iss.status}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {iss.status === 'Returned' ? (
                          <span className="font-mono text-[11px] text-slate-500">Returned {iss.returned_date}</span>
                        ) : (
                          <button
                            type="button"
                            disabled={busyId === iss.id}
                            onClick={() => void handleReturn(iss)}
                            className="px-2.5 py-1 border border-blue-300 hover:bg-blue-50 text-[#1E3A8A] text-[11px] font-semibold rounded-md inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Mark Returned</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {canManage && (
          <div className="lg:col-span-4 bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
            <div className="flex items-center gap-2 pb-3 mb-4 border-b border-blue-200">
              <PlusCircle className="w-4 h-4 text-[#1E3A8A]" />
              <h2 className="font-display text-sm font-semibold text-slate-900">Add New Catalog Book</h2>
            </div>
            <form onSubmit={handleAddBook} className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Book Title</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                  placeholder="e.g., Operating System Concepts"
                  className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Author(s)</label>
                <input
                  type="text"
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                  required
                  placeholder="e.g., Silberschatz, Galvin"
                  className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">ISBN</label>
                  <input
                    type="text"
                    value={isbn}
                    onChange={(e) => setIsbn(e.target.value)}
                    required
                    placeholder="978-1119800361"
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Category</label>
                  <select
                    value={bookCategory}
                    onChange={(e) => setBookCategory(e.target.value as LibraryBook['category'])}
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  >
                    <option value="Computer Science">Computer Science</option>
                    <option value="Electronics">Electronics</option>
                    <option value="Mathematics">Mathematics</option>
                    <option value="Management">Management</option>
                    <option value="Reference">Reference</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Rack &amp; Shelf</label>
                  <input
                    type="text"
                    value={shelf}
                    onChange={(e) => setShelf(e.target.value)}
                    required
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Copies</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={copies}
                    onChange={(e) => setCopies(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Published Year</label>
                <input
                  type="number"
                  min={1980}
                  max={2030}
                  value={year}
                  onChange={(e) => setYear(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                />
              </div>
              <button
                type="submit"
                disabled={adding}
                className="w-full py-2.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                {adding ? 'Adding...' : 'Add Book to Catalog'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
