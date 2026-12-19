import React, { useCallback, useEffect, useState } from 'react';
import { FileText, Plus, Search, Trash2, Edit2, Eye, Lock, Globe, Upload } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { NoteItem, UserProfile } from '../types.ts';
import { EmptyState, Modal, SectionCard, formatBytes, formatDateTime } from '../components/ui.tsx';
import { PdfViewerModal } from '../components/PdfViewerModal.tsx';
import { NotesLeaderboardView } from '../components/NotesLeaderboardView.tsx';

interface StudentGroup {
  divisionId: number;
  divisionCode: string;
  divisionName: string;
  students: { id: number; fullName: string; rollNumber: string; divisionId: number; divisionCode: string }[];
}

export function NotesPage({
  user,
  notify,
}: {
  user: UserProfile;
  notify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [viewMode, setViewMode] = useState<'library' | 'ranking'>('library');
  const [filter, setFilter] = useState<'all' | 'public' | 'shared' | 'mine'>('all');
  const [search, setSearch] = useState('');
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [subjects, setSubjects] = useState<{ id: number; code: string; name: string; division_code: string }[]>([]);
  const [studentGroups, setStudentGroups] = useState<StudentGroup[]>([]);

  const [viewingNote, setViewingNote] = useState<NoteItem | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<NoteItem | null>(null);

  // Form state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [studentSearch, setStudentSearch] = useState('');
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  const loadNotes = useCallback(async () => {
    setLoading(true);
    try {
      const qParam = search.trim() ? `&q=${encodeURIComponent(search.trim())}` : '';
      const res = await apiRequest<{ notes: NoteItem[] }>(`/api/notes?filter=${filter}${qParam}`);
      setNotes(res.notes);
    } catch (err: any) {
      notify(err?.message || 'Could not load notes.', 'error');
    } finally {
      setLoading(false);
    }
  }, [filter, search, notify]);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  useEffect(() => {
    apiRequest<{ subjects: any[] }>('/api/notes/subjects')
      .then((res) => setSubjects(res.subjects))
      .catch(() => {});
    apiRequest<{ groups: StudentGroup[] }>('/api/notes/students')
      .then((res) => setStudentGroups(res.groups))
      .catch(() => {});
  }, []);

  const openCreateModal = () => {
    setEditingNote(null);
    setTitle('');
    setDescription('');
    setSubjectId('');
    setVisibility('public');
    setSelectedIds([]);
    setStudentSearch('');
    setPdfFile(null);
    setModalOpen(true);
  };

  const openEditModal = (note: NoteItem) => {
    setEditingNote(note);
    setTitle(note.title);
    setDescription(note.description);
    setSubjectId(note.subjectId ? String(note.subjectId) : '');
    setVisibility(note.visibility);
    setSelectedIds(note.sharedStudentIds || []);
    setStudentSearch('');
    setPdfFile(null);
    setModalOpen(true);
  };

  const toggleStudent = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const selectMyDivision = () => {
    if (!user.divisionId) return;
    const myGroup = studentGroups.find((g) => g.divisionId === user.divisionId);
    if (!myGroup) return;
    const ids = myGroup.students.map((s) => s.id).filter((id) => id !== user.id);
    setSelectedIds((prev) => Array.from(new Set([...prev, ...ids])));
  };

  const selectEveryone = () => {
    const allIds = studentGroups.flatMap((g) => g.students.map((s) => s.id)).filter((id) => id !== user.id);
    setSelectedIds(allIds);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pdfFile && pdfFile.size > 8 * 1024 * 1024) {
      notify('PDF file must be 8 MB or smaller.', 'error');
      return;
    }

    setSaving(true);
    try {
      const formData = new FormData();
      formData.append('title', title);
      formData.append('description', description);
      formData.append('subjectId', subjectId);
      formData.append('visibility', visibility);
      if (visibility === 'private') {
        formData.append('sharedStudentIds', JSON.stringify(selectedIds));
      }
      if (pdfFile) {
        formData.append('pdf', pdfFile);
      }

      if (editingNote) {
        await apiRequest(`/api/notes/${editingNote.id}`, {
          method: 'PUT',
          body: formData,
        });
        notify('Note updated successfully.');
      } else {
        await apiRequest('/api/notes', {
          method: 'POST',
          body: formData,
        });
        notify('Note uploaded successfully.');
      }
      setModalOpen(false);
      loadNotes();
    } catch (err: any) {
      notify(err?.message || 'Could not save note.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (note: NoteItem) => {
    try {
      await apiRequest(`/api/notes/${note.id}`, { method: 'DELETE' });
      notify('Note deleted.');
      loadNotes();
    } catch (err: any) {
      notify(err?.message || 'Could not delete note.', 'error');
    }
  };

  const handleToggleVisibility = async (note: NoteItem) => {
    const nextVis = note.visibility === 'public' ? 'private' : 'public';
    try {
      const fd = new FormData();
      fd.append('title', note.title);
      fd.append('description', note.description);
      fd.append('subjectId', note.subjectId ? String(note.subjectId) : '');
      fd.append('visibility', nextVis);
      fd.append('sharedStudentIds', JSON.stringify(nextVis === 'private' ? note.sharedStudentIds : []));
      await apiRequest(`/api/notes/${note.id}`, { method: 'PUT', body: fd });
      notify(`Visibility changed to ${nextVis}.`);
      loadNotes();
    } catch (err: any) {
      notify(err?.message || 'Failed to update visibility.', 'error');
    }
  };

  const filteredGroups = studentGroups
    .map((g) => ({
      ...g,
      students: g.students.filter((s) => {
        if (s.id === user.id) return false;
        const q = studentSearch.trim().toLowerCase();
        if (!q) return true;
        return (
          s.fullName.toLowerCase().includes(q) ||
          s.rollNumber.toLowerCase().includes(q) ||
          g.divisionCode.toLowerCase().includes(q)
        );
      }),
    }))
    .filter((g) => g.students.length > 0);

  return (
    <div className="space-y-5">
      <div className="inline-flex gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg" role="tablist" aria-label="Notes view">
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'library'}
          onClick={() => setViewMode('library')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
            viewMode === 'library'
              ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Notes Library
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'ranking'}
          onClick={() => setViewMode('ranking')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
            viewMode === 'ranking'
              ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Notes Score Ranking
        </button>
      </div>

      {viewMode === 'ranking' ? (
        <NotesLeaderboardView user={user} notify={notify} />
      ) : (
      <SectionCard
        title="Study Notes & PDFs"
        subtitle={
          user.role === 'student'
            ? 'Private notes are visible only to you and the students you select. Teachers and admins cannot read them.'
            : 'Public notes shared across the college. Private student notes remain strictly hidden from teachers and admins.'
        }
        action={
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Upload note</span>
          </button>
        }
      >
        {/* Filter tabs & search */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg" role="tablist">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'public', label: 'Public' },
                { id: 'shared', label: 'Shared with me' },
                { id: 'mine', label: 'My uploads' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  filter === tab.id
                    ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search notes or subjects"
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">Loading notes...</div>
        ) : notes.length === 0 ? (
          <EmptyState
            title="No notes match this filter"
            description="Upload a study note or attach a PDF (up to 8 MB) as Public for the college or Private for selected classmates."
            action={
              <button
                type="button"
                onClick={openCreateModal}
                className="px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700"
              >
                Upload first note
              </button>
            }
          />
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
            {notes.map((note) => (
              <article key={note.id} className="py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    {note.visibility === 'private' ? (
                      <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
                        <Lock className="w-3.5 h-3.5" />
                        Private{note.isOwner ? ` · ${note.shareCount} shared` : ''}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-medium text-blue-700 dark:text-blue-400">
                        <Globe className="w-3.5 h-3.5" />
                        Public
                      </span>
                    )}
                    {note.subjectCode && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{note.subjectCode}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{formatDateTime(note.updatedAt)}</span>
                  </div>

                  <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                    {note.title}
                  </h3>
                  {note.description && (
                    <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
                      {note.description}
                    </p>
                  )}

                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    By {note.ownerName}
                    {note.ownerRoll ? ` (${note.ownerRoll})` : ''}
                    {note.hasPdf ? ` · ${note.pdfOriginalName} (${formatBytes(note.pdfSizeBytes)})` : ' · No PDF attached'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {note.hasPdf && (
                    <button
                      type="button"
                      onClick={() => setViewingNote(note)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>View PDF</span>
                    </button>
                  )}

                  {note.isOwner && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleToggleVisibility(note)}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        Make {note.visibility === 'public' ? 'Private' : 'Public'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(note)}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                        aria-label={`Edit ${note.title}`}
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(note)}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                        aria-label={`Delete ${note.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </SectionCard>
      )}

      {/* Upload / Edit Note Modal */}
      <Modal
        open={modalOpen}
        title={editingNote ? 'Edit note' : 'Upload study note'}
        onClose={() => setModalOpen(false)}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label htmlFor="note-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Title
            </label>
            <input
              id="note-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. DBMS Normalization Summary"
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label htmlFor="note-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Description
            </label>
            <textarea
              id="note-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short summary of what this note covers"
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="note-subject" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Subject (optional)
              </label>
              <select
                id="note-subject"
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              >
                <option value="">General</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Visibility
              </span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {(['public', 'private'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setVisibility(v)}
                    className={`py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                      visibility === v
                        ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* PDF Attachment */}
          <div>
            <label htmlFor="note-pdf" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              PDF attachment (max 8 MB, verified PDF header)
            </label>
            <label className="flex items-center justify-center gap-2 px-4 py-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 cursor-pointer hover:border-blue-500 text-sm text-slate-600 dark:text-slate-300">
              <Upload className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {pdfFile
                  ? `${pdfFile.name} (${formatBytes(pdfFile.size)})`
                  : editingNote?.pdfOriginalName
                    ? `Current: ${editingNote.pdfOriginalName} (click to replace)`
                    : 'Choose a PDF file'}
              </span>
              <input
                id="note-pdf"
                type="file"
                accept="application/pdf,.pdf"
                className="sr-only"
                onChange={(e) => setPdfFile(e.target.files?.[0] || null)}
              />
            </label>
          </div>

          {/* Private Share Checklist */}
          {visibility === 'private' && (
            <div className="border border-slate-200 dark:border-slate-700 rounded-xl p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Share with specific students ({selectedIds.length} selected)
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {user.divisionId && (
                    <button
                      type="button"
                      onClick={selectMyDivision}
                      className="px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      My division
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={selectEveryone}
                    className="px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Everyone
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  placeholder="Filter students by name, roll, or division"
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div className="max-h-48 overflow-y-auto space-y-3 pr-1">
                {filteredGroups.map((group) => (
                  <div key={group.divisionCode}>
                    <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                      Division {group.divisionCode} · {group.divisionName}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                      {group.students.map((st) => (
                        <label
                          key={st.id}
                          className="flex items-center gap-2 px-2 py-1.5 rounded-md text-xs hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(st.id)}
                            onChange={() => toggleStudent(st.id)}
                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          />
                          <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                            {st.fullName}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 ml-auto shrink-0">
                            {st.rollNumber}
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Teachers and admins cannot open or download private notes.
              </p>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 rounded-lg text-sm font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60 inline-flex items-center gap-1.5"
            >
              <FileText className="w-4 h-4" />
              <span>{saving ? 'Saving...' : editingNote ? 'Save changes' : 'Upload note'}</span>
            </button>
          </div>
        </form>
      </Modal>

      <PdfViewerModal note={viewingNote} onClose={() => setViewingNote(null)} />
    </div>
  );
}
