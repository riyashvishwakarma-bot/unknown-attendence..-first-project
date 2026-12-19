import React, { useEffect, useState } from 'react';
import { ShieldCheck, Sun, Moon, Nfc } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api.ts';
import type { AuthOptions, NfcResolution, UserProfile, UserRole } from '../types.ts';

const DEMO_ACCOUNTS: Record<UserRole, { email: string; password: string; label: string }> = {
  student: { email: 'aarav.patel@college.edu', password: 'Student@123', label: 'Aarav Patel (DS-01)' },
  teacher: { email: 'rajesh.kulkarni@college.edu', password: 'Teacher@123', label: 'Prof. Rajesh Kulkarni' },
  admin: { email: 'admin@college.edu', password: 'Admin@123', label: 'Dr. Arvind Sharma' },
};

export function AuthPage({
  darkMode,
  onToggleDark,
  onAuthenticated,
  nfcTagParam,
  nfcResolution,
}: {
  darkMode: boolean;
  onToggleDark: () => void;
  onAuthenticated: (user: UserProfile) => void;
  nfcTagParam: string | null;
  nfcResolution: NfcResolution | null;
}) {
  const [roleTab, setRoleTab] = useState<UserRole>('student');
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [options, setOptions] = useState<AuthOptions | null>(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [rollNumber, setRollNumber] = useState('');
  const [phone, setPhone] = useState('');
  const [courseId, setCourseId] = useState<number>(0);
  const [classId, setClassId] = useState<number>(0);
  const [divisionId, setDivisionId] = useState<number>(0);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<AuthOptions>('/api/auth/options')
      .then((res) => {
        setOptions(res);
        if (res.courses[0]) setCourseId(res.courses[0].id);
        if (res.classes[0]) setClassId(res.classes[0].id);
        if (res.divisions[0]) setDivisionId(res.divisions[0].id);
      })
      .catch(() => {});
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password, expectedRole: roleTab }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            fullName,
            email,
            password,
            rollNumber,
            courseId,
            classId,
            divisionId,
            phone,
          }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err: any) {
      if (err instanceof Error && 'status' in err && (err as any).status === 405) {
        setError(
          'The login service is unavailable on this host. Deploy the app with the Node.js backend (not GitHub Pages), or set VITE_API_URL to the backend URL.'
        );
      } else {
        setError(err?.message || 'Authentication failed.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const fillDemo = (role: UserRole) => {
    const demo = DEMO_ACCOUNTS[role];
    setRoleTab(role);
    setMode('login');
    setEmail(demo.email);
    setPassword(demo.password);
    setError(null);
  };

  const filteredClasses = options?.classes.filter((c) => c.courseId === courseId) || [];
  const filteredDivisions = options?.divisions.filter((d) => d.classId === classId && d.courseId === courseId) || [];

  return (
    <div className="min-h-screen bg-[#F6F8FC] dark:bg-[#0B1220] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Clean top bar */}
      <header className="px-5 md:px-10 h-16 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <span className="text-base font-bold tracking-tight">Unknown Attendance</span>
        </div>
        <button
          type="button"
          onClick={onToggleDark}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          <span>{darkMode ? 'Light mode' : 'Dark mode'}</span>
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-8 md:py-12">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
          {/* Left editorial college context */}
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
            <div>
              <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 tracking-wide">
                {options?.collegeName || 'Vidya Institute of Engineering'}
              </p>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white mt-2 leading-tight [text-wrap:balance]">
                Tap-to-mark college attendance, meetings, notes ranking & online tests
              </h1>
              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 mt-4 leading-relaxed max-w-xl">
                Inspired by Mumbai BEST tap machines: students open their live NFC & Bluetooth Tap ID Pass and tap the teacher’s reader — zero codes, zero proxy. Includes teacher–student meetings, a Notes Score leaderboard, and timed MCQ/multi-select tests.
              </p>
            </div>

            {nfcTagParam && (
              <div className="bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 rounded-xl p-4 flex items-start gap-3">
                <Nfc className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                <div className="text-sm">
                  <p className="font-semibold text-blue-900 dark:text-blue-100">
                    NFC tag detected: {nfcTagParam}
                  </p>
                  {nfcResolution?.activeSession ? (
                    <p className="text-blue-800 dark:text-blue-200 mt-0.5">
                      Active Tap Machine found for {nfcResolution.activeSession.subjectName} ({nfcResolution.activeSession.divisionCode}, Room {nfcResolution.activeSession.roomCode}). Sign in as a student to tap present immediately.
                    </p>
                  ) : (
                    <p className="text-blue-800 dark:text-blue-200 mt-0.5">
                      Sign in as a student to open your Tap ID Pass. Your teacher must open the Tap Machine before check-ins are accepted.
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Quick factual highlights (clean hairline rows, zero pill clutter) */}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-5 grid grid-cols-3 gap-4">
              <div>
                <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">NFC + BT</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Zero-code tap pass</p>
              </div>
              <div>
                <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">MCQ/MSQ</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Timed online tests</p>
              </div>
              <div>
                <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">Notes+</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Usage score ranking</p>
              </div>
            </div>

            {/* Demo quick-fill helper */}
            <div className="pt-2">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                Demo accounts (click to fill)
              </p>
              <div className="flex flex-wrap gap-2">
                {(['student', 'teacher', 'admin'] as UserRole[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => fillDemo(r)}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-blue-400 dark:hover:border-blue-500 transition-colors whitespace-nowrap"
                  >
                    {r === 'student' ? 'Student: DS-01' : r === 'teacher' ? 'Teacher: Prof. Kulkarni' : 'Admin: Dr. Sharma'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right Auth Card */}
          <div className="lg:col-span-6 flex items-center">
            <div className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-7">
              {/* Role Segmented Control */}
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg mb-5" role="tablist" aria-label="Select role">
                {(['student', 'teacher', 'admin'] as UserRole[]).map((r) => {
                  const active = roleTab === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setRoleTab(r);
                        if (r !== 'student') setMode('login');
                        setError(null);
                      }}
                      className={`py-2 text-xs sm:text-sm font-medium rounded-md transition-colors capitalize ${
                        active
                          ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {r}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-2 mb-5">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                  {mode === 'login'
                    ? `${roleTab.charAt(0).toUpperCase() + roleTab.slice(1)} sign in`
                    : 'Student registration'}
                </h2>
                {roleTab === 'student' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode(mode === 'login' ? 'register' : 'login');
                      setError(null);
                    }}
                    className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                  >
                    {mode === 'login' ? 'Create account' : 'Back to sign in'}
                  </button>
                )}
              </div>

              {error && (
                <div role="alert" className="mb-4 px-3.5 py-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs sm:text-sm text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {mode === 'register' && roleTab === 'student' && (
                  <>
                    <div>
                      <label htmlFor="reg-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Full name
                      </label>
                      <input
                        id="reg-name"
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="e.g. Riya Deshpande"
                        className="w-full px-3.5 py-2.5 rounded-lg text-sm border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="reg-roll" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Roll number (unique per division)
                        </label>
                        <input
                          id="reg-roll"
                          type="text"
                          required
                          value={rollNumber}
                          onChange={(e) => setRollNumber(e.target.value)}
                          placeholder="e.g. DS-11"
                          className="w-full px-3.5 py-2.5 rounded-lg text-sm font-mono border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="reg-phone" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Phone (optional)
                        </label>
                        <input
                          id="reg-phone"
                          type="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="9820012345"
                          className="w-full px-3.5 py-2.5 rounded-lg text-sm border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label htmlFor="reg-course" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Course
                        </label>
                        <select
                          id="reg-course"
                          value={courseId}
                          onChange={(e) => setCourseId(Number(e.target.value))}
                          className="w-full px-2.5 py-2.5 rounded-lg text-sm border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                        >
                          {options?.courses.map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="reg-class" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Class
                        </label>
                        <select
                          id="reg-class"
                          value={classId}
                          onChange={(e) => setClassId(Number(e.target.value))}
                          className="w-full px-2.5 py-2.5 rounded-lg text-sm border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                        >
                          {filteredClasses.map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="reg-division" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Division
                        </label>
                        <select
                          id="reg-division"
                          value={divisionId}
                          onChange={(e) => setDivisionId(Number(e.target.value))}
                          className="w-full px-2.5 py-2.5 rounded-lg text-sm border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                        >
                          {filteredDivisions.map((d) => (
                            <option key={d.id} value={d.id}>{d.code} · {d.name}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </>
                )}

                <div>
                  <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    College email
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={DEMO_ACCOUNTS[roleTab].email}
                    className="w-full px-3.5 py-2.5 rounded-lg text-sm border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Password
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full px-3.5 py-2.5 rounded-lg text-sm border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 rounded-lg text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors disabled:opacity-60"
                >
                  {submitting
                    ? 'Please wait...'
                    : mode === 'login'
                      ? 'Sign in'
                      : 'Create student account'}
                </button>
              </form>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
