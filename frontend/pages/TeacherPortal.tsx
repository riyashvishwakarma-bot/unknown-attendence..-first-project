import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Nfc,
  Bluetooth,
  CalendarClock,
  FileCheck2,
  FileSpreadsheet,
  ClipboardEdit,
  BookOpen,
  User,
  Download,
  Shuffle,
  Play,
  Copy,
  Flag,
  Search,
  Undo2,
  CheckCircle2,
  XCircle,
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
import { MeetingsPage } from './MeetingsPage.tsx';
import { TestsPage } from './TestsPage.tsx';

const TEACHER_NAV: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'live', label: 'Tap Machine', icon: Nfc },
  { id: 'meetings', label: 'Meetings', icon: CalendarClock },
  { id: 'tests', label: 'Tests', icon: FileCheck2 },
  { id: 'reports', label: 'Reports', icon: FileSpreadsheet },
  { id: 'corrections', label: 'Corrections', icon: ClipboardEdit },
  { id: 'notes', label: 'Notes', icon: BookOpen },
  { id: 'profile', label: 'Profile', icon: User },
];

function playBeep(kind: 'ok' | 'err') {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = kind === 'ok' ? 'sine' : 'square';
    osc.frequency.value = kind === 'ok' ? 880 : 240;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (kind === 'ok' ? 0.14 : 0.24));
  } catch {
    // ignore audio block
  }
}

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

  // Tap Machine scan state
  const [scanInput, setScanInput] = useState('');
  const [scanning, setScanning] = useState(false);
  const [nfcListening, setNfcListening] = useState(false);
  const [lastFlash, setLastFlash] = useState<{ ok: boolean; title: string; subtitle: string } | null>(null);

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
      notify(err?.message || 'Could not load live tap terminal.', 'error');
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

  // Poll Tap Machine session every 2.5s for instant student taps
  useEffect(() => {
    if (!selectedSessionId || tab !== 'live') return;
    loadLiveSession(selectedSessionId);
    const interval = setInterval(() => loadLiveSession(selectedSessionId), 2500);
    return () => clearInterval(interval);
  }, [selectedSessionId, tab, loadLiveSession]);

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

  const flashResult = (ok: boolean, title: string, subtitle: string) => {
    setLastFlash({ ok, title, subtitle });
    playBeep(ok ? 'ok' : 'err');
    setTimeout(() => {
      setLastFlash((cur) => (cur?.title === title && cur?.subtitle === subtitle ? null : cur));
    }, 3500);
  };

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
      notify('Tap Machine opened for attendance.');
      setSelectedSessionId(res.id);
      setTab('live');
      loadDashboard();
      loadLiveSession(res.id);
    } catch (err: any) {
      if (err?.data?.sessionId) {
        setSelectedSessionId(err.data.sessionId);
        setTab('live');
      }
      notify(err?.message || 'Could not start Tap Machine.', 'error');
    } finally {
      setStarting(false);
    }
  };

  const submitTapScan = async (payload: { passToken?: string; tagUid?: string; studentId?: number; method: 'nfc_tap' | 'bluetooth_tap' | 'teacher_pass_scan' }) => {
    if (!selectedSessionId) return;
    setScanning(true);
    try {
      const res = await apiRequest<{ student: { fullName: string; rollNumber: string }; checkedInAt: string }>(
        `/api/teacher/sessions/${selectedSessionId}/tap-scan`,
        { method: 'POST', body: JSON.stringify(payload) }
      );
      flashResult(
        true,
        `${res.student.fullName} — Present`,
        `${res.student.rollNumber} · Verified at ${new Date(res.checkedInAt).toLocaleTimeString()}`
      );
      setScanInput('');
      loadLiveSession(selectedSessionId);
      loadDashboard();
    } catch (err: any) {
      flashResult(false, 'Tap Rejected', err?.message || 'Could not verify tap.');
    } finally {
      setScanning(false);
    }
  };

  const handleScanForm = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = scanInput.trim();
    if (!raw) return;
    if (raw.startsWith('UA1.')) {
      submitTapScan({ passToken: raw, method: 'teacher_pass_scan' });
    } else {
      submitTapScan({ tagUid: raw, method: 'nfc_tap' });
    }
  };

  const handleStartWebNfcReader = async () => {
    if (!('NDEFReader' in window)) {
      notify('Direct Web NFC requires Android Chrome. You can paste/scan a student pass token or use USB NFC reader here.', 'error');
      return;
    }
    try {
      const ndef = new (window as any).NDEFReader();
      await ndef.scan();
      setNfcListening(true);
      notify('NFC Reader active — hold student phone or card to tap!');
      ndef.onreading = (event: any) => {
        const textRec = event.message?.records?.find((r: any) => r.recordType === 'text');
        if (textRec) {
          const decoded = new TextDecoder().decode(textRec.data);
          if (decoded.startsWith('UA1.')) {
            submitTapScan({ passToken: decoded, method: 'nfc_tap' });
            return;
          }
          submitTapScan({ tagUid: decoded.trim(), method: 'nfc_tap' });
        } else if (event.serialNumber) {
          submitTapScan({ tagUid: event.serialNumber, method: 'nfc_tap' });
        }
      };
    } catch {
      notify('Could not activate NFC reader on this device.', 'error');
    }
  };

  const handleBluetoothReader = async () => {
    if (typeof (navigator as any).bluetooth?.requestDevice !== 'function') {
      notify('Web Bluetooth is unavailable in this browser. Use Android Chrome / Desktop Chrome or tap directly on the roster below.', 'error');
      return;
    }
    try {
      const device = await (navigator as any).bluetooth.requestDevice({ acceptAllDevices: true });
      notify(`Paired nearby device: ${device.name || 'Student Phone'}. Tap student name below or scan their pass.`);
    } catch {
      notify('Bluetooth scan cancelled.', 'error');
    }
  };

  const handleUndoTap = async (studentId: number, name: string) => {
    if (!selectedSessionId) return;
    try {
      await apiRequest(`/api/teacher/sessions/${selectedSessionId}/tap-checkins/${studentId}`, {
        method: 'DELETE',
      });
      notify(`Removed tap check-in for ${name}.`);
      loadLiveSession(selectedSessionId);
      loadDashboard();
    } catch (err: any) {
      notify(err?.message || 'Could not undo tap.', 'error');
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
      await apiRequest(`/api/teacher/sessions/${selectedSessionId}/spot-check`, { method: 'POST' });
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
      notify(result === 'not_here' ? 'Attendance removed and proxy flag added.' : 'Student confirmed physically present.');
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
          ? `Class closed with count mismatch (head count ${res.headCountEntered} vs tapped ${res.approvedCount}).`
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
        ? 'NFC / Bluetooth Tap Machine'
        : tab === 'meetings'
          ? 'Teacher–Student Meetings'
          : tab === 'tests'
            ? 'Online Tests & Quizzes'
            : tab === 'corrections'
              ? 'Attendance Corrections'
              : tab === 'reports'
                ? 'Class Reports & Flags'
                : tab === 'notes'
                  ? 'Notes & Score Ranking'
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
            Open Tap Machine
          </button>
        ) : undefined
      }
    >
      {tab === 'overview' && (
        <div className="space-y-5">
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

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <SectionCard
              title="Open Tap Machine"
              subtitle="Starts a BEST-bus style NFC & Bluetooth attendance reader with anti-proxy device lock."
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
                    Window duration (minutes)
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
                  <span>{starting ? 'Opening...' : 'Start Tap Machine'}</span>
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
                      onClick={() => setStartAssignmentKey(`${a.subjectId}:${a.divisionId}`)}
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Select
                    </button>
                  </div>
                ))}
              </div>
            </SectionCard>
          </div>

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
            <SectionCard title="Tap Machine is Closed">
              <EmptyState
                title="Open a class to activate the NFC / Bluetooth Tap Machine"
                description="Choose one of your assigned subjects from Overview to begin accepting contactless student taps with zero codes."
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
              {/* BEST-Bus Style Tap Machine Terminal */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                <section
                  className={`lg:col-span-6 rounded-2xl p-6 text-white flex flex-col justify-between transition-colors shadow-lg ${
                    lastFlash
                      ? lastFlash.ok
                        ? 'bg-emerald-600'
                        : 'bg-red-600'
                      : 'bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-800'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-blue-100">
                        {liveData.session.divisionCode} · Room {liveData.session.roomCode}
                      </p>
                      <h2 className="text-xl font-bold mt-0.5">{liveData.session.subjectName}</h2>
                    </div>
                    <div className="text-right font-mono">
                      <p className="text-2xl font-bold tabular-nums">{liveData.presentList.length}/{liveData.roster.length}</p>
                      <p className="text-[11px] text-blue-100">Tapped in</p>
                    </div>
                  </div>

                  {/* Center Ready-to-Tap Display / Flash Confirmation */}
                  <div className="py-7 text-center space-y-2">
                    {lastFlash ? (
                      <>
                        {lastFlash.ok ? (
                          <CheckCircle2 className="w-12 h-12 mx-auto text-white" />
                        ) : (
                          <XCircle className="w-12 h-12 mx-auto text-white" />
                        )}
                        <p className="text-2xl font-bold">{lastFlash.title}</p>
                        <p className="text-sm text-white/90">{lastFlash.subtitle}</p>
                      </>
                    ) : (
                      <>
                        <div className="w-16 h-16 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center mx-auto">
                          <Nfc className="w-9 h-9 text-white" />
                        </div>
                        <p className="text-2xl font-bold pt-1">Ready to Tap</p>
                        <p className="text-xs text-blue-100 max-w-sm mx-auto">
                          Ask students to tap their phone/card here or scan their rotating Tap Pass token. No 4-digit code needed.
                        </p>
                      </>
                    )}
                  </div>

                  {/* Hardware Buttons + Pass/Tag Input */}
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={handleStartWebNfcReader}
                        className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-semibold transition-colors ${
                          nfcListening
                            ? 'bg-emerald-500 text-white'
                            : 'bg-white text-blue-700 hover:bg-blue-50'
                        }`}
                      >
                        <Nfc className="w-4 h-4" />
                        {nfcListening ? 'NFC Listening...' : 'Scan Student NFC'}
                      </button>
                      <button
                        type="button"
                        onClick={handleBluetoothReader}
                        className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-semibold bg-white/15 hover:bg-white/25 text-white border border-white/25"
                      >
                        <Bluetooth className="w-4 h-4" />
                        Bluetooth Reader
                      </button>
                    </div>

                    <form onSubmit={handleScanForm} className="flex gap-2">
                      <input
                        type="text"
                        value={scanInput}
                        onChange={(e) => setScanInput(e.target.value)}
                        placeholder="Scan/paste Tap Pass (UA1...) or Card UID (STU-DS-01)"
                        aria-label="Scan student tap pass or NFC card UID"
                        className="flex-1 min-w-0 px-3 py-2 rounded-lg text-xs font-mono bg-white/95 text-slate-900 placeholder:text-slate-400"
                      />
                      <button
                        type="submit"
                        disabled={scanning || !scanInput.trim()}
                        className="px-4 py-2 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white disabled:opacity-50 shrink-0"
                      >
                        Verify Tap
                      </button>
                    </form>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-blue-100 border-t border-white/20 pt-2.5">
                      {liveData.nfc.classroomTagUid && (
                        <button
                          type="button"
                          onClick={() => copyText(`${window.location.origin}/?nfc=${liveData.nfc.classroomTagUid}`, 'Room NFC URL')}
                          className="inline-flex items-center gap-1 font-mono hover:text-white"
                        >
                          <Copy className="w-3 h-3" />
                          Room tag: {liveData.nfc.classroomTagUid}
                        </button>
                      )}
                      {liveData.nfc.teacherTagUid && (
                        <button
                          type="button"
                          onClick={() => copyText(`${window.location.origin}/?nfc=${liveData.nfc.teacherTagUid}`, 'Teacher NFC URL')}
                          className="inline-flex items-center gap-1 font-mono hover:text-white"
                        >
                          <Copy className="w-3 h-3" />
                          Teacher tag: {liveData.nfc.teacherTagUid}
                        </button>
                      )}
                    </div>
                  </div>
                </section>

                {/* Close Class & Head Count Reconciliation */}
                <SectionCard
                  title="Close Class & Head Count"
                  subtitle="Compare physical students sitting in the room against verified taps before finalizing."
                  className="lg:col-span-6 flex flex-col justify-between"
                >
                  <div className="grid grid-cols-3 gap-3 mb-5 text-center">
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                      <p className="text-xs text-slate-500 dark:text-slate-400">Live Taps</p>
                      <p className="font-mono text-2xl font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                        {(liveData.tapCheckins || []).length}
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                      <p className="text-xs text-slate-500 dark:text-slate-400">Present</p>
                      <p className="font-mono text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {liveData.presentList.length}
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                      <p className="text-xs text-slate-500 dark:text-slate-400">Absent / Wait</p>
                      <p className="font-mono text-2xl font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                        {liveData.absentList.length}
                      </p>
                    </div>
                  </div>

                  <form onSubmit={handleCloseSession} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="hc-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Physical head count in room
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
                      <div>
                        <label htmlFor="hc-note" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Closing note (optional)
                        </label>
                        <input
                          id="hc-note"
                          type="text"
                          value={closeNote}
                          onChange={(e) => setCloseNote(e.target.value)}
                          placeholder="Head count matches taps"
                          className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={closing}
                        className="flex-1 py-2.5 px-4 rounded-lg text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white"
                      >
                        {closing ? 'Closing...' : 'Close & Finalize Class'}
                      </button>
                      <button
                        type="button"
                        onClick={handleCancelSession}
                        className="py-2.5 px-4 rounded-lg text-sm font-medium border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                </SectionCard>
              </div>

              {/* Live Tap Feed with 1-Tap Undo */}
              <SectionCard
                title={`Live Tap Feed (${(liveData.tapCheckins || []).length})`}
                subtitle="Verified contactless taps appear here immediately with 1-tap undo."
              >
                {(liveData.tapCheckins || []).length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400 py-3">
                    No student taps yet. Use Scan Student NFC, paste a student’s Tap Pass, or tap directly on the roster below.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {liveData.tapCheckins.map((tc: any) => (
                      <div key={tc.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar name={tc.studentName} size="sm" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                              {tc.studentName} · <span className="font-mono text-xs">{tc.rollNumber}</span>
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {tc.method.replace(/_/g, ' ')} · {new Date(tc.checkedInAt).toLocaleTimeString()}
                              {tc.flagCount > 0 ? ` · ${tc.flagCount} proxy flag(s)` : ''}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleUndoTap(tc.studentId, tc.studentName)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                          Undo
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </SectionCard>

              {/* Random Spot-Check Tool */}
              <SectionCard
                title="Random Spot-Check"
                subtitle="Picks 5 present students (previously flagged students first). Marking Not here removes attendance and adds a proxy flag."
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
                    Once students tap in, run a spot-check to confirm everyone is physically inside the room.
                  </p>
                )}
              </SectionCard>

              {/* Conductor-Style Roster Tap List */}
              <SectionCard title="Division Roster — Quick Tap" subtitle="Tap directly on a student if their phone battery is dead. Logged in audit trail.">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                        <th className="py-2 pr-3 font-medium">Roll</th>
                        <th className="py-2 px-3 font-medium">Student</th>
                        <th className="py-2 px-3 font-medium">Status</th>
                        <th className="py-2 px-3 font-medium">Flags</th>
                        <th className="py-2 pl-3 font-medium text-right">Conductor Tap</th>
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
                            {st.flagCount > 0 ? (
                              <span className="text-red-600 dark:text-red-400 font-medium inline-flex items-center gap-1">
                                <Flag className="w-3 h-3" /> {st.flagCount} flag
                              </span>
                            ) : '—'}
                          </td>
                          <td className="py-2 pl-3 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => submitTapScan({ studentId: st.studentId, method: 'nfc_tap' })}
                              className="px-2.5 py-1 rounded-md text-xs font-medium border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                            >
                              Tap Present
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

      {tab === 'meetings' && <MeetingsPage user={user} notify={notify} />}

      {tab === 'tests' && (
        <TestsPage user={user} notify={notify} teacherAssignments={assignments} />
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
            <SectionCard title="Flagged Students" subtitle="Raised by spot-checks or duplicate device taps">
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
                        {m.sessionDate} · {m.subjectCode} ({m.divisionCode}): head count <strong className="font-mono">{m.headCountEntered}</strong> vs tapped <strong className="font-mono">{m.approvedCount}</strong> (Δ{m.mismatchDelta})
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
            <label htmlFor="corr-reason" className="block text-xs font-medium mb-1">Mandatory reason</label>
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
