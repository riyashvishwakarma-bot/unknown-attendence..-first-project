import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  History,
  Trophy,
  BookOpen,
  User,
  Nfc,
  Bluetooth,
  CalendarClock,
  FileCheck2,
  AlertTriangle,
  Undo2,
  Plus,
  Copy,
  CheckCircle2,
  ShieldCheck,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
  Cell,
} from 'recharts';
import { apiRequest } from '../lib/api.ts';
import type {
  LeaderboardEntry,
  NfcResolution,
  SubjectBreakdown,
  TapPassInfo,
  UserProfile,
} from '../types.ts';
import { AppShell, type NavItem } from '../components/AppShell.tsx';
import {
  AttendanceRing,
  Avatar,
  EmptyState,
  Podium,
  SectionCard,
  formatDateTime,
} from '../components/ui.tsx';
import { NotesPage } from './NotesPage.tsx';
import { NotesLeaderboardView } from '../components/NotesLeaderboardView.tsx';
import { MeetingsPage } from './MeetingsPage.tsx';
import { TestsPage } from './TestsPage.tsx';

const STUDENT_NAV: NavItem[] = [
  { id: 'overview', label: 'Tap Pass', icon: LayoutDashboard },
  { id: 'meetings', label: 'Meetings', icon: CalendarClock },
  { id: 'tests', label: 'Tests', icon: FileCheck2 },
  { id: 'notes', label: 'Notes', icon: BookOpen },
  { id: 'leaderboard', label: 'Ranking', icon: Trophy },
  { id: 'history', label: 'History', icon: History },
  { id: 'profile', label: 'Profile', icon: User },
];

function getOrCreateDeviceId(): string {
  const key = 'ua_device_id';
  try {
    let existing = window.localStorage.getItem(key);
    if (!existing) {
      existing =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      window.localStorage.setItem(key, existing);
    }
    return existing;
  } catch {
    return `mem-${Date.now()}`;
  }
}

export function StudentPortal({
  user,
  onUserUpdate,
  darkMode,
  onToggleDark,
  onLogout,
  notify,
  nfcTagParam,
  nfcResolution,
}: {
  user: UserProfile;
  onUserUpdate: (u: UserProfile) => void;
  darkMode: boolean;
  onToggleDark: () => void;
  onLogout: () => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
  nfcTagParam: string | null;
  nfcResolution: NfcResolution | null;
}) {
  const [tab, setTab] = useState('overview');
  const [dashboard, setDashboard] = useState<any>(null);
  const [tapPass, setTapPass] = useState<TapPassInfo | null>(null);
  const [tapActiveSessions, setTapActiveSessions] = useState<any[]>([]);
  const [tapping, setTapping] = useState(false);

  const [historyData, setHistoryData] = useState<{ records: any[]; pastLectures: any[] } | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [lbMode, setLbMode] = useState<'attendance' | 'notes'>('attendance');
  const [lbScope, setLbScope] = useState<'division' | 'college'>('division');
  const [historySubjectFilter, setHistorySubjectFilter] = useState('');
  const [historyStatusFilter, setHistoryStatusFilter] = useState('all');

  // Add past lectures state
  const [pastSubjectId, setPastSubjectId] = useState('');
  const [pastHeld, setPastHeld] = useState('');
  const [pastAttended, setPastAttended] = useState('');
  const [pastNote, setPastNote] = useState('');
  const [addingPast, setAddingPast] = useState(false);

  // Profile form state
  const [profileName, setProfileName] = useState(user.fullName);
  const [profilePhone, setProfilePhone] = useState(user.phone || '');
  const [savingProfile, setSavingProfile] = useState(false);

  const loadDashboard = useCallback(async () => {
    try {
      const [dashRes, passRes] = await Promise.all([
        apiRequest('/api/student/dashboard'),
        apiRequest<{ pass: TapPassInfo; activeSessions: any[] }>('/api/student/tap-pass'),
      ]);
      setDashboard(dashRes);
      setTapPass(passRes.pass);
      setTapActiveSessions(passRes.activeSessions || []);
      if (dashRes.stats?.subjects?.[0] && !pastSubjectId) {
        setPastSubjectId(String(dashRes.stats.subjects[0].subjectId));
      }
    } catch (err: any) {
      notify(err?.message || 'Could not load dashboard.', 'error');
    }
  }, [notify, pastSubjectId]);

  const refreshTapPass = useCallback(async () => {
    try {
      const passRes = await apiRequest<{ pass: TapPassInfo; activeSessions: any[] }>('/api/student/tap-pass');
      setTapPass(passRes.pass);
      setTapActiveSessions(passRes.activeSessions || []);
    } catch {
      // silent refresh
    }
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (historySubjectFilter) params.set('subjectId', historySubjectFilter);
      if (historyStatusFilter !== 'all') params.set('status', historyStatusFilter);
      const res = await apiRequest(`/api/student/history?${params.toString()}`);
      setHistoryData(res);
    } catch (err: any) {
      notify(err?.message || 'Could not load attendance history.', 'error');
    }
  }, [historySubjectFilter, historyStatusFilter, notify]);

  const loadLeaderboard = useCallback(async () => {
    try {
      const res = await apiRequest<{ entries: LeaderboardEntry[] }>(`/api/student/leaderboard?scope=${lbScope}`);
      setLeaderboard(res.entries);
    } catch (err: any) {
      notify(err?.message || 'Could not load leaderboard.', 'error');
    }
  }, [lbScope, notify]);

  useEffect(() => {
    loadDashboard();
    const timer = setInterval(loadDashboard, 15000);
    return () => clearInterval(timer);
  }, [loadDashboard]);

  // Smooth live countdown for the 20-second rotating anti-proxy Tap Pass
  useEffect(() => {
    if (tab !== 'overview') return;
    const t = setInterval(() => {
      setTapPass((prev) => {
        if (!prev) return prev;
        if (prev.secondsRemaining <= 1) {
          refreshTapPass();
          return { ...prev, secondsRemaining: prev.rotationSeconds };
        }
        return { ...prev, secondsRemaining: prev.secondsRemaining - 1 };
      });
    }, 1000);
    return () => clearInterval(t);
  }, [tab, refreshTapPass]);

  useEffect(() => {
    if (tab === 'history') loadHistory();
  }, [tab, loadHistory]);

  useEffect(() => {
    if (tab === 'leaderboard' && lbMode === 'attendance') loadLeaderboard();
  }, [tab, lbMode, loadLeaderboard]);

  const performTapCheckIn = async (method: 'nfc_tap' | 'bluetooth_tap', sessionId?: number) => {
    setTapping(true);
    try {
      const deviceFingerprint = getOrCreateDeviceId();

      // Use real Web Bluetooth proximity picker when supported and user chooses Bluetooth tap
      if (method === 'bluetooth_tap' && typeof (navigator as any).bluetooth?.requestDevice === 'function') {
        try {
          await (navigator as any).bluetooth.requestDevice({ acceptAllDevices: true });
        } catch (btErr: any) {
          // If user cancels the chooser or browser blocks inside iframe, explain politely
          if (btErr?.name === 'NotFoundError') {
            setTapping(false);
            notify('Bluetooth scan cancelled.', 'error');
            return;
          }
        }
      }

      const res = await apiRequest<{ message: string }>('/api/student/tap-checkin', {
        method: 'POST',
        body: JSON.stringify({
          sessionId,
          nfcTagUid: nfcTagParam || null,
          method,
          deviceFingerprint,
        }),
      });
      notify(res.message);
      loadDashboard();
    } catch (err: any) {
      notify(err?.message || 'Tap check-in failed.', 'error');
      loadDashboard();
    } finally {
      setTapping(false);
    }
  };

  const handleBroadcastWebNfc = async () => {
    if (!tapPass) return;
    if (!('NDEFReader' in window)) {
      if (navigator.clipboard) {
        navigator.clipboard.writeText(tapPass.token).catch(() => {});
      }
      notify('Pass token copied. Use NFC on Android Chrome or hand this pass to your teacher’s Tap Machine.');
      return;
    }
    try {
      const ndef = new (window as any).NDEFReader();
      await ndef.write({
        records: [{ recordType: 'text', data: tapPass.token }],
      });
      notify('Live Tap Pass written to NFC — tap phone to teacher’s reader!');
    } catch {
      notify('Could not start NFC write. Copy the pass token or tap the classroom tag instead.', 'error');
    }
  };

  const copyPassToken = () => {
    if (!tapPass) return;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(tapPass.token).catch(() => {});
    }
    notify('Rotating Tap Pass copied (valid for ~20s).');
  };

  const handleAddPast = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingPast(true);
    try {
      await apiRequest('/api/student/past-lectures', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: Number(pastSubjectId),
          heldCount: Number(pastHeld),
          attendedCount: Number(pastAttended),
          note: pastNote,
        }),
      });
      notify('Past lectures added and labeled as self-entered.');
      setPastHeld('');
      setPastAttended('');
      setPastNote('');
      loadDashboard();
      loadHistory();
    } catch (err: any) {
      notify(err?.message || 'Could not add past lectures.', 'error');
    } finally {
      setAddingPast(false);
    }
  };

  const handleUndoPast = async (id: number) => {
    try {
      await apiRequest(`/api/student/past-lectures/${id}`, { method: 'DELETE' });
      notify('Self-entered entry undone.');
      loadDashboard();
      loadHistory();
    } catch (err: any) {
      notify(err?.message || 'Could not undo entry.', 'error');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await apiRequest<{ user: UserProfile }>('/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({ fullName: profileName, phone: profilePhone }),
      });
      onUserUpdate(res.user);
      notify('Profile updated.');
    } catch (err: any) {
      notify(err?.message || 'Failed to update profile.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const stats = dashboard?.stats;
  const subjects: SubjectBreakdown[] = stats?.subjects || [];
  const flags: any[] = dashboard?.flags || [];

  const pageTitle =
    tab === 'overview'
      ? 'Student Tap Pass'
      : tab === 'meetings'
        ? 'Teacher–Student Meetings'
        : tab === 'tests'
          ? 'Online Tests & Quizzes'
          : tab === 'history'
            ? 'Attendance History'
            : tab === 'leaderboard'
              ? 'Rankings & Leaderboards'
              : tab === 'notes'
                ? 'Study Notes & Score'
                : 'My Profile';

  const passPct = tapPass ? Math.max(0, Math.min(100, (tapPass.secondsRemaining / tapPass.rotationSeconds) * 100)) : 0;

  return (
    <AppShell
      user={user}
      navItems={STUDENT_NAV}
      activeTab={tab}
      onSelectTab={setTab}
      darkMode={darkMode}
      onToggleDark={onToggleDark}
      onLogout={onLogout}
      pageTitle={pageTitle}
    >
      {tab === 'overview' && (
        <div className="space-y-5">
          {stats?.overall.belowThreshold && (
            <div role="alert" className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-4 py-3.5 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <div className="text-sm">
                <p className="font-semibold text-red-800 dark:text-red-200">
                  Attendance below {stats.overall.threshold}% ({stats.overall.percentage.toFixed(1)}%)
                </p>
                <p className="text-red-700 dark:text-red-300 mt-0.5">
                  {stats.overall.guidanceMessage}
                </p>
              </div>
            </div>
          )}

          {/* Top Row: BEST-style Live NFC/Bluetooth Tap Pass + Overall Ring */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Digital Tap Pass Card (No 4-digit code!) */}
            <section className="lg:col-span-7 bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-800 text-white rounded-2xl p-5 sm:p-6 flex flex-col justify-between shadow-lg">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-100 inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    BEST-Style Live Tap ID Pass
                  </p>
                  <h2 className="text-xl sm:text-2xl font-bold mt-1 truncate">{user.fullName}</h2>
                  <p className="text-xs sm:text-sm font-mono text-blue-100 mt-0.5">
                    {user.rollNumber} · Div {user.divisionCode} · Tag {user.nfcTagId || '—'}
                  </p>
                </div>
                <div className="w-11 h-11 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
                  <Nfc className="w-6 h-6 text-white" />
                </div>
              </div>

              {/* Rotating Anti-Proxy Pass Token */}
              <div className="my-5 bg-white/10 border border-white/20 rounded-xl p-4">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-[11px] font-medium text-blue-100">
                    Signed anti-proxy pass (no code to type)
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-blue-100">
                    Refreshes in {tapPass?.secondsRemaining ?? 0}s
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <code className="font-mono text-xs sm:text-sm font-semibold tracking-wide truncate">
                    {tapPass?.token || 'Generating live pass...'}
                  </code>
                  <button
                    type="button"
                    onClick={copyPassToken}
                    className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 transition-colors shrink-0"
                    aria-label="Copy live tap pass token"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                </div>
                <div className="mt-3 h-1.5 bg-white/20 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-white transition-all duration-700"
                    style={{ width: `${passPct}%` }}
                  />
                </div>
              </div>

              {/* Active Session Direct Tap Controls */}
              {tapActiveSessions.length > 0 ? (
                <div className="space-y-2.5">
                  {tapActiveSessions.map((sess) => {
                    const alreadyDone = Boolean(sess.checkedInAt || sess.attendanceStatus === 'present');
                    return (
                      <div
                        key={sess.id}
                        className="bg-white text-slate-900 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold truncate">{sess.subjectName}</p>
                          <p className="text-xs text-slate-500 font-mono">
                            {sess.subjectCode} · Room {sess.roomCode} · {sess.teacherName}
                          </p>
                        </div>
                        {alreadyDone ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 shrink-0">
                            <CheckCircle2 className="w-4 h-4" />
                            Tapped Present
                          </span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={tapping}
                              onClick={() => performTapCheckIn('nfc_tap', sess.id)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60"
                            >
                              <Nfc className="w-3.5 h-3.5" />
                              Tap NFC
                            </button>
                            <button
                              type="button"
                              disabled={tapping}
                              onClick={() => performTapCheckIn('bluetooth_tap', sess.id)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white disabled:opacity-60"
                            >
                              <Bluetooth className="w-3.5 h-3.5" />
                              BT Tap
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-white/20 pt-3.5">
                  <p className="text-xs text-blue-100">
                    {nfcTagParam
                      ? `Tag ${nfcTagParam} detected — waiting for teacher to open Tap Machine.`
                      : 'Hold your phone near the teacher’s Tap Machine when class starts. No code needed.'}
                  </p>
                  <button
                    type="button"
                    onClick={handleBroadcastWebNfc}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-white text-blue-700 hover:bg-blue-50 shrink-0"
                  >
                    <Nfc className="w-3.5 h-3.5" />
                    Ready NFC Pass
                  </button>
                </div>
              )}
              {nfcResolution?.tag && (
                <p className="text-[11px] text-blue-100 mt-2">
                  Linked tag: {nfcResolution.tag.label} ({nfcResolution.tag.tagUid})
                </p>
              )}
            </section>

            {/* Overall Attendance Ring */}
            <SectionCard
              title="Overall Attendance"
              subtitle={`${stats?.divisionCode || user.divisionCode} · Rank #${dashboard?.rank ?? '—'} of ${dashboard?.divisionSize ?? '—'}`}
              className="lg:col-span-5 flex flex-col justify-between"
            >
              {stats ? (
                <div className="flex flex-col sm:flex-row items-center gap-6 py-2">
                  <AttendanceRing
                    percentage={stats.overall.percentage}
                    threshold={stats.overall.threshold}
                    label={stats.overall.belowThreshold ? 'Below 75%' : 'On Track'}
                    sublabel={`${stats.overall.attended}/${stats.overall.held}`}
                  />
                  <div className="flex-1 space-y-3 w-full text-sm">
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                      <span className="text-slate-500 dark:text-slate-400">Lectures held</span>
                      <span className="font-mono font-semibold tabular-nums">{stats.overall.held}</span>
                    </div>
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                      <span className="text-slate-500 dark:text-slate-400">Attended</span>
                      <span className="font-mono font-semibold tabular-nums text-blue-600 dark:text-blue-400">{stats.overall.attended}</span>
                    </div>
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                      <span className="text-slate-500 dark:text-slate-400">Absent</span>
                      <span className="font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-300">{stats.overall.absent}</span>
                    </div>
                    <p className={`text-xs font-medium ${stats.overall.belowThreshold ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                      {stats.overall.guidanceMessage}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="py-12 text-center text-sm text-slate-500">Loading attendance...</div>
              )}
            </SectionCard>
          </div>

          {/* Quick Jump Strip to New Features */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <button
              type="button"
              onClick={() => setTab('meetings')}
              className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-600 rounded-xl p-4 transition-colors"
            >
              <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400 text-xs font-semibold">
                <CalendarClock className="w-4 h-4" />
                Meetings
              </div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white mt-1">RSVP & Request 1-on-1</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Meet teachers online or in campus cabins.</p>
            </button>
            <button
              type="button"
              onClick={() => setTab('tests')}
              className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-600 rounded-xl p-4 transition-colors"
            >
              <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400 text-xs font-semibold">
                <FileCheck2 className="w-4 h-4" />
                Online Tests
              </div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white mt-1">MCQs & Multi-Select Quizzes</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Timed tests with instant grading & explanations.</p>
            </button>
            <button
              type="button"
              onClick={() => {
                setLbMode('notes');
                setTab('leaderboard');
              }}
              className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-600 rounded-xl p-4 transition-colors"
            >
              <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400 text-xs font-semibold">
                <Trophy className="w-4 h-4" />
                Notes Score Ranking
              </div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white mt-1">Earn points using notes</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Upload (+10), read (+3), download (+2), bonus (+4).</p>
            </button>
          </div>

          {/* Subject Chart & Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <SectionCard title="Subject Attendance Chart" subtitle="Compared against the 75% minimum requirement" className="lg:col-span-6">
              <div className="h-64 w-full">
                {subjects.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={subjects} margin={{ top: 10, right: 12, left: -16, bottom: 0 }}>
                      <XAxis dataKey="subjectCode" tick={{ fontSize: 12 }} stroke={darkMode ? '#94a3b8' : '#64748b'} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} stroke={darkMode ? '#94a3b8' : '#64748b'} />
                      <Tooltip
                        formatter={(value: any) => [`${Number(value).toFixed(1)}%`, 'Attendance']}
                        contentStyle={{
                          backgroundColor: darkMode ? '#0f172a' : '#ffffff',
                          borderColor: darkMode ? '#334155' : '#e2e8f0',
                          borderRadius: '8px',
                          fontSize: '12px',
                        }}
                      />
                      <ReferenceLine y={stats?.overall.threshold || 75} stroke="#DC2626" strokeDasharray="4 4" />
                      <Bar dataKey="percentage" radius={[6, 6, 0, 0]} maxBarSize={48}>
                        {subjects.map((entry) => (
                          <Cell key={entry.subjectId} fill={entry.belowThreshold ? '#DC2626' : '#2563EB'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <EmptyState title="No subjects found" description="Subjects assigned to your division will appear here." />
                )}
              </div>
            </SectionCard>

            <SectionCard title="Subject Breakdown" subtitle="Exact integer skip/attend calculations" className="lg:col-span-6">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      <th className="py-2 pr-3 font-medium">Subject</th>
                      <th className="py-2 px-2 font-medium text-right">Attended</th>
                      <th className="py-2 px-2 font-medium text-right">%</th>
                      <th className="py-2 pl-3 font-medium">Guidance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {subjects.map((s) => (
                      <tr key={s.subjectId}>
                        <td className="py-2.5 pr-3">
                          <p className="font-medium text-slate-900 dark:text-white">{s.subjectName}</p>
                          <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            {s.subjectCode}
                            {s.pastHeld > 0 ? ` · +${s.pastAttended}/${s.pastHeld} self-entered` : ''}
                          </p>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                          {s.attended}/{s.held}
                        </td>
                        <td className={`py-2.5 px-2 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${s.belowThreshold ? 'text-red-600 dark:text-red-400' : 'text-blue-600 dark:text-blue-400'}`}>
                          {s.percentage.toFixed(1)}%
                        </td>
                        <td className="py-2.5 pl-3 text-xs text-slate-600 dark:text-slate-400">
                          {s.guidanceMessage}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SectionCard>
          </div>

          {flags.length > 0 && (
            <SectionCard title="Proxy Flags on Your Account" subtitle="Flags are visible to you, your teachers, and college administration">
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {flags.map((f) => (
                  <div key={f.id} className="py-3 flex flex-wrap items-start justify-between gap-2 text-sm">
                    <div>
                      <p className="font-medium text-red-700 dark:text-red-400">{f.reason}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {f.flagType.replace(/_/g, ' ')}
                        {f.subjectCode ? ` · ${f.subjectCode}` : ''}
                        {f.sessionDate ? ` · ${f.sessionDate}` : ''}
                      </p>
                    </div>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{formatDateTime(f.createdAt)}</span>
                  </div>
                ))}
              </div>
            </SectionCard>
          )}
        </div>
      )}

      {tab === 'meetings' && <MeetingsPage user={user} notify={notify} />}

      {tab === 'tests' && <TestsPage user={user} notify={notify} />}

      {tab === 'history' && (
        <div className="space-y-5">
          <SectionCard
            title="Add Past Lectures"
            subtitle="Record lectures held before using this app (e.g. 10 held, 6 attended). Always labeled as self-entered to teachers and admin. Undoable the same day."
          >
            <form onSubmit={handleAddPast} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-3">
                <label htmlFor="past-subj" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Subject</label>
                <select
                  id="past-subj"
                  required
                  value={pastSubjectId}
                  onChange={(e) => setPastSubjectId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {subjects.map((s) => (
                    <option key={s.subjectId} value={s.subjectId}>{s.subjectCode} · {s.subjectName}</option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="past-held" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Held</label>
                <input
                  id="past-held"
                  type="number"
                  min={1}
                  required
                  value={pastHeld}
                  onChange={(e) => setPastHeld(e.target.value)}
                  placeholder="10"
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="past-att" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Attended</label>
                <input
                  id="past-att"
                  type="number"
                  min={0}
                  required
                  value={pastAttended}
                  onChange={(e) => setPastAttended(e.target.value)}
                  placeholder="6"
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="sm:col-span-3">
                <label htmlFor="past-note" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Note (optional)</label>
                <input
                  id="past-note"
                  type="text"
                  value={pastNote}
                  onChange={(e) => setPastNote(e.target.value)}
                  placeholder="Before app launch"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={addingPast}
                  className="w-full py-2 px-3 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white inline-flex items-center justify-center gap-1 disabled:opacity-60 whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add</span>
                </button>
              </div>
            </form>

            {historyData && historyData.pastLectures.length > 0 && (
              <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">Self-entered entries</p>
                {historyData.pastLectures.map((pl) => (
                  <div key={pl.id} className="flex flex-wrap items-center justify-between gap-2 text-sm py-2 border-b border-slate-100 dark:border-slate-800/60 last:border-0">
                    <div>
                      <span className="font-medium text-slate-900 dark:text-white">{pl.subjectCode}</span>
                      <span className="font-mono text-xs text-slate-600 dark:text-slate-400"> · {pl.attendedCount}/{pl.heldCount} attended · Self-entered on {pl.entryDate}</span>
                      {pl.note && <span className="text-xs text-slate-500"> · {pl.note}</span>}
                    </div>
                    {pl.canUndo ? (
                      <button
                        type="button"
                        onClick={() => handleUndoPast(pl.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                      >
                        <Undo2 className="w-3.5 h-3.5" />
                        <span>Undo (today)</span>
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400">Locked after entry day</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Attendance History"
            subtitle="Every finalized lecture recorded for your division"
            action={
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter by subject"
                  value={historySubjectFilter}
                  onChange={(e) => setHistorySubjectFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">All subjects</option>
                  {subjects.map((s) => (
                    <option key={s.subjectId} value={s.subjectId}>{s.subjectCode}</option>
                  ))}
                </select>
                <select
                  aria-label="Filter by status"
                  value={historyStatusFilter}
                  onChange={(e) => setHistoryStatusFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="all">All statuses</option>
                  <option value="present">Present</option>
                  <option value="absent">Absent</option>
                </select>
              </div>
            }
          >
            {historyData && historyData.records.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      <th className="py-2 pr-3 font-medium">Date</th>
                      <th className="py-2 px-3 font-medium">Subject</th>
                      <th className="py-2 px-3 font-medium">Teacher</th>
                      <th className="py-2 px-3 font-medium">Status</th>
                      <th className="py-2 pl-3 font-medium">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {historyData.records.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 pr-3 font-mono text-xs tabular-nums whitespace-nowrap">{r.recordDate}</td>
                        <td className="py-2.5 px-3">
                          <span className="font-medium text-slate-900 dark:text-white">{r.subjectName}</span>
                          <span className="text-xs font-mono text-slate-500"> · {r.subjectCode}</span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">{r.teacherName}</td>
                        <td className={`py-2.5 px-3 font-medium whitespace-nowrap ${r.status === 'present' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                          {r.status === 'present' ? 'Present' : 'Absent'}
                        </td>
                        <td className="py-2.5 pl-3 text-xs text-slate-500 dark:text-slate-400">
                          {r.source === 'spot_check_removed' ? 'Removed in spot-check' : r.reason || r.source.replace(/_/g, ' ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="No attendance records yet" description="Finalized lectures for your division will appear here." />
            )}
          </SectionCard>
        </div>
      )}

      {tab === 'leaderboard' && (
        <div className="space-y-5">
          <div className="inline-flex gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg" role="tablist" aria-label="Leaderboard category">
            <button
              type="button"
              role="tab"
              aria-selected={lbMode === 'attendance'}
              onClick={() => setLbMode('attendance')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
                lbMode === 'attendance'
                  ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Attendance Leaderboard
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={lbMode === 'notes'}
              onClick={() => setLbMode('notes')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
                lbMode === 'notes'
                  ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Notes Score Ranking
            </button>
          </div>

          {lbMode === 'notes' ? (
            <NotesLeaderboardView user={user} notify={notify} />
          ) : (
            <SectionCard
              title={lbScope === 'division' ? `Division ${user.divisionCode} Attendance Leaderboard` : 'College-Wide Attendance Leaderboard'}
              subtitle="Ranked by attendance percentage. Ties are broken by total lectures attended."
              action={
                <div className="inline-flex gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setLbScope('division')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md ${lbScope === 'division' ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}
                  >
                    My division
                  </button>
                  <button
                    type="button"
                    onClick={() => setLbScope('college')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md ${lbScope === 'college' ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}
                  >
                    All divisions
                  </button>
                </div>
              }
            >
              <Podium entries={leaderboard} highlightStudentId={user.id} />

              <div className="mt-6 overflow-x-auto border-t border-slate-200 dark:border-slate-800 pt-2">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      <th className="py-2 pr-3 font-medium">Rank</th>
                      <th className="py-2 px-3 font-medium">Student</th>
                      <th className="py-2 px-3 font-medium">Division</th>
                      <th className="py-2 px-3 font-medium text-right">Attended</th>
                      <th className="py-2 pl-3 font-medium text-right">Attendance %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {leaderboard.map((row) => {
                      const isMe = row.studentId === user.id;
                      return (
                        <tr key={row.studentId} className={isMe ? 'bg-blue-50/70 dark:bg-blue-950/30' : ''}>
                          <td className="py-2.5 pr-3 font-mono font-semibold tabular-nums">#{row.rank}</td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-2.5">
                              <Avatar name={row.fullName} size="sm" />
                              <div>
                                <p className="font-medium text-slate-900 dark:text-white">
                                  {row.fullName}{isMe ? ' (You)' : ''}
                                </p>
                                <p className="text-xs font-mono text-slate-500">{row.rollNumber}</p>
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">{row.divisionCode}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{row.attended}/{row.held}</td>
                          <td className={`py-2.5 pl-3 text-right font-mono font-semibold tabular-nums ${row.belowThreshold ? 'text-red-600 dark:text-red-400' : 'text-blue-600 dark:text-blue-400'}`}>
                            {row.percentage.toFixed(1)}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </SectionCard>
          )}
        </div>
      )}

      {tab === 'notes' && <NotesPage user={user} notify={notify} />}

      {tab === 'profile' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <SectionCard title="Student Profile" className="lg:col-span-5">
            <div className="flex items-center gap-4 mb-5">
              <Avatar name={user.fullName} size="xl" />
              <div>
                <h3 className="text-lg font-semibold text-slate-900 dark:text-white">{user.fullName}</h3>
                <p className="text-sm text-slate-500 dark:text-slate-400">{user.email}</p>
                <p className="text-xs font-mono text-blue-600 dark:text-blue-400 mt-0.5">
                  {user.rollNumber} · {user.divisionCode} · {user.classCode}
                </p>
              </div>
            </div>
            <dl className="space-y-3 text-sm border-t border-slate-200 dark:border-slate-800 pt-4">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Course</dt>
                <dd className="font-medium text-right">{user.courseName || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Class</dt>
                <dd className="font-medium text-right">{user.className || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Division & Room</dt>
                <dd className="font-medium text-right">{user.divisionCode} · {user.roomCode || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Assigned NFC Tag</dt>
                <dd className="font-mono text-xs text-right">{user.nfcTagId || 'Not assigned'}</dd>
              </div>
            </dl>
          </SectionCard>

          <SectionCard title="Update Contact Details" className="lg:col-span-7">
            <form onSubmit={handleSaveProfile} className="space-y-4 max-w-md">
              <div>
                <label htmlFor="prof-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Full name</label>
                <input
                  id="prof-name"
                  type="text"
                  required
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="prof-phone" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Phone number</label>
                <input
                  id="prof-phone"
                  type="tel"
                  value={profilePhone}
                  onChange={(e) => setProfilePhone(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <button
                type="submit"
                disabled={savingProfile}
                className="px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60"
              >
                {savingProfile ? 'Saving...' : 'Save changes'}
              </button>
            </form>
          </SectionCard>
        </div>
      )}
    </AppShell>
  );
}
