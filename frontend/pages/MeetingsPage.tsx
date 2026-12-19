import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarClock,
  Plus,
  Video,
  MapPin,
  Check,
  X,
  Play,
  Trash2,
  ExternalLink,
  Users,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { MeetingItem, UserProfile } from '../types.ts';
import { EmptyState, Modal, SectionCard } from '../components/ui.tsx';

interface DirectoryData {
  teachers: { id: number; fullName: string; employeeId: string; email: string }[];
  divisions: { id: number; code: string; name: string; roomCode: string }[];
  subjects: { id: number; code: string; name: string; divisionId: number; divisionCode: string }[];
  students: { id: number; fullName: string; rollNumber: string; divisionId: number; divisionCode: string }[];
}

function getTodayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function MeetingsPage({
  user,
  notify,
}: {
  user: UserProfile;
  notify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [meetings, setMeetings] = useState<MeetingItem[]>([]);
  const [directory, setDirectory] = useState<DirectoryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'upcoming' | 'requests' | 'past' | 'all'>('upcoming');
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  // Form state
  const [title, setTitle] = useState('');
  const [agenda, setAgenda] = useState('');
  const [meetingType, setMeetingType] = useState<'division' | 'selected' | 'one_on_one'>('division');
  const [mode, setMode] = useState<'in_person' | 'online'>('in_person');
  const [locationOrLink, setLocationOrLink] = useState('');
  const [scheduledDate, setScheduledDate] = useState(getTodayIso());
  const [startTime, setStartTime] = useState('11:00');
  const [durationMinutes, setDurationMinutes] = useState('30');
  const [divisionId, setDivisionId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [studentIds, setStudentIds] = useState<number[]>([]);

  const loadMeetings = useCallback(async () => {
    setLoading(true);
    try {
      const [mRes, dRes] = await Promise.all([
        apiRequest<{ meetings: MeetingItem[] }>('/api/meetings'),
        apiRequest<DirectoryData>('/api/meetings/directory'),
      ]);
      setMeetings(mRes.meetings);
      setDirectory(dRes);
      if (!divisionId && dRes.divisions[0]) setDivisionId(String(dRes.divisions[0].id));
      if (!teacherId && dRes.teachers[0]) setTeacherId(String(dRes.teachers[0].id));
    } catch (err: any) {
      notify(err?.message || 'Could not load meetings.', 'error');
    } finally {
      setLoading(false);
    }
  }, [divisionId, teacherId, notify]);

  useEffect(() => {
    loadMeetings();
  }, [loadMeetings]);

  const openModal = () => {
    setTitle('');
    setAgenda('');
    setMeetingType(user.role === 'student' ? 'one_on_one' : 'division');
    setMode('in_person');
    setLocationOrLink(user.role === 'student' ? 'Faculty Cabin' : user.roomCode || 'Room B-201');
    setScheduledDate(getTodayIso());
    setStartTime('11:00');
    setDurationMinutes(user.role === 'student' ? '20' : '30');
    setSubjectId('');
    setStudentIds([]);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/meetings', {
        method: 'POST',
        body: JSON.stringify({
          title,
          agenda,
          meetingType: user.role === 'student' ? 'one_on_one' : meetingType,
          mode,
          locationOrLink,
          scheduledDate,
          startTime,
          durationMinutes: Number(durationMinutes) || 30,
          divisionId: divisionId ? Number(divisionId) : null,
          subjectId: subjectId ? Number(subjectId) : null,
          teacherId: teacherId ? Number(teacherId) : null,
          studentIds,
        }),
      });
      notify(user.role === 'student' ? '1-on-1 meeting request sent to teacher.' : 'Meeting scheduled.');
      setModalOpen(false);
      loadMeetings();
    } catch (err: any) {
      notify(err?.message || 'Could not save meeting.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRespond = async (
    meetingId: number,
    action: 'accept' | 'decline' | 'start' | 'complete' | 'cancel' | 'rsvp_going' | 'rsvp_maybe' | 'rsvp_declined'
  ) => {
    try {
      await apiRequest(`/api/meetings/${meetingId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      const labelMap: Record<string, string> = {
        accept: 'Meeting request accepted.',
        decline: 'Meeting request declined.',
        start: 'Meeting marked live.',
        complete: 'Meeting marked completed.',
        cancel: 'Meeting cancelled.',
        rsvp_going: 'RSVP updated to Going.',
        rsvp_maybe: 'RSVP updated to Maybe.',
        rsvp_declined: 'RSVP updated to Cannot attend.',
      };
      notify(labelMap[action] || 'Updated.');
      loadMeetings();
    } catch (err: any) {
      notify(err?.message || 'Action failed.', 'error');
    }
  };

  const handleDelete = async (meetingId: number) => {
    try {
      await apiRequest(`/api/meetings/${meetingId}`, { method: 'DELETE' });
      notify('Meeting removed.');
      loadMeetings();
    } catch (err: any) {
      notify(err?.message || 'Could not remove meeting.', 'error');
    }
  };

  const filtered = meetings.filter((m) => {
    if (filter === 'upcoming') return m.status === 'scheduled' || m.status === 'live';
    if (filter === 'requests') return m.status === 'requested';
    if (filter === 'past') return m.status === 'completed' || m.status === 'cancelled' || m.status === 'declined';
    return true;
  });

  const requestCount = meetings.filter((m) => m.status === 'requested').length;

  const statusTextClass = (st: MeetingItem['status']) => {
    if (st === 'live') return 'text-emerald-700 dark:text-emerald-400 font-semibold';
    if (st === 'scheduled') return 'text-blue-700 dark:text-blue-400 font-medium';
    if (st === 'requested') return 'text-amber-700 dark:text-amber-400 font-medium';
    if (st === 'completed') return 'text-slate-600 dark:text-slate-400';
    return 'text-red-600 dark:text-red-400';
  };

  const toggleStudent = (id: number) => {
    setStudentIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="space-y-5">
      <SectionCard
        title="Teacher–Student Meetings"
        subtitle={
          user.role === 'teacher'
            ? 'Schedule division or 1-on-1 meetings, share online links, and approve student requests.'
            : user.role === 'student'
              ? 'View upcoming class meetings, RSVP, join online sessions, or request a 1-on-1 slot with a teacher.'
              : 'Read-only college-wide overview of scheduled teacher–student meetings.'
        }
        action={
          user.role !== 'admin' ? (
            <button
              type="button"
              onClick={openModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{user.role === 'teacher' ? 'Schedule meeting' : 'Request 1-on-1'}</span>
            </button>
          ) : undefined
        }
      >
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit mb-5" role="tablist">
          {(
            [
              { id: 'upcoming', label: 'Upcoming & Live' },
              { id: 'requests', label: requestCount > 0 ? `Requests (${requestCount})` : 'Requests' },
              { id: 'past', label: 'Past / Closed' },
              { id: 'all', label: 'All' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={filter === t.id}
              onClick={() => setFilter(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                filter === t.id
                  ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">Loading meetings...</div>
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No meetings in this view"
            description={
              user.role === 'teacher'
                ? 'Schedule a division review or accept incoming 1-on-1 requests from students.'
                : 'No meetings match this filter yet. You can request a 1-on-1 doubt-clearing slot with any teacher.'
            }
          />
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
            {filtered.map((m) => (
              <article key={m.id} className="py-4 flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className={`capitalize ${statusTextClass(m.status)}`}>
                      {m.status === 'live' ? 'Live now' : m.status}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{m.meetingType.replace(/_/g, ' ')}</span>
                    {m.divisionCode && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Div {m.divisionCode}</span>
                      </>
                    )}
                    {m.subjectCode && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{m.subjectCode}</span>
                      </>
                    )}
                  </div>

                  <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">{m.title}</h3>
                  {m.agenda && <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">{m.agenda}</p>}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600 dark:text-slate-400 pt-0.5">
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <CalendarClock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      {m.scheduledDate} at {m.startTime} ({m.durationMinutes} min)
                    </span>
                    <span className="inline-flex items-center gap-1">
                      {m.mode === 'online' ? (
                        <Video className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      ) : (
                        <MapPin className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      )}
                      {m.mode === 'online' ? 'Online' : m.locationOrLink || 'On campus'}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-slate-400" />
                      {m.goingCount} going{m.invitedCount > 0 ? ` / ${m.invitedCount} invited` : ''}
                    </span>
                    <span>
                      Host: <strong className="font-medium text-slate-800 dark:text-slate-200">{m.teacherName}</strong>
                      {m.requestedByName ? ` · Requested by ${m.requestedByName} (${m.requestedByRoll})` : ''}
                    </span>
                  </div>
                </div>

                {/* Role-appropriate actions */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {m.mode === 'online' && m.locationOrLink && /^https?:\/\//i.test(m.locationOrLink) && (m.status === 'scheduled' || m.status === 'live') && (
                    <a
                      href={m.locationOrLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Join link</span>
                    </a>
                  )}

                  {user.role === 'teacher' && m.teacherId === user.id && (
                    <>
                      {m.status === 'requested' && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleRespond(m.id, 'accept')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Accept
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRespond(m.id, 'decline')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                          >
                            <X className="w-3.5 h-3.5" />
                            Decline
                          </button>
                        </>
                      )}
                      {m.status === 'scheduled' && (
                        <button
                          type="button"
                          onClick={() => handleRespond(m.id, 'start')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                        >
                          <Play className="w-3.5 h-3.5" />
                          Start
                        </button>
                      )}
                      {m.status === 'live' && (
                        <button
                          type="button"
                          onClick={() => handleRespond(m.id, 'complete')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Complete
                        </button>
                      )}
                      {(m.status === 'scheduled' || m.status === 'live') && (
                        <button
                          type="button"
                          onClick={() => handleRespond(m.id, 'cancel')}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDelete(m.id)}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                        aria-label={`Delete ${m.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}

                  {user.role === 'student' && (m.status === 'scheduled' || m.status === 'live') && (
                    <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                      {(
                        [
                          { id: 'rsvp_going', match: 'going', label: 'Going' },
                          { id: 'rsvp_maybe', match: 'maybe', label: 'Maybe' },
                          { id: 'rsvp_declined', match: 'declined', label: "Can't" },
                        ] as const
                      ).map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => handleRespond(m.id, r.id)}
                          className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                            m.myRsvp === r.match
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700'
                          }`}
                        >
                          {r.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {user.role === 'student' && m.status === 'requested' && m.requestedByStudentId === user.id && (
                    <button
                      type="button"
                      onClick={() => handleDelete(m.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Withdraw
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </SectionCard>

      {/* Schedule / Request Meeting Modal */}
      <Modal
        open={modalOpen}
        title={user.role === 'teacher' ? 'Schedule a meeting' : 'Request a 1-on-1 meeting'}
        onClose={() => setModalOpen(false)}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="mtg-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Meeting title
            </label>
            <input
              id="mtg-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={user.role === 'teacher' ? 'e.g. Lab Viva Preparation Session' : 'e.g. Doubt clearing on AVL trees'}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div>
            <label htmlFor="mtg-agenda" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Agenda / Notes
            </label>
            <textarea
              id="mtg-agenda"
              rows={2}
              value={agenda}
              onChange={(e) => setAgenda(e.target.value)}
              placeholder="What will be discussed in this meeting?"
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          {user.role === 'student' ? (
            <div>
              <label htmlFor="mtg-teacher" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Select teacher
              </label>
              <select
                id="mtg-teacher"
                value={teacherId}
                onChange={(e) => setTeacherId(e.target.value)}
                required
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {(directory?.teachers || []).map((t) => (
                  <option key={t.id} value={t.id}>{t.fullName} ({t.employeeId})</option>
                ))}
              </select>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="mtg-type" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Audience
                </label>
                <select
                  id="mtg-type"
                  value={meetingType}
                  onChange={(e) => setMeetingType(e.target.value as any)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="division">Whole division</option>
                  <option value="selected">Selected students</option>
                  <option value="one_on_one">1-on-1 student</option>
                </select>
              </div>

              <div>
                <label htmlFor="mtg-div" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Division
                </label>
                <select
                  id="mtg-div"
                  value={divisionId}
                  onChange={(e) => setDivisionId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {(directory?.divisions || []).map((d) => (
                    <option key={d.id} value={d.id}>Division {d.code} · {d.name}</option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {user.role === 'teacher' && meetingType !== 'division' && (
            <div className="border border-slate-200 dark:border-slate-700 rounded-xl p-3 max-h-40 overflow-y-auto">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                Select student(s) ({studentIds.length} chosen)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                {(directory?.students || [])
                  .filter((s) => !divisionId || s.divisionId === Number(divisionId))
                  .map((s) => (
                    <label key={s.id} className="flex items-center gap-2 text-xs px-2 py-1 rounded hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={studentIds.includes(s.id)}
                        onChange={() => {
                          if (meetingType === 'one_on_one') setStudentIds([s.id]);
                          else toggleStudent(s.id);
                        }}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span className="truncate">{s.fullName}</span>
                      <span className="font-mono text-[11px] text-slate-500 ml-auto">{s.rollNumber}</span>
                    </label>
                  ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Mode</span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {(['in_person', 'online'] as const).map((md) => (
                  <button
                    key={md}
                    type="button"
                    onClick={() => {
                      setMode(md);
                      setLocationOrLink(md === 'online' ? 'https://meet.google.com/' : 'Room B-201');
                    }}
                    className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                      mode === md
                        ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {md === 'in_person' ? 'In-person' : 'Online'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="mtg-loc" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {mode === 'online' ? 'Meeting URL (https://...)' : 'Room / Cabin'}
              </label>
              <input
                id="mtg-loc"
                type="text"
                value={locationOrLink}
                onChange={(e) => setLocationOrLink(e.target.value)}
                placeholder={mode === 'online' ? 'https://meet.google.com/...' : 'Room B-201'}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor="mtg-date" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Date
              </label>
              <input
                id="mtg-date"
                type="date"
                required
                value={scheduledDate}
                onChange={(e) => setScheduledDate(e.target.value)}
                className="w-full px-2.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="mtg-time" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Time
              </label>
              <input
                id="mtg-time"
                type="time"
                required
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full px-2.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="mtg-dur" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Minutes
              </label>
              <input
                id="mtg-dur"
                type="number"
                min={10}
                max={240}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
                className="w-full px-2.5 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 rounded-lg text-sm font-medium border border-slate-200 dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60"
            >
              {saving ? 'Saving...' : user.role === 'teacher' ? 'Schedule meeting' : 'Send request'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
