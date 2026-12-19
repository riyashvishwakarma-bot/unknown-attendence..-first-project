import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Radio,
  FileSpreadsheet,
  ClipboardEdit,
  BookOpen,
  User,
  Download,
  Shuffle,
  Check,
  X,
  Play,
  Maximize2,
  Copy,
  Flag,
  Search,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts';
import { apiRequest, downloadAuthorizedFile } from '../lib/api.ts';
import type { UserProfile } from '../types.ts';
import { AppShell, type NavItem } from '../components/AppShell.tsx';
import {
  Avatar,
  EmptyState,
  Modal,
  SectionCard,
  formatDateTime,
} from '../components/ui.tsx';
import { NotesPage } from './NotesPage.tsx';

const TEACHER_NAV: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'live', label: 'Live Class', icon: Radio },
  { id: 'corrections', label: 'Corrections', icon: ClipboardEdit },
  { id: 'reports', label: 'Reports', icon: FileSpreadsheet },
  { id: 'notes', label: 'Notes', icon: BookOpen },
  { id: 'profile', label: 'Profile', icon: User },
];

export function TeacherPortal({
  user,
  onUserUpdate,
  darkMode,
  onToggleDark,
  onLogout,
  notify,
}: {
  user: UserProfile;
  onUserUpdate: (u: UserProfile) => void;
  darkMode: boolean;
  onToggleDark: () => void;
  onLogout: () => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [tab, setTab] = useState('overview');
  const [dashboard, setDashboard] = useState<any>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [liveData, setLiveData] = useState<any>(null);
  const [projectorOpen, setProjectorOpen] = useState(false);

  // Start session form
  const [startAssignmentKey, setStartAssignmentKey] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('15');
  const [starting, setStarting] = useState(false);

  // Close session form
  const [headCount, setHeadCount] = useState('');
  const [closeNote, setCloseNote] = useState('');
  const [closing, setClosing] = useState(false);

  // Corrections tab
  const [historySessions, setHistorySessions] = useState<any[]>([]);
  const [corrSessionId, setCorrSessionId] = useState<number | null>(null);
  const [corrSessionData, setCorrSessionData] = useState<any>(null);
  const [corrModalStudent, setCorrModalStudent] = useState<any>(null);
  const [corrStatus, setCorrStatus] = useState<'present' | 'absent'>('present');
  const [corrReason, setCorrReason] = useState('');

  // Reports tab
  const [reports, setReports] = useState<any>(null);
  const [reportDivFilter, setReportDivFilter] = useState('');
  const [reportSearch, setReportSearch] = useState('');

  // Profile
  const [profileName, setProfileName] = useState(user.fullName);
  const [profilePhone, setProfilePhone] = useState(user.phone || '');

  const loadDashboard = useCallback(async () => {
    try {
      const res = await apiRequest('/api/teacher/dashboard');
      setDashboard(res);
      if (res.assignments?.length > 0 && !startAssignmentKey) {
        const first = res.assignments[0];
        setStartAssignmentKey(`${first.subjectId}:${first.divisionId}`);
      }
      if (res.activeSessions?.length > 0 && !selectedSessionId) {
        setSelectedSessionId(res.activeSessions[0].id);
      }
    } catch (err: any) {
      notify(err?.message || 'Could not load teacher dashboard.', 'error');
    }
  }, [notify, selectedSessionId, startAssignmentKey]);

  const loadLiveSession = useCallback(async (sid: number) => {
    try {
      const res = await apiRequest(`/api/teacher/sessions/${sid}/live`);
      setLiveData(res);
    } catch (err: any) {
      notify(err?.message || 'Could not load live session.', 'error');
    }
  }, [notify]);

  const loadReports = useCallback(async () => {
    try {
      const q = reportDivFilter ? `?divisionId=${reportDivFilter}` : '';
      const res = await apiRequest(`/api/teacher/reports${q}`);
      setReports(res);
    } catch (err: any) {
      notify(err?.message || 'Could not load reports.', 'error');
    }
  }, [reportDivFilter, notify]);

  const loadHistorySessions = useCallback(async () => {
    try {
      const res = await apiRequest<{ sessions: any[] }>('/api/teacher/history-sessions');
      setHistorySessions(res.sessions);
    } catch (err: any) {
      notify(err?.message || 'Could not load session history.', 'error');
    }
  }, [notify]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  // Poll live session every 2 seconds for instant rotating code & student request updates
  useEffect(() => {
    if (!selectedSessionId || (tab !== 'live' && !projectorOpen)) return;
    loadLiveSession(selectedSessionId);
    const interval = setInterval(() => loadLiveSession(selectedSessionId), 2000);
    return () => clearInterval(interval);
  }, [selectedSessionId, tab, projectorOpen, loadLiveSession]);

  useEffect(() => {
    if (tab === 'reports') loadReports();
    if (tab === 'corrections') loadHistorySessions();
  }, [tab, loadReports, loadHistorySessions]);

  useEffect(() => {
    if (corrSessionId) {
      apiRequest(`/api/teacher/sessions/${corrSessionId}/live`)
        .then((res) => setCorrSessionData(res))
        .catch(() => {});
    }
  }, [corrSessionId]);

  const handleStartSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!startAssignmentKey) return;
    const [subjectId, divisionId] = startAssignmentKey.split(':').map(Number);
    setStarting(true);
    try {
      const res = await apiRequest<{ id: number }>('/api/teacher/sessions', {
        method: 'POST',
        body: JSON.stringify({
          subjectId,
          divisionId,
          durationMinutes: Number(durationMinutes) || 15,
        }),
      });
      notify('Attendance session started.');
      setSelectedSessionId(res.id);
      setTab('live');
      loadDashboard();
      loadLiveSession(res.id);
    } catch (err: any) {
      if (err?.data?.sessionId) {
        setSelectedSessionId(err.data.sessionId);
        setTab('live');
      }
      notify(err?.message || 'Could not start session.', 'error');
    } finally {
      setStarting(false);
    }
  };

  const handleDecision = async (requestId: number, decision: 'approve' | 'reject') => {
    if (!selectedSessionId) return;
    try {
      await apiRequest(`/api/teacher/sessions/${selectedSessionId}/requests/${requestId}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      loadLiveSession(selectedSessionId);
      loadDashboard();
    } catch (err: any) {
      notify(err?.message || 'Failed to review request.', 'error');
    }
  };

  const handleApproveAll = async () => {
    if (!selectedSessionId) return;
    try {
      const res = await apiRequest<{ approvedCount: number }>(`/api/teacher/sessions/${selectedSessionId}/approve-all`, {
        method: 'POST',
      });
      notify(`Approved ${res.approvedCount} waiting request(s).`);
      loadLiveSession(selectedSessionId);
      loadDashboard();
    } catch (err: any) {
      notify(err?.message || 'Failed to approve all.', 'error');
    }
  };

  const handleManualMark = async (studentId: number, status: 'present' | 'absent') => {
    if (!selectedSessionId) return;
    try {
      await apiRequest(`/api/teacher/sessions/${selectedSessionId}/manual-mark`, {
        method: 'POST',
        body: JSON.stringify({ studentId, status }),
      });
      notify(`Marked student ${status}.`);
      loadLiveSession(selectedSessionId);
    } catch (err: any) {
      notify(err?.message || 'Could not update mark.', 'error');
    }
  };

  const handleStartSpotCheck = async () => {
    if (!selectedSessionId) return;
    try {
      await apiRequest(`/api/teacher/sessions/${selectedSessionId}/spot-check`, {
        method: 'POST',
      });
      notify('Spot-check generated (previously flagged students prioritized).');
      loadLiveSession(selectedSessionId);
    } catch (err: any) {
      notify(err?.message || 'Could not create spot-check.', 'error');
    }
  };

  const handleSpotCheckMark = async (spotCheckId: number, studentId: number, result: 'here' | 'not_here') => {
    if (!selectedSessionId) return;
    try {
      await apiRequest(`/api/teacher/sessions/${selectedSessionId}/spot-check/${spotCheckId}/mark`, {
        method: 'POST',
        body: JSON.stringify({ studentId, result }),
      });
      notify(
        result === 'not_here'
          ? 'Attendance removed and proxy flag added.'
          : 'Student confirmed physically present.'
      );
      loadLiveSession(selectedSessionId);
      loadDashboard();
    } catch (err: any) {
      notify(err?.message || 'Spot-check update failed.', 'error');
    }
  };

  const handleCloseSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSessionId) return;
    setClosing(true);
    try {
      const res = await apiRequest(`/api/teacher/sessions/${selectedSessionId}/close`, {
        method: 'POST',
        body: JSON.stringify({ headCount: Number(headCount), note: closeNote }),
      });
      notify(
        res.countMismatch
          ? `Class closed with count mismatch (head count ${res.headCountEntered} vs approved ${res.approvedCount}).`
          : `Class closed and saved for ${res.totalDivisionStudents} students.`
      );
      setHeadCount('');
      setCloseNote('');
      loadLiveSession(selectedSessionId);
      loadDashboard();
      loadHistorySessions();
    } catch (err: any) {
      notify(err?.message || 'Could not close session.', 'error');
    } finally {
      setClosing(false);
    }
  };

  const handleCancelSession = async () => {
    if (!selectedSessionId) return;
    try {
      await apiRequest(`/api/teacher/sessions/${selectedSessionId}/cancel`, { method: 'POST' });
      notify('Session cancelled (not counted in lectures held).');
      setSelectedSessionId(null);
      setLiveData(null);
      loadDashboard();
    } catch (err: any) {
      notify(err?.message || 'Could not cancel session.', 'error');
    }
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!corrSessionId || !corrModalStudent) return;
    try {
      await apiRequest(`/api/teacher/sessions/${corrSessionId}/correct`, {
        method: 'POST',
        body: JSON.stringify({
          studentId: corrModalStudent.studentId,
          status: corrStatus,
          reason: corrReason,
        }),
      });
      notify('Attendance corrected and logged in audit trail.');
      setCorrModalStudent(null);
      setCorrReason('');
      const refreshed = await apiRequest(`/api/teacher/sessions/${corrSessionId}/live`);
      setCorrSessionData(refreshed);
      loadDashboard();
    } catch (err: any) {
      notify(err?.message || 'Could not save correction.', 'error');
    }
  };

  const copyText = (text: string, label: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    notify(`${label} copied.`);
  };

  const stats = dashboard?.stats;
  const assignments: any[] = dashboard?.assignments || [];
  const activeSessions: any[] = dashboard?.activeSessions || [];
  const filteredStudentReports = (reports?.studentReports || []).filter((s: any) => {
    const q = reportSearch.trim().toLowerCase();
    if (!q) return true;
    return s.fullName.toLowerCase().includes(q) || s.rollNumber.toLowerCase().includes(q);
  });

  const pageTitle =
    tab === 'overview'
      ? 'Teacher Dashboard'
      : tab === 'live'
        ? 'Live Attendance Session'
        : tab === 'corrections'
          ? 'Attendance Corrections'
          : tab === 'reports'
            ? 'Class Reports & Flags'
            : tab === 'notes'
              ? 'Public Notes'
              : 'Teacher Profile';

  return (
    <AppShell
      user={user}
      navItems={TEACHER_NAV}
      activeTab={tab}
      onSelectTab={setTab}
      darkMode={darkMode}
      onToggleDark={onToggleDark}
      onLogout={onLogout}
      pageTitle={pageTitle}
      headerAction={
        activeSessions.length > 0 && tab !== 'live' ? (
          <button
            type="button"
            onClick={() => {
              setSelectedSessionId(activeSessions[0].id);
              setTab('live');
            }}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
          >
            Open live class
          </button>
        ) : undefined
      }
    >
      {tab === 'overview' && (
        <div className="space-y-5">
          {/* 5 KPI Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
            {[
              { label: 'Classes held', value: stats?.classesHeld ?? '—', tone: 'text-slate-900 dark:text-white' },
              { label: 'Avg present rate', value: stats ? `${stats.avgPresentRate.toFixed(1)}%` : '—', tone: 'text-blue-600 dark:text-blue-400' },
              { label: 'Students below 75%', value: stats?.studentsBelow75 ?? '—', tone: 'text-red-600 dark:text-red-400' },
              { label: 'Flags raised', value: stats?.flagsRaised ?? '—', tone: 'text-amber-700 dark:text-amber-400' },
              { label: 'Count mismatches', value: stats?.countMismatches ?? '—', tone: 'text-slate-900 dark:text-white' },
            ].map((kpi) => (
              <div key={kpi.label} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                <p className="text-xs text-slate-500 dark:text-slate-400">{kpi.label}</p>
                <p className={`font-mono text-2xl font-semibold tabular-nums mt-1 ${kpi.tone}`}>{kpi.value}</p>
              </div>
            ))}
          </div>

          {/* Start Session + Assigned Subjects */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <SectionCard
              title="Start Attendance Session"
              subtitle="Opens a timed session with a 30-second rotating class code and anti-proxy tools."
              className="lg:col-span-5"
            >
              <form onSubmit={handleStartSession} className="space-y-4">
                <div>
                  <label htmlFor="start-subj" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Assigned subject & division
                  </label>
                  <select
                    id="start-subj"
                    value={startAssignmentKey}
                    onChange={(e) => setStartAssignmentKey(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {assignments.map((a) => (
                      <option key={`${a.subjectId}:${a.divisionId}`} value={`${a.subjectId}:${a.divisionId}`}>
                        {a.divisionCode} · {a.subjectCode} — {a.subjectName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="start-dur" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Session time limit (minutes)
                  </label>
                  <input
                    id="start-dur"
                    type="number"
                    min={1}
                    max={60}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <button
                  type="submit"
                  disabled={starting || assignments.length === 0}
                  className="w-full py-2.5 px-4 rounded-lg text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white inline-flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <Play className="w-4 h-4" />
                  <span>{starting ? 'Starting...' : 'Start session'}</span>
                </button>
              </form>
            </SectionCard>

            <SectionCard title="Assigned Classes & Subjects" className="lg:col-span-7">
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {assignments.map((a) => (
                  <div key={a.id} className="py-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <div>
                      <p className="font-medium text-slate-900 dark:text-white">{a.subjectName}</p>
                      <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        {a.subjectCode} · {a.className} · Division {a.divisionCode} · Room {a.roomCode || 'TBD'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setStartAssignmentKey(`${a.subjectId}:${a.divisionId}`);
                      }}
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Select
                    </button>
                  </div>
                ))}
              </div>
            </SectionCard>
          </div>

          {/* Recent Sessions Table */}
          <SectionCard title="Recent Sessions">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-3 font-medium">Date</th>
                    <th className="py-2 px-3 font-medium">Subject</th>
                    <th className="py-2 px-3 font-medium">Division</th>
                    <th className="py-2 px-3 font-medium text-right">Present</th>
                    <th className="py-2 px-3 font-medium text-right">Head count</th>
                    <th className="py-2 pl-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {(dashboard?.recentSessions || []).map((s: any) => (
                    <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 pr-3 font-mono text-xs tabular-nums whitespace-nowrap">{s.sessionDate}</td>
                      <td className="py-2.5 px-3 font-medium whitespace-nowrap">{s.subjectCode} · {s.subjectName}</td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">{s.divisionCode}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{s.presentCount}/{s.totalCount}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {s.headCountEntered !== null ? (
                          <span className={s.countMismatch ? 'text-red-600 dark:text-red-400 font-semibold' : ''}>
                            {s.headCountEntered}{s.countMismatch ? ` (Δ${s.mismatchDelta > 0 ? '+' : ''}${s.mismatchDelta})` : ''}
                          </span>
                        ) : '—'}
                      </td>
                      <td className="py-2.5 pl-3">
                        {s.status === 'active' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSessionId(s.id);
                              setTab('live');
                            }}
                            className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            Live · Open
                          </button>
                        ) : (
                          <span className="text-xs text-slate-500 capitalize">{s.status}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}

      {tab === 'live' && (
        <div className="space-y-5">
          {!liveData || liveData.session.status !== 'active' ? (
            <SectionCard title="No active live session">
              <EmptyState
                title="Start a class to display the rotating code"
                description="Choose one of your assigned subjects from the Overview tab to open a timed session with live NFC check-in, approvals, random spot-checks, and head-count verification."
                action={
                  <button
                    type="button"
                    onClick={() => setTab('overview')}
                    className="px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700"
                  >
                    Go to Overview
                  </button>
                }
              />
            </SectionCard>
          ) : (
            <>
              {/* Live Code Projector Card + NFC Links */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                <section className="lg:col-span-5 bg-blue-600 text-white rounded-xl p-6 flex flex-col justify-between">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-medium text-blue-100">
                        {liveData.session.divisionCode} · Room {liveData.session.roomCode}
                      </p>
                      <h2 className="text-lg font-semibold mt-0.5">{liveData.session.subjectName}</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setProjectorOpen(true)}
                      className="p-2 rounded-lg bg-white/15 hover:bg-white/25 transition-colors"
                      aria-label="Open projector view"
                    >
                      <Maximize2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="py-5 text-center">
                    <p className="text-xs font-medium text-blue-100 mb-1">Current 4-digit class code</p>
                    <p className="font-mono text-6xl font-bold tracking-[0.22em] tabular-nums pl-[0.22em]">
                      {liveData.liveCode.code}
                    </p>
                    <div className="mt-4 h-2 bg-white/20 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-white transition-all duration-500"
                        style={{ width: `${(liveData.liveCode.secondsRemaining / liveData.liveCode.rotationSeconds) * 100}%` }}
                      />
                    </div>
                    <p className="text-xs font-mono text-blue-100 mt-2 tabular-nums">
                      Rotates in {liveData.liveCode.secondsRemaining}s · Session ends in {Math.floor(liveData.liveCode.expiresInSeconds / 60)}m {liveData.liveCode.expiresInSeconds % 60}s
                    </p>
                  </div>

                  <div className="space-y-1.5 text-xs text-blue-100 border-t border-white/20 pt-3">
                    {liveData.nfc.classroomTagUid && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono">Room NFC: ?nfc={liveData.nfc.classroomTagUid}</span>
                        <button
                          type="button"
                          onClick={() => copyText(`${window.location.origin}/?nfc=${liveData.nfc.classroomTagUid}`, 'Room NFC URL')}
                          className="p-1 hover:bg-white/15 rounded"
                          aria-label="Copy room NFC URL"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    {liveData.nfc.teacherTagUid && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono">Teacher NFC: ?nfc={liveData.nfc.teacherTagUid}</span>
                        <button
                          type="button"
                          onClick={() => copyText(`${window.location.origin}/?nfc=${liveData.nfc.teacherTagUid}`, 'Teacher NFC URL')}
                          className="p-1 hover:bg-white/15 rounded"
                          aria-label="Copy teacher NFC URL"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </section>

                {/* Head-count & Close Class + Pending Requests Summary */}
                <SectionCard
                  title="Close Class & Head Count"
                  subtitle="Compare physical students in the room with approved check-ins before finalizing."
                  className="lg:col-span-7 flex flex-col justify-between"
                >
                  <div className="grid grid-cols-3 gap-3 mb-4 text-center">
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                      <p className="text-xs text-slate-500 dark:text-slate-400">Waiting</p>
                      <p className="font-mono text-2xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                        {liveData.pendingRequests.length}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                      <p className="text-xs text-slate-500 dark:text-slate-400">Present</p>
                      <p className="font-mono text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {liveData.presentList.length}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                      <p className="text-xs text-slate-500 dark:text-slate-400">Not marked</p>
                      <p className="font-mono text-2xl font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                        {liveData.absentList.length}
                      </p>
                    </div>
                  </div>

                  <form onSubmit={handleCloseSession} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                    <div className="sm:col-span-3">
                      <label htmlFor="hc-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Head count
                      </label>
                      <input
                        id="hc-input"
                        type="number"
                        min={0}
                        required
                        value={headCount}
                        onChange={(e) => setHeadCount(e.target.value)}
                        placeholder={String(liveData.presentList.length)}
                        className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div className="sm:col-span-5">
                      <label htmlFor="hc-note" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Closing note (optional)
                      </label>
                      <input
                        id="hc-note"
                        type="text"
                        value={closeNote}
                        onChange={(e) => setCloseNote(e.target.value)}
                        placeholder="All present confirmed"
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div className="sm:col-span-4 flex gap-2">
                      <button
                        type="submit"
                        disabled={closing}
                        className="flex-1 py-2 px-3 rounded-lg text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap"
                      >
                        {closing ? 'Closing...' : 'Close class'}
                      </button>
                      <button
                        type="button"
                        onClick={handleCancelSession}
                        className="py-2 px-3 rounded-lg text-sm font-medium border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                </SectionCard>
              </div>

              {/* Pending Requests Queue */}
              <SectionCard
                title={`Waiting Requests (${liveData.pendingRequests.length})`}
                subtitle="Approve or reject student requests. Late codes from the previous 30-second slot are highlighted."
                action={
                  liveData.pendingRequests.length > 0 ? (
                    <button
                      type="button"
                      onClick={handleApproveAll}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap"
                    >
                      Approve all waiting
                    </button>
                  ) : undefined
                }
              >
                {liveData.pendingRequests.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400 py-4 text-center">
                    No waiting requests right now. Students entering the code will appear here automatically.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {liveData.pendingRequests.map((req: any) => (
                      <div key={req.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar name={req.studentName} size="sm" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                              {req.studentName} · <span className="font-mono text-xs">{req.rollNumber}</span>
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {req.nfcMethod.replace(/_/g, ' ')}
                              {req.isLateCode ? ' · Late code' : ''}
                              {req.flagCount > 0 ? ` · ${req.flagCount} proxy flag(s)` : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleDecision(req.id, 'approve')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDecision(req.id, 'reject')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                          >
                            <X className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </SectionCard>

              {/* Random Spot-Check Tool */}
              <SectionCard
                title="Random Spot-Check"
                subtitle="Picks 5 approved students (previously flagged students first). Marking Not here removes attendance and adds a proxy flag."
                action={
                  <button
                    type="button"
                    onClick={handleStartSpotCheck}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100"
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                    Pick 5 students
                  </button>
                }
              >
                {liveData.spotCheck ? (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {liveData.spotCheck.items.map((item: any) => (
                      <div key={item.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-sm">
                        <div>
                          <span className="font-medium text-slate-900 dark:text-white">{item.studentName}</span>
                          <span className="font-mono text-xs text-slate-500"> · {item.rollNumber}</span>
                          {item.wasPreviouslyFlagged ? (
                            <span className="text-xs font-medium text-red-600 dark:text-red-400"> · Previously flagged</span>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleSpotCheckMark(liveData.spotCheck.id, item.studentId, 'here')}
                            className={`px-3 py-1 rounded-md text-xs font-medium border ${
                              item.result === 'here'
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            Here
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSpotCheckMark(liveData.spotCheck.id, item.studentId, 'not_here')}
                            className={`px-3 py-1 rounded-md text-xs font-medium border ${
                              item.result === 'not_here'
                                ? 'bg-red-600 text-white border-red-600'
                                : 'border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400'
                            }`}
                          >
                            Not here
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    Approve students first, then click Pick 5 students to verify physical presence in the classroom.
                  </p>
                )}
              </SectionCard>

              {/* Full Division Roster (manual extra mark) */}
              <SectionCard title="Division Roster & Manual Marking" subtitle="Every manual mark records an entry in the audit log.">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                        <th className="py-2 pr-3 font-medium">Roll</th>
                        <th className="py-2 px-3 font-medium">Student</th>
                        <th className="py-2 px-3 font-medium">Status</th>
                        <th className="py-2 px-3 font-medium">Flags / Notes</th>
                        <th className="py-2 pl-3 font-medium text-right">Manual mark</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {liveData.roster.map((st: any) => (
                        <tr key={st.studentId}>
                          <td className="py-2 pr-3 font-mono text-xs tabular-nums">{st.rollNumber}</td>
                          <td className="py-2 px-3 font-medium">{st.fullName}</td>
                          <td className="py-2 px-3 text-xs font-medium">
                            {st.recordStatus === 'present' ? (
                              <span className="text-emerald-700 dark:text-emerald-400">Present</span>
                            ) : st.recordStatus === 'absent' ? (
                              <span className="text-red-600 dark:text-red-400">Absent</span>
                            ) : (
                              <span className="text-slate-400">Unmarked</span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-xs text-slate-500 dark:text-slate-400">
                            {st.flagCount > 0 && (
                              <span className="text-red-600 dark:text-red-400 font-medium inline-flex items-center gap-1 mr-2">
                                <Flag className="w-3 h-3" /> {st.flagCount} flag
                              </span>
                            )}
                            {st.locked ? 'Locked (3 tries) · ' : ''}
                            {st.isLateCode ? 'Late code · ' : ''}
                            {st.selfEnteredHeld > 0 ? 'Self-entered history' : ''}
                          </td>
                          <td className="py-2 pl-3 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => handleManualMark(st.studentId, 'present')}
                              className="px-2.5 py-1 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-950/40"
                            >
                              Present
                            </button>
                            <button
                              type="button"
                              onClick={() => handleManualMark(st.studentId, 'absent')}
                              className="px-2.5 py-1 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40"
                            >
                              Absent
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </SectionCard>
            </>
          )}
        </div>
      )}

      {tab === 'corrections' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <SectionCard title="Past Sessions" subtitle="Select a session to review or correct attendance" className="lg:col-span-5">
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[520px] overflow-y-auto">
              {historySessions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setCorrSessionId(s.id)}
                  className={`w-full text-left py-3 px-2 rounded-lg transition-colors ${corrSessionId === s.id ? 'bg-blue-50 dark:bg-blue-950/40' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'}`}
                >
                  <p className="text-sm font-medium text-slate-900 dark:text-white">
                    {s.subjectCode} · {s.divisionCode}
                  </p>
                  <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    {s.sessionDate} · {s.approvedCount} present · {s.status}
                    {s.countMismatch ? ' · Mismatch' : ''}
                  </p>
                </button>
              ))}
            </div>
          </SectionCard>

          <SectionCard
            title="Session Roster & Audit Trail"
            subtitle={corrSessionData ? `${corrSessionData.session.subjectName} · ${corrSessionData.session.sessionDate} (${corrSessionData.session.isSameDay ? 'Same day' : 'Older day — reason required'})` : 'Pick a session on the left'}
            className="lg:col-span-7"
          >
            {!corrSessionData ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-8 text-center">Select a session to inspect attendance records and make reasoned corrections.</p>
            ) : (
              <div className="space-y-5">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                        <th className="py-2 pr-3 font-medium">Roll</th>
                        <th className="py-2 px-3 font-medium">Student</th>
                        <th className="py-2 px-3 font-medium">Status</th>
                        <th className="py-2 pl-3 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {corrSessionData.roster.map((st: any) => (
                        <tr key={st.studentId}>
                          <td className="py-2 pr-3 font-mono text-xs">{st.rollNumber}</td>
                          <td className="py-2 px-3 font-medium">{st.fullName}</td>
                          <td className={`py-2 px-3 text-xs font-medium ${st.recordStatus === 'present' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                            {st.recordStatus || 'unmarked'}
                          </td>
                          <td className="py-2 pl-3 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setCorrModalStudent(st);
                                setCorrStatus(st.recordStatus === 'present' ? 'absent' : 'present');
                                setCorrReason('');
                              }}
                              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                            >
                              Correct
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {corrSessionData.auditTrail?.length > 0 && (
                  <div className="border-t border-slate-200 dark:border-slate-800 pt-4">
                    <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">Audit history</h3>
                    <div className="space-y-2 max-h-48 overflow-y-auto text-xs">
                      {corrSessionData.auditTrail.map((a: any) => (
                        <div key={a.id} className="text-slate-600 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800/50 pb-1.5">
                          <span className="font-medium text-slate-900 dark:text-white">{a.action.replace(/_/g, ' ')}</span>
                          <span> by {a.actorName}</span>
                          {a.reason ? <span> · {a.reason}</span> : null}
                          <span className="font-mono text-[11px] ml-2 text-slate-400">{formatDateTime(a.createdAt)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </SectionCard>
        </div>
      )}

      {tab === 'reports' && (
        <div className="space-y-5">
          <SectionCard
            title="Attendance Reports"
            subtitle="Per-subject averages, student attendance table, proxy flags, self-entered history, and count mismatches."
            action={
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter by division"
                  value={reportDivFilter}
                  onChange={(e) => setReportDivFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">All assigned divisions</option>
                  {(reports?.divisions || []).map((d: any) => (
                    <option key={d.divisionId} value={d.divisionId}>Division {d.divisionCode}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => downloadAuthorizedFile(`/api/teacher/reports/csv${reportDivFilter ? `?divisionId=${reportDivFilter}` : ''}`, 'teacher_attendance_report.csv')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download CSV
                </button>
              </div>
            }
          >
            {reports?.subjectReports?.length > 0 && (
              <div className="h-60 w-full mb-6">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={reports.subjectReports} margin={{ top: 10, right: 12, left: -16, bottom: 0 }}>
                    <XAxis dataKey="subjectCode" tick={{ fontSize: 12 }} stroke={darkMode ? '#94a3b8' : '#64748b'} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} stroke={darkMode ? '#94a3b8' : '#64748b'} />
                    <Tooltip formatter={(val: any) => [`${Number(val).toFixed(1)}%`, 'Avg present rate']} />
                    <ReferenceLine y={reports.threshold || 75} stroke="#DC2626" strokeDasharray="4 4" />
                    <Bar dataKey="avgPercentage" fill="#2563EB" radius={[6, 6, 0, 0]} maxBarSize={48} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            <div className="relative max-w-xs mb-3">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={reportSearch}
                onChange={(e) => setReportSearch(e.target.value)}
                placeholder="Search student or roll"
                className="w-full pl-9 pr-3 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                    <th className="py-2 pr-3 font-medium">Roll</th>
                    <th className="py-2 px-3 font-medium">Student</th>
                    <th className="py-2 px-3 font-medium">Div</th>
                    <th className="py-2 px-3 font-medium text-right">Attended</th>
                    <th className="py-2 px-3 font-medium text-right">%</th>
                    <th className="py-2 pl-3 font-medium">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {filteredStudentReports.map((s: any) => (
                    <tr key={s.studentId}>
                      <td className="py-2 pr-3 font-mono text-xs">{s.rollNumber}</td>
                      <td className="py-2 px-3 font-medium">{s.fullName}</td>
                      <td className="py-2 px-3 text-slate-500">{s.divisionCode}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{s.attended}/{s.held}</td>
                      <td className={`py-2 px-3 text-right font-mono font-semibold tabular-nums ${s.belowThreshold ? 'text-red-600 dark:text-red-400' : 'text-blue-600 dark:text-blue-400'}`}>
                        {s.percentage.toFixed(1)}%
                      </td>
                      <td className="py-2 pl-3 text-xs text-slate-500">
                        {s.pastHeld > 0 ? `Self-entered (${s.pastAttended}/${s.pastHeld}) · ` : ''}
                        {s.flagCount > 0 ? `${s.flagCount} proxy flag(s)` : 'Clear'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <SectionCard title="Flagged Students" subtitle="Raised by spot-checks or 3x wrong code lockouts">
              {(reports?.flaggedStudents || []).length === 0 ? (
                <p className="text-sm text-slate-500">No proxy flags recorded.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {reports.flaggedStudents.map((f: any) => (
                    <div key={f.id} className="py-2.5">
                      <p className="font-medium text-red-700 dark:text-red-400">{f.studentName} ({f.rollNumber})</p>
                      <p className="text-xs text-slate-600 dark:text-slate-400">{f.reason}</p>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>

            <SectionCard title="Count Mismatches & Self-Entered Past Lectures">
              <div className="space-y-4 text-sm">
                <div>
                  <h3 className="text-xs font-semibold text-slate-500 mb-1.5">Head-count mismatches</h3>
                  {(reports?.mismatches || []).length === 0 ? (
                    <p className="text-xs text-slate-500">None recorded.</p>
                  ) : (
                    reports.mismatches.map((m: any) => (
                      <p key={m.sessionId} className="text-xs py-1 text-slate-700 dark:text-slate-300">
                        {m.sessionDate} · {m.subjectCode} ({m.divisionCode}): head count <strong className="font-mono">{m.headCountEntered}</strong> vs approved <strong className="font-mono">{m.approvedCount}</strong> (Δ{m.mismatchDelta})
                      </p>
                    ))
                  )}
                </div>
                <div className="border-t border-slate-100 dark:border-slate-800 pt-3">
                  <h3 className="text-xs font-semibold text-slate-500 mb-1.5">Self-entered past lectures</h3>
                  {(reports?.selfEnteredEntries || []).length === 0 ? (
                    <p className="text-xs text-slate-500">None submitted.</p>
                  ) : (
                    reports.selfEnteredEntries.map((e: any) => (
                      <p key={e.id} className="text-xs py-1 text-slate-700 dark:text-slate-300">
                        {e.studentName} ({e.rollNumber}) · {e.subjectCode}: <span className="font-mono">{e.attendedCount}/{e.heldCount}</span> (self-entered {e.entryDate})
                      </p>
                    ))
                  )}
                </div>
              </div>
            </SectionCard>
          </div>
        </div>
      )}

      {tab === 'notes' && <NotesPage user={user} notify={notify} />}

      {tab === 'profile' && (
        <SectionCard title="Teacher Profile" className="max-w-xl">
          <div className="flex items-center gap-4 mb-5">
            <Avatar name={user.fullName} size="xl" />
            <div>
              <h3 className="text-lg font-semibold">{user.fullName}</h3>
              <p className="text-sm text-slate-500">{user.email}</p>
              <p className="text-xs font-mono text-blue-600 dark:text-blue-400">
                {user.employeeId || 'Faculty'} · NFC Tag: {dashboard?.teacherNfcTag || user.nfcTagId || '—'}
              </p>
            </div>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const res = await apiRequest<{ user: UserProfile }>('/api/auth/profile', {
                  method: 'PUT',
                  body: JSON.stringify({ fullName: profileName, phone: profilePhone }),
                });
                onUserUpdate(res.user);
                notify('Profile saved.');
              } catch (err: any) {
                notify(err?.message || 'Failed to update profile.', 'error');
              }
            }}
            className="space-y-4"
          >
            <div>
              <label htmlFor="t-name" className="block text-xs font-medium mb-1">Full name</label>
              <input
                id="t-name"
                type="text"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="t-phone" className="block text-xs font-medium mb-1">Phone</label>
              <input
                id="t-phone"
                type="tel"
                value={profilePhone}
                onChange={(e) => setProfilePhone(e.target.value)}
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <button type="submit" className="px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700">
              Save changes
            </button>
          </form>
        </SectionCard>
      )}

      {/* Fullscreen Projector Modal for Live Rotating Code */}
      <Modal
        open={projectorOpen && Boolean(liveData)}
        title="Projector Display — Rotating Class Code"
        onClose={() => setProjectorOpen(false)}
        maxWidth="max-w-2xl"
      >
        {liveData && (
          <div className="bg-blue-600 text-white rounded-xl p-10 text-center space-y-4">
            <p className="text-sm font-medium text-blue-100">
              {liveData.session.subjectName} · Division {liveData.session.divisionCode} · Room {liveData.session.roomCode}
            </p>
            <p className="font-mono text-7xl sm:text-8xl font-bold tracking-[0.22em] pl-[0.22em] tabular-nums">
              {liveData.liveCode.code}
            </p>
            <div className="h-3 bg-white/25 rounded-full overflow-hidden max-w-md mx-auto">
              <div
                className="h-full bg-white transition-all duration-500"
                style={{ width: `${(liveData.liveCode.secondsRemaining / liveData.liveCode.rotationSeconds) * 100}%` }}
              />
            </div>
            <p className="text-sm font-mono text-blue-100 tabular-nums">
              Changes in {liveData.liveCode.secondsRemaining}s · {liveData.pendingRequests.length} waiting · {liveData.presentList.length} approved
            </p>
          </div>
        )}
      </Modal>

      {/* Correction Modal */}
      <Modal
        open={Boolean(corrModalStudent)}
        title={`Correct attendance: ${corrModalStudent?.fullName || ''}`}
        onClose={() => setCorrModalStudent(null)}
      >
        <form onSubmit={handleSubmitCorrection} className="space-y-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Roll {corrModalStudent?.rollNumber} · Every correction is recorded permanently in the audit trail.
          </p>
          <div className="grid grid-cols-2 gap-2">
            {(['present', 'absent'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setCorrStatus(st)}
                className={`py-2 rounded-lg text-sm font-medium border capitalize ${
                  corrStatus === st
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
          <div>
            <label htmlFor="corr-reason" className="block text-xs font-medium mb-1">
              Mandatory reason
            </label>
            <textarea
              id="corr-reason"
              required
              minLength={3}
              rows={3}
              value={corrReason}
              onChange={(e) => setCorrReason(e.target.value)}
              placeholder="e.g. Student presented medical slip / verified lab duty"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCorrModalStudent(null)} className="px-4 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700">
              Save correction
            </button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
