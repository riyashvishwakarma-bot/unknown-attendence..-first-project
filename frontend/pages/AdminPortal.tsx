import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Building2,
  ClipboardList,
  ShieldAlert,
  Settings,
  Plus,
  Trash2,
  Edit2,
  Download,
  Search,
  Copy,
  BookOpen,
  CalendarClock,
  FileCheck2,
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
  Modal,
  SectionCard,
  formatDateTime,
} from '../components/ui.tsx';
import { NotesPage } from './NotesPage.tsx';
import { MeetingsPage } from './MeetingsPage.tsx';
import { TestsPage } from './TestsPage.tsx';

const ADMIN_NAV: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'academics', label: 'Academics', icon: Building2 },
  { id: 'meetings', label: 'Meetings', icon: CalendarClock },
  { id: 'tests', label: 'Tests', icon: FileCheck2 },
  { id: 'attendance', label: 'Attendance', icon: ClipboardList },
  { id: 'audit', label: 'Audit Log', icon: ShieldAlert },
  { id: 'notes', label: 'Notes & Score', icon: BookOpen },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function AdminPortal({
  user,
  darkMode,
  onToggleDark,
  onLogout,
  notify,
}: {
  user: UserProfile;
  darkMode: boolean;
  onToggleDark: () => void;
  onLogout: () => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [tab, setTab] = useState('overview');
  const [dashboard, setDashboard] = useState<any>(null);
  const [academics, setAcademics] = useState<any>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [userRoleFilter, setUserRoleFilter] = useState('all');
  const [userSearch, setUserSearch] = useState('');

  // User modal
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<any>(null);
  const [uRole, setURole] = useState<'student' | 'teacher'>('student');
  const [uName, setUName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uRoll, setURoll] = useState('');
  const [uEmp, setUEmp] = useState('');
  const [uDivId, setUDivId] = useState('');
  const [uNfc, setUNfc] = useState('');

  // Academics quick forms
  const [newSubjCode, setNewSubjCode] = useState('');
  const [newSubjName, setNewSubjName] = useState('');
  const [newSubjDiv, setNewSubjDiv] = useState('');
  const [assignTeacherId, setAssignTeacherId] = useState('');
  const [assignSubjectId, setAssignSubjectId] = useState('');
  const [newTagUid, setNewTagUid] = useState('');
  const [newTagType, setNewTagType] = useState<'classroom' | 'teacher'>('classroom');
  const [newTagLabel, setNewTagLabel] = useState('');
  const [newTagRoom, setNewTagRoom] = useState('');
  const [newTagDivId, setNewTagDivId] = useState('');
  const [newTagTeacherId, setNewTagTeacherId] = useState('');

  // Read-only attendance & reasoned correction
  const [sessions, setSessions] = useState<any[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [sessionDetail, setSessionDetail] = useState<any>(null);
  const [corrRecord, setCorrRecord] = useState<any>(null);
  const [corrStatus, setCorrStatus] = useState<'present' | 'absent'>('present');
  const [corrReason, setCorrReason] = useState('');

  // Audit & settings
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [settings, setSettings] = useState<any>(null);

  const loadDashboard = useCallback(async () => {
    try {
      const res = await apiRequest('/api/admin/dashboard');
      setDashboard(res);
    } catch (err: any) {
      notify(err?.message || 'Could not load admin dashboard.', 'error');
    }
  }, [notify]);

  const loadAcademics = useCallback(async () => {
    try {
      const res = await apiRequest('/api/admin/academics');
      setAcademics(res);
      if (res.divisions?.[0] && !newSubjDiv) setNewSubjDiv(String(res.divisions[0].id));
      if (res.subjects?.[0] && !assignSubjectId) setAssignSubjectId(String(res.subjects[0].id));
    } catch (err: any) {
      notify(err?.message || 'Could not load academics.', 'error');
    }
  }, [assignSubjectId, newSubjDiv, notify]);

  const loadUsers = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (userRoleFilter !== 'all') params.set('role', userRoleFilter);
      if (userSearch.trim()) params.set('q', userSearch.trim());
      const res = await apiRequest<{ users: any[] }>(`/api/admin/users?${params.toString()}`);
      setUsers(res.users);
    } catch (err: any) {
      notify(err?.message || 'Could not load users.', 'error');
    }
  }, [notify, userRoleFilter, userSearch]);

  const loadAttendanceSessions = useCallback(async () => {
    try {
      const res = await apiRequest<{ sessions: any[] }>('/api/admin/attendance/sessions');
      setSessions(res.sessions);
    } catch (err: any) {
      notify(err?.message || 'Could not load sessions.', 'error');
    }
  }, [notify]);

  const loadAudit = useCallback(async () => {
    try {
      const res = await apiRequest<{ logs: any[] }>('/api/admin/audit-logs?limit=120');
      setAuditLogs(res.logs);
    } catch (err: any) {
      notify(err?.message || 'Could not load audit log.', 'error');
    }
  }, [notify]);

  const loadSettings = useCallback(async () => {
    try {
      const res = await apiRequest('/api/admin/settings');
      setSettings(res);
    } catch (err: any) {
      notify(err?.message || 'Could not load settings.', 'error');
    }
  }, [notify]);

  useEffect(() => {
    loadDashboard();
    loadAcademics();
  }, [loadDashboard, loadAcademics]);

  useEffect(() => {
    if (tab === 'users' || tab === 'academics') loadUsers();
    if (tab === 'attendance') loadAttendanceSessions();
    if (tab === 'audit') loadAudit();
    if (tab === 'settings') loadSettings();
  }, [tab, loadUsers, loadAttendanceSessions, loadAudit, loadSettings]);

  useEffect(() => {
    if (selectedSessionId) {
      apiRequest(`/api/admin/attendance/sessions/${selectedSessionId}`)
        .then((res) => setSessionDetail(res))
        .catch(() => {});
    }
  }, [selectedSessionId]);

  const openAddUser = () => {
    setEditingUser(null);
    setURole('student');
    setUName('');
    setUEmail('');
    setUPassword('');
    setURoll('');
    setUEmp('');
    setUDivId(academics?.divisions?.[0] ? String(academics.divisions[0].id) : '');
    setUNfc('');
    setUserModalOpen(true);
  };

  const openEditUser = (u: any) => {
    setEditingUser(u);
    setURole(u.role);
    setUName(u.fullName);
    setUEmail(u.email);
    setUPassword('');
    setURoll(u.rollNumber || '');
    setUEmp(u.employeeId || '');
    setUDivId(u.divisionId ? String(u.divisionId) : '');
    setUNfc(u.nfcTagId || '');
    setUserModalOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const divObj = academics?.divisions?.find((d: any) => String(d.id) === uDivId);
      const payload: any = {
        fullName: uName,
        email: uEmail,
        phone: null,
        nfcTagId: uNfc || null,
      };
      if (uPassword) payload.password = uPassword;
      if (uRole === 'student') {
        payload.rollNumber = uRoll;
        payload.divisionId = uDivId ? Number(uDivId) : null;
        payload.classId = divObj?.classId ?? null;
        payload.courseId = divObj?.courseId ?? null;
      } else {
        payload.employeeId = uEmp;
      }

      if (editingUser) {
        await apiRequest(`/api/admin/users/${editingUser.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        notify('Account updated.');
      } else {
        await apiRequest('/api/admin/users', {
          method: 'POST',
          body: JSON.stringify({ role: uRole, password: uPassword, ...payload }),
        });
        notify('Account created.');
      }
      setUserModalOpen(false);
      loadUsers();
      loadDashboard();
    } catch (err: any) {
      notify(err?.message || 'Could not save user.', 'error');
    }
  };

  const handleDeleteUser = async (u: any) => {
    try {
      await apiRequest(`/api/admin/users/${u.id}`, { method: 'DELETE' });
      notify(`Deleted ${u.fullName}.`);
      loadUsers();
      loadDashboard();
    } catch (err: any) {
      notify(err?.message || 'Could not delete user.', 'error');
    }
  };

  const handleAddSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/subjects', {
        method: 'POST',
        body: JSON.stringify({ code: newSubjCode, name: newSubjName, divisionId: Number(newSubjDiv) }),
      });
      notify('Subject added.');
      setNewSubjCode('');
      setNewSubjName('');
      loadAcademics();
    } catch (err: any) {
      notify(err?.message || 'Could not add subject.', 'error');
    }
  };

  const handleAssignTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/assignments', {
        method: 'POST',
        body: JSON.stringify({ teacherId: Number(assignTeacherId), subjectId: Number(assignSubjectId) }),
      });
      notify('Teacher assigned.');
      loadAcademics();
    } catch (err: any) {
      notify(err?.message || 'Could not assign teacher.', 'error');
    }
  };

  const handleAddNfcTag = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/nfc-tags', {
        method: 'POST',
        body: JSON.stringify({
          tagUid: newTagUid,
          tagType: newTagType,
          label: newTagLabel,
          roomCode: newTagType === 'classroom' ? newTagRoom : null,
          divisionId: newTagType === 'classroom' && newTagDivId ? Number(newTagDivId) : null,
          teacherId: newTagType === 'teacher' && newTagTeacherId ? Number(newTagTeacherId) : null,
        }),
      });
      notify('NFC tag registered.');
      setNewTagUid('');
      setNewTagLabel('');
      setNewTagRoom('');
      loadAcademics();
    } catch (err: any) {
      notify(err?.message || 'Could not add NFC tag.', 'error');
    }
  };

  const handleAdminCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSessionId || !corrRecord) return;
    try {
      await apiRequest(`/api/admin/attendance/sessions/${selectedSessionId}/correct`, {
        method: 'POST',
        body: JSON.stringify({
          studentId: corrRecord.studentId,
          status: corrStatus,
          reason: corrReason,
        }),
      });
      notify('Attendance corrected with mandatory reason logged.');
      setCorrRecord(null);
      setCorrReason('');
      const refreshed = await apiRequest(`/api/admin/attendance/sessions/${selectedSessionId}`);
      setSessionDetail(refreshed);
      loadAudit();
    } catch (err: any) {
      notify(err?.message || 'Correction failed.', 'error');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    try {
      await apiRequest('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      notify('System settings saved.');
      loadDashboard();
    } catch (err: any) {
      notify(err?.message || 'Could not save settings.', 'error');
    }
  };

  const summary = dashboard?.summary;
  const teachersList = users.filter((u) => u.role === 'teacher');

  const pageTitle =
    tab === 'overview'
      ? 'College Overview'
      : tab === 'users'
        ? 'Manage Users'
        : tab === 'academics'
          ? 'Courses, Subjects & NFC'
          : tab === 'meetings'
            ? 'College Meetings Overview'
            : tab === 'tests'
              ? 'Online Tests Overview'
              : tab === 'attendance'
                ? 'Attendance Records'
                : tab === 'audit'
                  ? 'Audit Log'
                  : tab === 'notes'
                    ? 'Public Notes & Score Ranking'
                    : 'System Settings';

  return (
    <AppShell
      user={user}
      navItems={ADMIN_NAV}
      activeTab={tab}
      onSelectTab={setTab}
      darkMode={darkMode}
      onToggleDark={onToggleDark}
      onLogout={onLogout}
      pageTitle={pageTitle}
      headerAction={
        <button
          type="button"
          onClick={() => downloadAuthorizedFile('/api/admin/reports/csv', 'college_attendance_report.csv')}
          className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          Export CSV
        </button>
      }
    >
      {tab === 'overview' && (
        <div className="space-y-5">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
            {[
              { label: 'Total students', value: summary?.totalStudents ?? '—', sub: `${summary?.totalTeachers ?? 0} teachers` },
              { label: 'College avg %', value: summary ? `${summary.avgPercentage.toFixed(1)}%` : '—', sub: `${summary?.below75 ?? 0} below ${dashboard?.threshold ?? 75}%` },
              { label: 'Lectures today', value: summary?.lecturesToday ?? '—', sub: `${summary?.countMismatches ?? 0} count mismatches` },
              { label: 'Proxy flags', value: summary?.totalFlags ?? '—', sub: `Notes: ${summary?.notesCounts?.publicCount ?? 0} pub / ${summary?.notesCounts?.privateCount ?? 0} priv` },
            ].map((kpi) => (
              <div key={kpi.label} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                <p className="text-xs text-slate-500 dark:text-slate-400">{kpi.label}</p>
                <p className="font-mono text-2xl font-semibold tabular-nums mt-1 text-slate-900 dark:text-white">{kpi.value}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{kpi.sub}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Division Avg Chart */}
            <SectionCard title="Average Attendance by Division" subtitle="DS, CS, and IT comparison" className="lg:col-span-6">
              <div className="h-64 w-full">
                {(dashboard?.divisionBreakdown || []).length > 0 && (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={dashboard.divisionBreakdown} margin={{ top: 10, right: 12, left: -16, bottom: 0 }}>
                      <XAxis dataKey="code" tick={{ fontSize: 12 }} stroke={darkMode ? '#94a3b8' : '#64748b'} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} stroke={darkMode ? '#94a3b8' : '#64748b'} />
                      <Tooltip formatter={(val: any) => [`${Number(val).toFixed(1)}%`, 'Average']} />
                      <ReferenceLine y={dashboard?.threshold || 75} stroke="#DC2626" strokeDasharray="4 4" />
                      <Bar dataKey="avgPercentage" fill="#2563EB" radius={[6, 6, 0, 0]} maxBarSize={64} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
              <div className="grid grid-cols-3 gap-3 mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                {(dashboard?.divisionBreakdown || []).map((d: any) => (
                  <div key={d.code}>
                    <p className="font-semibold text-slate-900 dark:text-white">{d.code} · {d.studentCount} students</p>
                    <p className="font-mono text-slate-500">{d.avgPercentage.toFixed(1)}% avg · {d.belowThresholdCount} below</p>
                  </div>
                ))}
              </div>
            </SectionCard>

            {/* Top 5 Students & Topper */}
            <SectionCard
              title="Top 5 Students"
              subtitle={dashboard?.topper ? `College topper: ${dashboard.topper.fullName} (${dashboard.topper.percentage.toFixed(1)}%)` : 'Overall leaderboard'}
              className="lg:col-span-6"
            >
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {(dashboard?.top5 || []).map((st: any) => (
                  <div key={st.studentId} className="py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono text-sm font-semibold text-slate-500 w-6">#{st.rank}</span>
                      <Avatar name={st.fullName} size="sm" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{st.fullName}</p>
                        <p className="text-xs font-mono text-slate-500">{st.rollNumber} · {st.divisionCode} · {st.attended}/{st.held}</p>
                      </div>
                    </div>
                    <span className="font-mono font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                      {st.percentage.toFixed(1)}%
                    </span>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                Privacy notice: Admin sees only aggregate note counts ({summary?.notesCounts?.publicCount ?? 0} public, {summary?.notesCounts?.privateCount ?? 0} private) and cannot open private student notes.
              </p>
            </SectionCard>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <SectionCard title="Recent Proxy Flags">
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {(dashboard?.recentFlags || []).map((f: any) => (
                  <div key={f.id} className="py-2.5">
                    <p className="font-medium text-red-700 dark:text-red-400">{f.studentName} ({f.rollNumber})</p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{f.reason}</p>
                  </div>
                ))}
              </div>
            </SectionCard>

            <SectionCard title="Head-Count Mismatches">
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {(dashboard?.recentMismatches || []).length === 0 ? (
                  <p className="text-xs text-slate-500">No mismatches recorded.</p>
                ) : (
                  dashboard.recentMismatches.map((m: any) => (
                    <div key={m.sessionId} className="py-2.5">
                      <p className="font-medium text-slate-900 dark:text-white">
                        {m.subjectCode} · {m.divisionCode} · {m.teacherName}
                      </p>
                      <p className="text-xs font-mono text-slate-500">
                        {m.sessionDate} · Head count {m.headCountEntered} vs approved {m.approvedCount} (Δ{m.mismatchDelta})
                      </p>
                    </div>
                  ))
                )}
              </div>
            </SectionCard>
          </div>
        </div>
      )}

      {tab === 'users' && (
        <SectionCard
          title="Student & Teacher Accounts"
          subtitle="Create, edit, assign NFC tags, or remove accounts."
          action={
            <button
              type="button"
              onClick={openAddUser}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700"
            >
              <Plus className="w-3.5 h-3.5" />
              Add user
            </button>
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="inline-flex gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(['all', 'student', 'teacher'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setUserRoleFilter(r)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize ${userRoleFilter === r ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}
                >
                  {r}
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search name, email, roll"
                className="w-full pl-9 pr-3 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                  <th className="py-2 pr-3 font-medium">Name</th>
                  <th className="py-2 px-3 font-medium">Role</th>
                  <th className="py-2 px-3 font-medium">ID / Division</th>
                  <th className="py-2 px-3 font-medium">NFC Tag</th>
                  <th className="py-2 pl-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 pr-3">
                      <p className="font-medium text-slate-900 dark:text-white">{u.fullName}</p>
                      <p className="text-xs text-slate-500">{u.email}</p>
                    </td>
                    <td className="py-2.5 px-3 text-xs capitalize text-slate-600 dark:text-slate-400">{u.role}</td>
                    <td className="py-2.5 px-3 font-mono text-xs">
                      {u.role === 'student' ? `${u.rollNumber} · ${u.divisionCode}` : u.employeeId || '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-500">{u.nfcTagId || '—'}</td>
                    <td className="py-2.5 pl-3 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        onClick={() => openEditUser(u)}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                        aria-label={`Edit ${u.fullName}`}
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteUser(u)}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                        aria-label={`Delete ${u.fullName}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {tab === 'academics' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <SectionCard title="Divisions & Subjects">
              <div className="space-y-3 mb-4">
                {(academics?.divisions || []).map((d: any) => (
                  <div key={d.id} className="text-sm border-b border-slate-100 dark:border-slate-800 pb-2">
                    <p className="font-semibold">
                      Division {d.code} · {d.name} <span className="font-mono text-xs font-normal text-slate-500">· Room {d.roomCode} · {d.studentCount} students</span>
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {(academics?.subjects || []).filter((s: any) => s.divisionId === d.id).map((s: any) => `${s.code} (${s.name})`).join(' · ')}
                    </p>
                  </div>
                ))}
              </div>
              <form onSubmit={handleAddSubject} className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-2">
                <input
                  required
                  value={newSubjCode}
                  onChange={(e) => setNewSubjCode(e.target.value)}
                  placeholder="Code"
                  className="sm:col-span-3 px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <input
                  required
                  value={newSubjName}
                  onChange={(e) => setNewSubjName(e.target.value)}
                  placeholder="Subject name"
                  className="sm:col-span-4 px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <select
                  value={newSubjDiv}
                  onChange={(e) => setNewSubjDiv(e.target.value)}
                  className="sm:col-span-3 px-2 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {(academics?.divisions || []).map((d: any) => (
                    <option key={d.id} value={d.id}>{d.code}</option>
                  ))}
                </select>
                <button type="submit" className="sm:col-span-2 px-2.5 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700">
                  Add
                </button>
              </form>
            </SectionCard>

            <SectionCard title="Teacher Assignments">
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto mb-4 text-xs">
                {(academics?.assignments || []).map((a: any) => (
                  <div key={a.id} className="py-2 flex items-center justify-between gap-2">
                    <span>
                      <strong>{a.teacherName}</strong> · {a.subjectCode} ({a.divisionCode})
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/admin/assignments/${a.id}`, { method: 'DELETE' });
                        loadAcademics();
                      }}
                      className="text-red-600 hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
              <form onSubmit={handleAssignTeacher} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <select
                  required
                  value={assignTeacherId}
                  onChange={(e) => setAssignTeacherId(e.target.value)}
                  className="sm:col-span-5 px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">Select teacher</option>
                  {teachersList.map((t) => (
                    <option key={t.id} value={t.id}>{t.fullName}</option>
                  ))}
                </select>
                <select
                  required
                  value={assignSubjectId}
                  onChange={(e) => setAssignSubjectId(e.target.value)}
                  className="sm:col-span-5 px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {(academics?.subjects || []).map((s: any) => (
                    <option key={s.id} value={s.id}>{s.code} · {s.name}</option>
                  ))}
                </select>
                <button type="submit" className="sm:col-span-2 px-2.5 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700">
                  Assign
                </button>
              </form>
            </SectionCard>
          </div>

          <SectionCard title="NFC Tags (Classroom & Teacher)" subtitle="Copy any URL to write onto an NTAG213/215 NFC sticker.">
            <div className="divide-y divide-slate-100 dark:divide-slate-800 mb-4 text-sm">
              {(academics?.nfcTags || []).map((t: any) => (
                <div key={t.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-slate-900 dark:text-white">
                      {t.label} <span className="font-mono text-xs text-blue-600 dark:text-blue-400">· {t.tagUid}</span>
                    </p>
                    <p className="text-xs text-slate-500 capitalize">
                      {t.tagType} tag
                      {t.roomCode ? ` · Room ${t.roomCode}` : ''}
                      {t.teacherName ? ` · ${t.teacherName}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(`${window.location.origin}/?nfc=${t.tagUid}`);
                        notify('NFC URL copied.');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Copy className="w-3 h-3" />
                      Copy URL
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/admin/nfc-tags/${t.id}`, { method: 'DELETE' });
                        loadAcademics();
                      }}
                      className="text-xs text-red-600 hover:underline"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <form onSubmit={handleAddNfcTag} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                required
                value={newTagUid}
                onChange={(e) => setNewTagUid(e.target.value)}
                placeholder="Tag UID"
                className="sm:col-span-2 px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                required
                value={newTagLabel}
                onChange={(e) => setNewTagLabel(e.target.value)}
                placeholder="Label"
                className="sm:col-span-3 px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <select
                value={newTagType}
                onChange={(e) => setNewTagType(e.target.value as 'classroom' | 'teacher')}
                className="sm:col-span-2 px-2 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="classroom">Classroom</option>
                <option value="teacher">Teacher</option>
              </select>
              {newTagType === 'classroom' ? (
                <>
                  <input
                    value={newTagRoom}
                    onChange={(e) => setNewTagRoom(e.target.value)}
                    placeholder="Room"
                    className="sm:col-span-1 px-2 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <select
                    value={newTagDivId}
                    onChange={(e) => setNewTagDivId(e.target.value)}
                    className="sm:col-span-2 px-2 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="">Division</option>
                    {(academics?.divisions || []).map((d: any) => (
                      <option key={d.id} value={d.id}>{d.code}</option>
                    ))}
                  </select>
                </>
              ) : (
                <select
                  value={newTagTeacherId}
                  onChange={(e) => setNewTagTeacherId(e.target.value)}
                  className="sm:col-span-3 px-2 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">Select teacher</option>
                  {teachersList.map((t) => (
                    <option key={t.id} value={t.id}>{t.fullName}</option>
                  ))}
                </select>
              )}
              <button type="submit" className="sm:col-span-2 px-3 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700">
                Add tag
              </button>
            </form>
          </SectionCard>
        </div>
      )}

      {tab === 'attendance' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <SectionCard title="All Sessions (Read-Only)" subtitle="Select a session to inspect or make a reasoned correction." className="lg:col-span-5">
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[520px] overflow-y-auto">
              {sessions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelectedSessionId(s.id)}
                  className={`w-full text-left py-2.5 px-2 rounded-lg ${selectedSessionId === s.id ? 'bg-blue-50 dark:bg-blue-950/40' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'}`}
                >
                  <p className="text-sm font-medium">{s.subjectCode} · {s.divisionCode} · {s.teacherName}</p>
                  <p className="text-xs font-mono text-slate-500">
                    {s.sessionDate} · {s.approvedCount} present{s.countMismatch ? ' · Mismatch' : ''}
                  </p>
                </button>
              ))}
            </div>
          </SectionCard>
          <SectionCard title="Session Attendance Detail" subtitle="Corrections require a mandatory reason and write to the audit log." className="lg:col-span-7">
            {!sessionDetail ? (
              <p className="text-sm text-slate-500 py-8 text-center">Select a session from the left.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                      <th className="py-2 pr-3 font-medium">Roll</th>
                      <th className="py-2 px-3 font-medium">Student</th>
                      <th className="py-2 px-3 font-medium">Status</th>
                      <th className="py-2 px-3 font-medium">Reason / Source</th>
                      <th className="py-2 pl-3 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {sessionDetail.records.map((r: any) => (
                      <tr key={r.id}>
                        <td className="py-2 pr-3 font-mono text-xs">{r.rollNumber}</td>
                        <td className="py-2 px-3 font-medium">{r.studentName}</td>
                        <td className={`py-2 px-3 text-xs font-medium ${r.status === 'present' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                          {r.status}
                        </td>
                        <td className="py-2 px-3 text-xs text-slate-500">{r.reason || r.source.replace(/_/g, ' ')}</td>
                        <td className="py-2 pl-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setCorrRecord(r);
                              setCorrStatus(r.status === 'present' ? 'absent' : 'present');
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
            )}
          </SectionCard>
        </div>
      )}

      {tab === 'audit' && (
        <SectionCard title="Immutable Audit Log" subtitle="Tracks every approval, manual mark, correction, head-count mismatch, spot-check flag, and setting update.">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                  <th className="py-2 pr-3 font-medium">Time</th>
                  <th className="py-2 px-3 font-medium">Actor</th>
                  <th className="py-2 px-3 font-medium">Action</th>
                  <th className="py-2 pl-3 font-medium">Reason / Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-3 font-mono text-xs whitespace-nowrap text-slate-500">{formatDateTime(log.createdAt)}</td>
                    <td className="py-2 px-3 whitespace-nowrap">{log.actorName} <span className="text-xs text-slate-400">({log.actorRole})</span></td>
                    <td className="py-2 px-3 font-medium">{log.action.replace(/_/g, ' ')}</td>
                    <td className="py-2 pl-3 text-xs text-slate-600 dark:text-slate-400">
                      {log.studentName ? `${log.studentName} · ` : ''}
                      {log.reason || log.metadataJson || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {tab === 'meetings' && <MeetingsPage user={user} notify={notify} />}

      {tab === 'tests' && <TestsPage user={user} notify={notify} />}

      {tab === 'notes' && <NotesPage user={user} notify={notify} />}

      {tab === 'settings' && settings && (
        <SectionCard title="System Settings" subtitle="Adjust attendance threshold, rotating code interval, and anti-proxy defaults." className="max-w-xl">
          <form onSubmit={handleSaveSettings} className="space-y-4">
            <div>
              <label htmlFor="set-name" className="block text-xs font-medium mb-1">College name</label>
              <input
                id="set-name"
                type="text"
                value={settings.collegeName}
                onChange={(e) => setSettings({ ...settings, collegeName: e.target.value })}
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="set-th" className="block text-xs font-medium mb-1">Threshold (%)</label>
                <input
                  id="set-th"
                  type="number"
                  min={50}
                  max={95}
                  value={settings.attendanceThreshold}
                  onChange={(e) => setSettings({ ...settings, attendanceThreshold: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="set-rot" className="block text-xs font-medium mb-1">Code rotation (s)</label>
                <input
                  id="set-rot"
                  type="number"
                  min={10}
                  max={120}
                  value={settings.codeRotationSeconds}
                  onChange={(e) => setSettings({ ...settings, codeRotationSeconds: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="set-att" className="block text-xs font-medium mb-1">Max wrong tries</label>
                <input
                  id="set-att"
                  type="number"
                  min={1}
                  max={10}
                  value={settings.maxCodeAttempts}
                  onChange={(e) => setSettings({ ...settings, maxCodeAttempts: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="set-spot" className="block text-xs font-medium mb-1">Spot-check size</label>
                <input
                  id="set-spot"
                  type="number"
                  min={1}
                  max={20}
                  value={settings.spotCheckSize}
                  onChange={(e) => setSettings({ ...settings, spotCheckSize: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            <button type="submit" className="px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700">
              Save settings
            </button>
          </form>
        </SectionCard>
      )}

      {/* User Modal */}
      <Modal
        open={userModalOpen}
        title={editingUser ? `Edit ${editingUser.fullName}` : 'Add student or teacher'}
        onClose={() => setUserModalOpen(false)}
      >
        <form onSubmit={handleSaveUser} className="space-y-3">
          {!editingUser && (
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(['student', 'teacher'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setURole(r)}
                  className={`py-1.5 text-xs font-medium rounded-md capitalize ${uRole === r ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs' : ''}`}
                >
                  {r}
                </button>
              ))}
            </div>
          )}
          <input required value={uName} onChange={(e) => setUName(e.target.value)} placeholder="Full name" className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          <input required type="email" value={uEmail} onChange={(e) => setUEmail(e.target.value)} placeholder="Email" className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          <input
            type="password"
            required={!editingUser}
            value={uPassword}
            onChange={(e) => setUPassword(e.target.value)}
            placeholder={editingUser ? 'New password (optional)' : 'Password (min 6 chars)'}
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          {uRole === 'student' ? (
            <div className="grid grid-cols-2 gap-2">
              <input required value={uRoll} onChange={(e) => setURoll(e.target.value)} placeholder="Roll (e.g. DS-11)" className="px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
              <select value={uDivId} onChange={(e) => setUDivId(e.target.value)} className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                {(academics?.divisions || []).map((d: any) => (
                  <option key={d.id} value={d.id}>Division {d.code}</option>
                ))}
              </select>
            </div>
          ) : (
            <input value={uEmp} onChange={(e) => setUEmp(e.target.value)} placeholder="Employee ID (e.g. TCH-105)" className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          )}
          <input value={uNfc} onChange={(e) => setUNfc(e.target.value)} placeholder="NFC Tag ID (optional)" className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setUserModalOpen(false)} className="px-4 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
            <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700">Save</button>
          </div>
        </form>
      </Modal>

      {/* Admin Reasoned Correction Modal */}
      <Modal
        open={Boolean(corrRecord)}
        title={`Admin correction: ${corrRecord?.studentName || ''}`}
        onClose={() => setCorrRecord(null)}
      >
        <form onSubmit={handleAdminCorrection} className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {(['present', 'absent'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setCorrStatus(st)}
                className={`py-2 rounded-lg text-sm font-medium border capitalize ${corrStatus === st ? 'bg-blue-600 text-white border-blue-600' : 'border-slate-200 dark:border-slate-700'}`}
              >
                {st}
              </button>
            ))}
          </div>
          <textarea
            required
            minLength={3}
            rows={3}
            value={corrReason}
            onChange={(e) => setCorrReason(e.target.value)}
            placeholder="Mandatory reason logged to audit trail"
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCorrRecord(null)} className="px-4 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
            <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700">Apply correction</button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
