import React, { useState } from 'react';
import { Building2, Download, Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { ROLE_LABELS, type UserProfile, type UserRole } from '../../types/visioncampus.ts';

interface LoginPortalProps {
  onAuthenticated: (token: string, user: UserProfile) => void;
  sessionNotice?: string | null;
}

const ROLE_EMAIL_EXAMPLES: Record<UserRole, string> = {
  super_admin: 'superadmin@visioncampus.edu',
  campus_admin: 'campusadmin001@gmail.com',
  hod: 'hod001@gmail.com',
  faculty: 'faculty001@gmail.com',
  student: 'student001@gmail.com',
  security: 'security001@gmail.com',
  maintenance: 'maintainancestaff001@gmail.com',
  event_coordinator: 'eventcoordinator001@gmail.com',
};

export const LoginPortal: React.FC<LoginPortalProps> = ({ onAuthenticated, sessionNotice }) => {
  const [selectedRole, setSelectedRole] = useState<UserRole>('super_admin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          role: selectedRole,
          email: email.trim(),
          password,
        }),
      });
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F6FA] text-slate-900 grid grid-cols-1 lg:grid-cols-12">
      {/* Left Executive Corporate Column */}
      <div className="hidden lg:flex lg:col-span-7 relative bg-[#0B1220] text-white flex-col justify-between p-12 xl:p-16 overflow-hidden">
        <img
          src="/src/assets/images/campus_quad_banner_1796705168903.jpg"
          alt="Visioncampus university main administrative campus"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-20"
        />
        <div className="absolute inset-0 bg-gradient-to-br from-[#070B14]/95 via-[#0B1220]/90 to-[#1E3A8A]/80" />

        <div className="relative z-10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#1E3A8A] border border-blue-400/30 flex items-center justify-center shadow-sm">
              <Building2 className="w-5 h-5 text-white" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap">
              Visioncampus
            </span>
          </div>
          <span className="text-xs font-medium text-slate-300">
            Enterprise Campus Suite
          </span>
        </div>

        <div className="relative z-10 max-w-xl space-y-8">
          <div>
            <p className="text-xs font-semibold text-blue-300 tracking-wide">
              Visioncampus Institute of Technology
            </p>
            <h1 className="font-display text-4xl xl:text-[2.65rem] font-bold tracking-tight text-white mt-3 leading-[1.15]">
              Institutional Campus Operations &amp; Governance Portal
            </h1>
            <p className="text-sm text-slate-300 mt-4 leading-relaxed max-w-lg">
              Centralized enterprise workspace connecting university leadership, academic departments, faculty, students, gate security, facilities engineering, and campus events.
            </p>
          </div>

          <div className="grid grid-cols-3 divide-x divide-white/15 border border-white/15 rounded-xl bg-white/[0.04] backdrop-blur-sm">
            <div className="p-4">
              <div className="font-display text-xl font-bold text-white tabular-nums">8 Roles</div>
              <div className="text-xs text-slate-300 mt-0.5">Role-scoped access</div>
            </div>
            <div className="p-4">
              <div className="font-display text-xl font-bold text-white tabular-nums">6 Modules</div>
              <div className="text-xs text-slate-300 mt-0.5">Connected workflows</div>
            </div>
            <div className="p-4">
              <div className="font-display text-xl font-bold text-white tabular-nums">QR &amp; GPS</div>
              <div className="text-xs text-slate-300 mt-0.5">Geo-fenced passes</div>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center justify-between text-xs text-slate-400 border-t border-white/10 pt-5">
          <span>© 2026 Visioncampus Institute of Technology</span>
          <span className="flex items-center gap-1.5 text-slate-300">
            <ShieldCheck className="w-3.5 h-3.5 text-blue-300" />
            <span>Authorized University Access Only</span>
          </span>
        </div>
      </div>

      {/* Right Modern Corporate Sign-In Card */}
      <div className="lg:col-span-5 flex flex-col justify-center items-center px-6 py-12 bg-[#F4F6FA]">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-[0_4px_24px_rgba(15,23,42,0.06)] p-8 space-y-6">
          <div>
            <div className="lg:hidden flex items-center gap-2.5 mb-6">
              <div className="w-8 h-8 rounded-lg bg-[#0B1220] flex items-center justify-center">
                <Building2 className="w-4 h-4 text-white" />
              </div>
              <span className="font-display text-lg font-bold tracking-tight text-slate-900">
                Visioncampus
              </span>
            </div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900">
              Sign in to Portal
            </h2>
            <p className="text-xs text-slate-500 mt-1.5">
              Select your institutional role and enter your university credentials.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {sessionNotice && (
              <div className="p-3 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg">
                {sessionNotice}
              </div>
            )}
            {error && (
              <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
                {error}
              </div>
            )}

            <div>
              <label htmlFor="login-role" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Select Role
              </label>
              <select
                id="login-role"
                value={selectedRole}
                onChange={(e) => {
                  setSelectedRole(e.target.value as UserRole);
                  setError(null);
                }}
                className="w-full px-3.5 py-2.5 text-sm bg-white text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-900/15 focus:border-[#1E3A8A]"
              >
                {(Object.keys(ROLE_LABELS) as UserRole[]).map((roleKey) => (
                  <option key={roleKey} value={roleKey}>
                    {ROLE_LABELS[roleKey]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="login-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                College Email
              </label>
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={ROLE_EMAIL_EXAMPLES[selectedRole]}
                className="w-full px-3.5 py-2.5 text-sm bg-white text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-900/15 focus:border-[#1E3A8A]"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Password
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-white text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-900/15 focus:border-[#1E3A8A]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 bg-[#1E3A8A] hover:bg-[#172554] disabled:opacity-60 text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 mt-2 shadow-sm cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              <span>{loading ? 'Signing in...' : 'Sign In'}</span>
            </button>
          </form>

          <div className="pt-4 border-t border-slate-200 text-xs text-slate-500 leading-relaxed flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-[#1E3A8A] shrink-0 mt-0.5" />
            <span>
              Account creation and role provisioning are managed exclusively by University Administration. Contact your department office or central admin desk for access.
            </span>
          </div>

          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <a
              href="/api/presentation/ppt"
              download="Visioncampus_Presentation.pptx"
              className="inline-flex items-center gap-1.5 font-semibold text-[#1E3A8A] hover:underline"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Project PPT (.pptx)</span>
            </a>
            <a
              href="/api/presentation/screenshots-zip"
              download="Visioncampus_Output_Pictures.zip"
              className="inline-flex items-center gap-1.5 font-medium text-slate-600 hover:text-[#1E3A8A] hover:underline"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Output Pictures (.zip)</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
