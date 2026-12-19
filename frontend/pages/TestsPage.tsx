import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FileCheck2,
  Plus,
  Trash2,
  Clock,
  CheckCircle2,
  XCircle,
  Download,
  Play,
  ArrowLeft,
  Eye,
} from 'lucide-react';
import { apiRequest, downloadAuthorizedFile } from '../lib/api.ts';
import type { QuizQuestionItem, QuizSummary, UserProfile } from '../types.ts';
import { EmptyState, Modal, SectionCard, formatDateTime } from '../components/ui.tsx';

interface DraftQuestion {
  questionType: 'single' | 'multiple';
  prompt: string;
  options: string[];
  correctIndices: number[];
  marks: number;
  explanation: string;
}

interface AssignmentOption {
  subjectId: number;
  divisionId: number;
  subjectCode: string;
  subjectName: string;
  divisionCode: string;
}

const makeEmptyQuestion = (): DraftQuestion => ({
  questionType: 'single',
  prompt: '',
  options: ['', '', '', ''],
  correctIndices: [0],
  marks: 2,
  explanation: '',
});

export function TestsPage({
  user,
  notify,
  teacherAssignments = [],
}: {
  user: UserProfile;
  notify: (msg: string, type?: 'success' | 'error') => void;
  teacherAssignments?: AssignmentOption[];
}) {
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [loading, setLoading] = useState(true);

  // Active quiz detail (for taking test or reviewing results)
  const [activeQuizId, setActiveQuizId] = useState<number | null>(null);
  const [quizDetail, setQuizDetail] = useState<any>(null);
  const [takingMode, setTakingMode] = useState(false);
  const [answers, setAnswers] = useState<Record<string, number[]>>({});
  const [currentQIdx, setCurrentQIdx] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [startedAt, setStartedAt] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const autoSubmittedRef = useRef(false);

  // Teacher Builder Modal
  const [builderOpen, setBuilderOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assignmentKey, setAssignmentKey] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('10');
  const [publishNow, setPublishNow] = useState(true);
  const [showAnswersAfterSubmit, setShowAnswersAfterSubmit] = useState(true);
  const [draftQuestions, setDraftQuestions] = useState<DraftQuestion[]>([makeEmptyQuestion()]);
  const [creating, setCreating] = useState(false);

  const loadQuizzes = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ quizzes: QuizSummary[] }>('/api/quizzes');
      setQuizzes(res.quizzes);
    } catch (err: any) {
      notify(err?.message || 'Could not load online tests.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadQuizzes();
  }, [loadQuizzes]);

  useEffect(() => {
    if (!assignmentKey && teacherAssignments[0]) {
      setAssignmentKey(`${teacherAssignments[0].subjectId}:${teacherAssignments[0].divisionId}`);
    }
  }, [assignmentKey, teacherAssignments]);

  const openQuizDetail = async (id: number, startTaking = false) => {
    try {
      const res = await apiRequest(`/api/quizzes/${id}`);
      setQuizDetail(res);
      setActiveQuizId(id);
      setCurrentQIdx(0);
      autoSubmittedRef.current = false;
      if (startTaking && !res.myAttempt && res.quiz.status === 'published') {
        setAnswers({});
        setSecondsLeft(res.quiz.durationMinutes * 60);
        setStartedAt(new Date().toISOString());
        setTakingMode(true);
      } else {
        setTakingMode(false);
      }
    } catch (err: any) {
      notify(err?.message || 'Could not open test.', 'error');
    }
  };

  const handleSubmitQuiz = useCallback(async () => {
    if (!activeQuizId || !quizDetail || submitting) return;
    setSubmitting(true);
    try {
      const elapsed = Math.max(0, quizDetail.quiz.durationMinutes * 60 - secondsLeft);
      const res = await apiRequest<any>(`/api/quizzes/${activeQuizId}/submit`, {
        method: 'POST',
        body: JSON.stringify({
          answers,
          durationSeconds: elapsed,
          startedAt,
        }),
      });
      notify(`Submitted! You scored ${res.score}/${res.maxScore} (${res.percentage}%).`);
      setTakingMode(false);
      const refreshed = await apiRequest(`/api/quizzes/${activeQuizId}`);
      setQuizDetail(refreshed);
      loadQuizzes();
    } catch (err: any) {
      notify(err?.message || 'Could not submit test.', 'error');
    } finally {
      setSubmitting(false);
    }
  }, [activeQuizId, answers, loadQuizzes, notify, quizDetail, secondsLeft, startedAt, submitting]);

  // Live countdown timer when student is actively taking a test
  useEffect(() => {
    if (!takingMode) return;
    const t = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(t);
          if (!autoSubmittedRef.current) {
            autoSubmittedRef.current = true;
            handleSubmitQuiz();
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [takingMode, handleSubmitQuiz]);

  const selectOption = (q: QuizQuestionItem, optIdx: number) => {
    const key = String(q.id);
    setAnswers((prev) => {
      if (q.questionType === 'single') {
        return { ...prev, [key]: [optIdx] };
      }
      const cur = prev[key] || [];
      return {
        ...prev,
        [key]: cur.includes(optIdx) ? cur.filter((x) => x !== optIdx) : [...cur, optIdx].sort((a, b) => a - b),
      };
    });
  };

  const handleCreateQuiz = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignmentKey) {
      notify('Select an assigned subject and division.', 'error');
      return;
    }
    const [subjectId, divisionId] = assignmentKey.split(':').map(Number);
    const cleanedQuestions = draftQuestions.map((q) => ({
      ...q,
      options: q.options.map((o) => o.trim()).filter(Boolean),
    }));

    setCreating(true);
    try {
      await apiRequest('/api/quizzes', {
        method: 'POST',
        body: JSON.stringify({
          title,
          description,
          subjectId,
          divisionId,
          durationMinutes: Number(durationMinutes) || 10,
          publishNow,
          showAnswersAfterSubmit,
          questions: cleanedQuestions,
        }),
      });
      notify(publishNow ? 'Online test published to students.' : 'Online test saved as draft.');
      setBuilderOpen(false);
      setTitle('');
      setDescription('');
      setDraftQuestions([makeEmptyQuestion()]);
      loadQuizzes();
    } catch (err: any) {
      notify(err?.message || 'Could not create test.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleStatusChange = async (id: number, status: 'draft' | 'published' | 'closed') => {
    try {
      await apiRequest(`/api/quizzes/${id}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      notify(`Test status updated to ${status}.`);
      loadQuizzes();
      if (activeQuizId === id) {
        const refreshed = await apiRequest(`/api/quizzes/${id}`);
        setQuizDetail(refreshed);
      }
    } catch (err: any) {
      notify(err?.message || 'Could not update test status.', 'error');
    }
  };

  const handleDeleteQuiz = async (id: number) => {
    try {
      await apiRequest(`/api/quizzes/${id}`, { method: 'DELETE' });
      notify('Test deleted.');
      if (activeQuizId === id) {
        setActiveQuizId(null);
        setQuizDetail(null);
      }
      loadQuizzes();
    } catch (err: any) {
      notify(err?.message || 'Could not delete test.', 'error');
    }
  };

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  // Detailed View: Student Taking Test OR Reviewing Answers OR Teacher Viewing Results
  if (activeQuizId && quizDetail) {
    const { quiz, questions, myAttempt, attempts } = quizDetail;

    if (takingMode && user.role === 'student') {
      const q: QuizQuestionItem = questions[currentQIdx];
      const chosen = answers[String(q.id)] || [];
      const answeredCount = questions.filter((item: QuizQuestionItem) => (answers[String(item.id)] || []).length > 0).length;

      return (
        <div className="space-y-5">
          <SectionCard
            title={quiz.title}
            subtitle={`${quiz.subjectCode} · Question ${currentQIdx + 1} of ${questions.length} · ${answeredCount} answered`}
            action={
              <div className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-mono text-sm font-semibold tabular-nums border ${
                secondsLeft < 60
                  ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300'
                  : 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300'
              }`}>
                <Clock className="w-4 h-4" />
                {formatTimer(secondsLeft)}
              </div>
            }
          >
            {/* Question Navigator Strip */}
            <div className="flex flex-wrap gap-1.5 mb-5">
              {questions.map((item: QuizQuestionItem, idx: number) => {
                const isDone = (answers[String(item.id)] || []).length > 0;
                const isCurrent = idx === currentQIdx;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setCurrentQIdx(idx)}
                    className={`w-9 h-9 rounded-lg font-mono text-xs font-semibold transition-colors border ${
                      isCurrent
                        ? 'bg-blue-600 text-white border-blue-600'
                        : isDone
                          ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>

            {/* Question Card */}
            <div className="space-y-4">
              <div className="space-y-1">
                <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
                  {q.questionType === 'multiple'
                    ? 'Multiple-select (choose ALL correct options)'
                    : 'Single-choice MCQ (choose ONE option)'}
                  <span className="font-mono text-slate-500 dark:text-slate-400"> · {q.marks} marks</span>
                </p>
                <h3 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white leading-snug">
                  {q.prompt}
                </h3>
              </div>

              <div className="space-y-2.5">
                {q.options.map((opt: string, optIdx: number) => {
                  const isSelected = chosen.includes(optIdx);
                  return (
                    <label
                      key={optIdx}
                      className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <input
                        type={q.questionType === 'multiple' ? 'checkbox' : 'radio'}
                        name={`q-${q.id}`}
                        checked={isSelected}
                        onChange={() => selectOption(q, optIdx)}
                        className="mt-0.5 text-blue-600 focus:ring-blue-500"
                      />
                      <span className="text-sm text-slate-800 dark:text-slate-100">{opt}</span>
                    </label>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={currentQIdx === 0}
                    onClick={() => setCurrentQIdx((p) => Math.max(0, p - 1))}
                    className="px-3.5 py-2 rounded-lg text-sm font-medium border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={currentQIdx === questions.length - 1}
                    onClick={() => setCurrentQIdx((p) => Math.min(questions.length - 1, p + 1))}
                    className="px-3.5 py-2 rounded-lg text-sm font-medium border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSubmitQuiz}
                  className="px-5 py-2 rounded-lg text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60"
                >
                  {submitting ? 'Submitting...' : 'Submit test'}
                </button>
              </div>
            </div>
          </SectionCard>
        </div>
      );
    }

    return (
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              setActiveQuizId(null);
              setQuizDetail(null);
            }}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to all tests
          </button>
          {(user.role === 'teacher' || user.role === 'admin') && (
            <button
              type="button"
              onClick={() => downloadAuthorizedFile(`/api/quizzes/${quiz.id}/results/csv`, `test_${quiz.id}_results.csv`)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          )}
        </div>

        <SectionCard
          title={quiz.title}
          subtitle={`${quiz.subjectCode} · Division ${quiz.divisionCode} · ${quiz.durationMinutes} min · ${quiz.totalMarks} total marks`}
        >
          {myAttempt && (
            <div className="mb-5 p-4 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Score</p>
                <p className="font-mono text-2xl font-semibold text-blue-700 dark:text-blue-300 tabular-nums">
                  {myAttempt.score}/{myAttempt.maxScore}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Percentage</p>
                <p className="font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
                  {myAttempt.percentage}%
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Correct</p>
                <p className="font-mono text-2xl font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {myAttempt.correctCount}/{myAttempt.totalQuestions}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Time used</p>
                <p className="font-mono text-2xl font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                  {formatTimer(myAttempt.durationSeconds)}
                </p>
              </div>
            </div>
          )}

          {/* Teacher / Admin Student Attempts Table */}
          {(user.role === 'teacher' || user.role === 'admin') && (
            <div className="mb-6">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-2">
                Student Submissions ({attempts.length})
              </h3>
              {attempts.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">No students have submitted this test yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                        <th className="py-2 pr-3 font-medium">Roll</th>
                        <th className="py-2 px-3 font-medium">Student</th>
                        <th className="py-2 px-3 font-medium text-right">Score</th>
                        <th className="py-2 px-3 font-medium text-right">%</th>
                        <th className="py-2 px-3 font-medium text-right">Time</th>
                        <th className="py-2 pl-3 font-medium">Submitted</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {attempts.map((a: any) => (
                        <tr key={a.id}>
                          <td className="py-2 pr-3 font-mono text-xs">{a.rollNumber}</td>
                          <td className="py-2 px-3 font-medium">{a.studentName}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{a.score}/{a.maxScore}</td>
                          <td className={`py-2 px-3 text-right font-mono font-semibold tabular-nums ${a.percentage >= 50 ? 'text-blue-600 dark:text-blue-400' : 'text-red-600 dark:text-red-400'}`}>
                            {a.percentage}%
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-xs tabular-nums">{formatTimer(a.durationSeconds)}</td>
                          <td className="py-2 pl-3 text-xs text-slate-500">{formatDateTime(a.submittedAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Answer Key / Review */}
          <div className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              {user.role === 'student' ? 'Answer Review' : 'Questions & Answer Key'}
            </h3>
            {questions.map((q: QuizQuestionItem, idx: number) => {
              const userPicked: number[] = myAttempt?.answers?.[String(q.id)] || [];
              const correct: number[] = q.correctIndices || [];
              const isRight =
                correct.length > 0 &&
                userPicked.length === correct.length &&
                [...userPicked].sort().every((v, i) => v === [...correct].sort()[i]);

              return (
                <div key={q.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {idx + 1}. {q.prompt}
                    </p>
                    <span className="text-xs font-mono text-slate-500 shrink-0">
                      {q.questionType === 'multiple' ? 'Multi-select' : 'MCQ'} · {q.marks}m
                    </span>
                  </div>
                  <div className="space-y-1.5 text-sm">
                    {q.options.map((opt: string, optIdx: number) => {
                      const isCorrectOpt = correct.includes(optIdx);
                      const isPickedOpt = userPicked.includes(optIdx);
                      return (
                        <div
                          key={optIdx}
                          className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs sm:text-sm ${
                            isCorrectOpt
                              ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 font-medium'
                              : isPickedOpt
                                ? 'bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                                : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {isCorrectOpt ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          ) : isPickedOpt ? (
                            <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                          ) : (
                            <span className="w-4 h-4 inline-block shrink-0" />
                          )}
                          <span>{opt}</span>
                          {isPickedOpt && <span className="ml-auto text-[11px] font-medium opacity-80">Your choice</span>}
                        </div>
                      );
                    })}
                  </div>
                  {myAttempt && correct.length > 0 && (
                    <p className={`text-xs font-medium ${isRight ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                      {isRight ? `Correct (+${q.marks} marks)` : 'Incorrect (0 marks)'}
                    </p>
                  )}
                  {q.explanation && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/50 rounded-lg px-3 py-2">
                      Explanation: {q.explanation}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </SectionCard>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <SectionCard
        title="Online Tests & Quizzes"
        subtitle={
          user.role === 'teacher'
            ? 'Create timed assessments with single-choice MCQs and multiple-select questions, then track scores live.'
            : user.role === 'student'
              ? 'Take timed MCQ & multiple-select quizzes published for your division with instant server-side grading.'
              : 'Read-only overview of all college online assessments and averages.'
        }
        action={
          user.role === 'teacher' ? (
            <button
              type="button"
              onClick={() => setBuilderOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Create test</span>
            </button>
          ) : undefined
        }
      >
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">Loading tests...</div>
        ) : quizzes.length === 0 ? (
          <EmptyState
            title="No online tests yet"
            description={
              user.role === 'teacher'
                ? 'Click Create test to build your first single-choice MCQ and multiple-select quiz.'
                : 'Published quizzes for your division will appear here.'
            }
          />
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
            {quizzes.map((q) => (
              <article key={q.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className={`font-medium capitalize ${
                      q.status === 'published'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : q.status === 'draft'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-slate-500'
                    }`}>
                      {q.status}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{q.subjectCode}</span>
                    <span aria-hidden="true">·</span>
                    <span>Div {q.divisionCode}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{q.durationMinutes} min</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{q.questionCount} Qs / {q.totalMarks} marks</span>
                  </div>
                  <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">{q.title}</h3>
                  {q.description && <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">{q.description}</p>}
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    By {q.teacherName}
                    {user.role === 'student' && q.myAttempt && (
                      <span className="font-mono text-blue-600 dark:text-blue-400 font-medium">
                        {' '}· Your score: {q.myAttempt.score}/{q.myAttempt.maxScore} ({q.myAttempt.percentage}%)
                      </span>
                    )}
                    {(user.role === 'teacher' || user.role === 'admin') && (
                      <span className="font-mono">
                        {' '}· {q.attemptCount ?? 0} submissions
                        {q.avgPercentage !== null ? ` · Avg ${q.avgPercentage}%` : ''}
                      </span>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {user.role === 'student' && !q.myAttempt && q.status === 'published' && (
                    <button
                      type="button"
                      onClick={() => openQuizDetail(q.id, true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Start test
                    </button>
                  )}
                  {user.role === 'student' && q.myAttempt && (
                    <button
                      type="button"
                      onClick={() => openQuizDetail(q.id, false)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      View result
                    </button>
                  )}
                  {(user.role === 'teacher' || user.role === 'admin') && (
                    <button
                      type="button"
                      onClick={() => openQuizDetail(q.id, false)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white"
                    >
                      <FileCheck2 className="w-3.5 h-3.5" />
                      Results & Key
                    </button>
                  )}
                  {user.role === 'teacher' && (
                    <>
                      {q.status === 'draft' && (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(q.id, 'published')}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50"
                        >
                          Publish
                        </button>
                      )}
                      {q.status === 'published' && (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(q.id, 'closed')}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                        >
                          Close
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeleteQuiz(q.id)}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                        aria-label={`Delete ${q.title}`}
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

      {/* Teacher Online Test Builder Modal */}
      <Modal
        open={builderOpen}
        title="Create online test (MCQ & Multi-select)"
        onClose={() => setBuilderOpen(false)}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleCreateQuiz} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="qz-title" className="block text-xs font-medium mb-1">Test title</label>
              <input
                id="qz-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Unit 3 Trees & Hashing Quiz"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="qz-assign" className="block text-xs font-medium mb-1">Subject & Division</label>
              <select
                id="qz-assign"
                value={assignmentKey}
                onChange={(e) => setAssignmentKey(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {teacherAssignments.map((a) => (
                  <option key={`${a.subjectId}:${a.divisionId}`} value={`${a.subjectId}:${a.divisionId}`}>
                    {a.divisionCode} · {a.subjectCode} — {a.subjectName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div className="sm:col-span-2">
              <label htmlFor="qz-desc" className="block text-xs font-medium mb-1">Instructions / Description</label>
              <input
                id="qz-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional instructions for students"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="qz-dur" className="block text-xs font-medium mb-1">Duration (minutes)</label>
              <input
                id="qz-dur"
                type="number"
                min={1}
                max={180}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-5 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={publishNow} onChange={(e) => setPublishNow(e.target.checked)} className="rounded text-blue-600" />
              Publish immediately to students
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={showAnswersAfterSubmit} onChange={(e) => setShowAnswersAfterSubmit(e.target.checked)} className="rounded text-blue-600" />
              Reveal correct answers & explanations after submit
            </label>
          </div>

          <div className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-4">
            {draftQuestions.map((dq, qIdx) => (
              <div key={qIdx} className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/50 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Question {qIdx + 1}
                  </span>
                  <div className="flex items-center gap-2">
                    <select
                      value={dq.questionType}
                      onChange={(e) => {
                        const nextType = e.target.value as 'single' | 'multiple';
                        setDraftQuestions((prev) =>
                          prev.map((item, i) =>
                            i === qIdx
                              ? { ...item, questionType: nextType, correctIndices: nextType === 'single' ? [item.correctIndices[0] ?? 0] : item.correctIndices }
                              : item
                          )
                        );
                      }}
                      className="px-2 py-1 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="single">Single-choice MCQ</option>
                      <option value="multiple">Multiple-select (MSQ)</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={dq.marks}
                      onChange={(e) =>
                        setDraftQuestions((prev) =>
                          prev.map((item, i) => (i === qIdx ? { ...item, marks: Number(e.target.value) || 1 } : item))
                        )
                      }
                      aria-label="Marks"
                      className="w-16 px-2 py-1 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {draftQuestions.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setDraftQuestions((prev) => prev.filter((_, i) => i !== qIdx))}
                        className="p-1 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded"
                        aria-label="Remove question"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <input
                  type="text"
                  required
                  value={dq.prompt}
                  onChange={(e) =>
                    setDraftQuestions((prev) =>
                      prev.map((item, i) => (i === qIdx ? { ...item, prompt: e.target.value } : item))
                    )
                  }
                  placeholder="Enter question prompt"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />

                <div className="space-y-1.5">
                  <p className="text-[11px] text-slate-500">
                    {dq.questionType === 'single' ? 'Select the ONE correct option:' : 'Check ALL correct options:'}
                  </p>
                  {dq.options.map((opt, optIdx) => (
                    <div key={optIdx} className="flex items-center gap-2">
                      <input
                        type={dq.questionType === 'single' ? 'radio' : 'checkbox'}
                        name={`dq-correct-${qIdx}`}
                        checked={dq.correctIndices.includes(optIdx)}
                        onChange={() => {
                          setDraftQuestions((prev) =>
                            prev.map((item, i) => {
                              if (i !== qIdx) return item;
                              if (item.questionType === 'single') return { ...item, correctIndices: [optIdx] };
                              const next = item.correctIndices.includes(optIdx)
                                ? item.correctIndices.filter((x) => x !== optIdx)
                                : [...item.correctIndices, optIdx].sort((a, b) => a - b);
                              return { ...item, correctIndices: next };
                            })
                          );
                        }}
                        className="text-blue-600"
                      />
                      <input
                        type="text"
                        required
                        value={opt}
                        onChange={(e) =>
                          setDraftQuestions((prev) =>
                            prev.map((item, i) =>
                              i === qIdx
                                ? { ...item, options: item.options.map((o, oi) => (oi === optIdx ? e.target.value : o)) }
                                : item
                            )
                          )
                        }
                        placeholder={`Option ${optIdx + 1}`}
                        className="flex-1 px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                  ))}
                </div>

                <input
                  type="text"
                  value={dq.explanation}
                  onChange={(e) =>
                    setDraftQuestions((prev) =>
                      prev.map((item, i) => (i === qIdx ? { ...item, explanation: e.target.value } : item))
                    )
                  }
                  placeholder="Optional answer explanation shown after submission"
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            ))}

            <button
              type="button"
              onClick={() => setDraftQuestions((prev) => [...prev, makeEmptyQuestion()])}
              className="w-full py-2 rounded-lg border border-dashed border-blue-400 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50/50 dark:hover:bg-blue-950/30"
            >
              + Add another question
            </button>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setBuilderOpen(false)} className="px-4 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700">
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-5 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60"
            >
              {creating ? 'Creating...' : publishNow ? 'Publish test' : 'Save draft'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
