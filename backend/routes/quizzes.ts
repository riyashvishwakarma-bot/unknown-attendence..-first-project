import { Router } from 'express';
import { z } from 'zod';
import {
  type AppContext,
  createAuthMiddleware,
  parsePositiveInt,
  requireRole,
} from '../middleware/auth.ts';
import { logAudit } from '../services/audit.ts';
import { toCsv } from '../services/csv.ts';

const questionSchema = z.object({
  questionType: z.enum(['single', 'multiple']),
  prompt: z.string().trim().min(3, 'Question text is required.').max(600),
  options: z.array(z.string().trim().min(1).max(300)).min(2, 'Provide at least 2 options.').max(6),
  correctIndices: z.array(z.coerce.number().int().min(0)).min(1, 'Select at least 1 correct answer.'),
  marks: z.coerce.number().int().min(1).max(20).default(1),
  explanation: z.string().trim().max(500).optional().default(''),
});

const createQuizSchema = z.object({
  title: z.string().trim().min(2, 'Test title is required.').max(140),
  description: z.string().trim().max(600).optional().default(''),
  subjectId: z.coerce.number().int().positive('Please select a subject.'),
  divisionId: z.coerce.number().int().positive('Please select a division.'),
  durationMinutes: z.coerce.number().int().min(1).max(180).default(15),
  publishNow: z.boolean().optional().default(true),
  showAnswersAfterSubmit: z.boolean().optional().default(true),
  questions: z.array(questionSchema).min(1, 'Add at least 1 question.'),
});

const submitQuizSchema = z.object({
  // Map of questionId -> array of selected option indices
  answers: z.record(z.string(), z.array(z.coerce.number().int().min(0))),
  durationSeconds: z.coerce.number().int().min(0).max(86400).optional().default(0),
  startedAt: z.string().optional(),
});

function arraysEqualSorted(a: number[], b: number[]): boolean {
  const sa = Array.from(new Set(a)).sort((x, y) => x - y);
  const sb = Array.from(new Set(b)).sort((x, y) => x - y);
  if (sa.length !== sb.length) return false;
  return sa.every((val, idx) => val === sb[idx]);
}

export function createQuizzesRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(ctx);
  router.use(requireAuth);

  // List quizzes tailored to role
  router.get('/', (req, res) => {
    const user = req.user!;
    let rows: any[] = [];

    if (user.role === 'teacher') {
      rows = ctx.db.prepare(`
        SELECT q.*, s.code AS subject_code, s.name AS subject_name,
               d.code AS division_code, d.name AS division_name,
               u.full_name AS teacher_name,
               (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id = q.id) AS question_count,
               (SELECT COALESCE(SUM(qq.marks), 0) FROM quiz_questions qq WHERE qq.quiz_id = q.id) AS total_marks,
               (SELECT COUNT(*) FROM quiz_attempts qa WHERE qa.quiz_id = q.id) AS attempt_count,
               (SELECT ROUND(AVG(qa.percentage), 1) FROM quiz_attempts qa WHERE qa.quiz_id = q.id) AS avg_percentage
        FROM quizzes q
        JOIN subjects s ON s.id = q.subject_id
        JOIN divisions d ON d.id = q.division_id
        JOIN users u ON u.id = q.teacher_id
        WHERE q.teacher_id = ?
        ORDER BY q.created_at DESC
      `).all(user.id) as any[];
    } else if (user.role === 'student') {
      rows = ctx.db.prepare(`
        SELECT q.*, s.code AS subject_code, s.name AS subject_name,
               d.code AS division_code, d.name AS division_name,
               u.full_name AS teacher_name,
               (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id = q.id) AS question_count,
               (SELECT COALESCE(SUM(qq.marks), 0) FROM quiz_questions qq WHERE qq.quiz_id = q.id) AS total_marks,
               qa.id AS my_attempt_id, qa.score AS my_score, qa.max_score AS my_max_score,
               qa.percentage AS my_percentage, qa.correct_count AS my_correct_count,
               qa.submitted_at AS my_submitted_at
        FROM quizzes q
        JOIN subjects s ON s.id = q.subject_id
        JOIN divisions d ON d.id = q.division_id
        JOIN users u ON u.id = q.teacher_id
        LEFT JOIN quiz_attempts qa ON qa.quiz_id = q.id AND qa.student_id = ?
        WHERE q.division_id = ? AND q.status IN ('published', 'closed')
        ORDER BY q.created_at DESC
      `).all(user.id, user.divisionId) as any[];
    } else {
      rows = ctx.db.prepare(`
        SELECT q.*, s.code AS subject_code, s.name AS subject_name,
               d.code AS division_code, d.name AS division_name,
               u.full_name AS teacher_name,
               (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id = q.id) AS question_count,
               (SELECT COALESCE(SUM(qq.marks), 0) FROM quiz_questions qq WHERE qq.quiz_id = q.id) AS total_marks,
               (SELECT COUNT(*) FROM quiz_attempts qa WHERE qa.quiz_id = q.id) AS attempt_count,
               (SELECT ROUND(AVG(qa.percentage), 1) FROM quiz_attempts qa WHERE qa.quiz_id = q.id) AS avg_percentage
        FROM quizzes q
        JOIN subjects s ON s.id = q.subject_id
        JOIN divisions d ON d.id = q.division_id
        JOIN users u ON u.id = q.teacher_id
        ORDER BY q.created_at DESC
      `).all() as any[];
    }

    res.json({
      quizzes: rows.map((q) => ({
        id: q.id,
        title: q.title,
        description: q.description,
        durationMinutes: q.duration_minutes,
        status: q.status,
        showAnswersAfterSubmit: Boolean(q.show_answers_after_submit),
        subjectId: q.subject_id,
        subjectCode: q.subject_code,
        subjectName: q.subject_name,
        divisionId: q.division_id,
        divisionCode: q.division_code,
        divisionName: q.division_name,
        teacherName: q.teacher_name,
        questionCount: q.question_count,
        totalMarks: q.total_marks,
        attemptCount: q.attempt_count ?? null,
        avgPercentage: q.avg_percentage ?? null,
        myAttempt: q.my_attempt_id
          ? {
              id: q.my_attempt_id,
              score: q.my_score,
              maxScore: q.my_max_score,
              percentage: q.my_percentage,
              correctCount: q.my_correct_count,
              submittedAt: q.my_submitted_at,
            }
          : null,
        createdAt: q.created_at,
      })),
    });
  });

  // Teacher creates a new online test with MCQ (single) and Multi-select (multiple) questions
  router.post('/', requireRole('teacher'), (req, res) => {
    const parsed = createQuizSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid test details.' });
      return;
    }

    const d = parsed.data;
    const assigned = ctx.db.prepare(
      'SELECT 1 FROM teacher_assignments WHERE teacher_id = ? AND subject_id = ? AND division_id = ?'
    ).get(req.user!.id, d.subjectId, d.divisionId);
    if (!assigned) {
      res.status(403).json({ error: 'You are not assigned to teach this subject for that division.' });
      return;
    }

    for (let i = 0; i < d.questions.length; i++) {
      const q = d.questions[i];
      const validIndices = q.correctIndices.filter((idx) => idx >= 0 && idx < q.options.length);
      if (validIndices.length === 0) {
        res.status(400).json({ error: `Question ${i + 1} has an invalid correct answer index.` });
        return;
      }
      if (q.questionType === 'single' && validIndices.length !== 1) {
        res.status(400).json({ error: `Question ${i + 1} (single-choice MCQ) must have exactly 1 correct answer.` });
        return;
      }
    }

    const nowIso = new Date(ctx.now()).toISOString();
    const status = d.publishNow ? 'published' : 'draft';

    const createTx = ctx.db.transaction(() => {
      const info = ctx.db.prepare(`
        INSERT INTO quizzes (
          teacher_id, subject_id, division_id, title, description,
          duration_minutes, status, show_answers_after_submit, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        req.user!.id,
        d.subjectId,
        d.divisionId,
        d.title,
        d.description,
        d.durationMinutes,
        status,
        d.showAnswersAfterSubmit ? 1 : 0,
        nowIso,
        nowIso
      );
      const quizId = Number(info.lastInsertRowid);

      const insQ = ctx.db.prepare(`
        INSERT INTO quiz_questions (
          quiz_id, question_type, prompt, options_json, correct_indices_json, marks, sort_order, explanation
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      d.questions.forEach((q, idx) => {
        const cleanCorrect = Array.from(new Set(q.correctIndices)).sort((a, b) => a - b);
        insQ.run(
          quizId,
          q.questionType,
          q.prompt,
          JSON.stringify(q.options),
          JSON.stringify(cleanCorrect),
          q.marks,
          idx,
          q.explanation || ''
        );
      });

      return quizId;
    });

    const quizId = createTx();
    logAudit(ctx.db, {
      actorId: req.user!.id,
      actorRole: 'teacher',
      actorName: req.user!.fullName,
      action: 'quiz_created',
      entityType: 'quiz',
      entityId: quizId,
      metadata: { title: d.title, questionCount: d.questions.length, status },
      nowIso,
    });

    res.status(201).json({ id: quizId, status });
  });

  // Get quiz detail (NEVER leaks correct answers to students before submission!)
  router.get('/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid test id.' });
      return;
    }

    const quiz = ctx.db.prepare(`
      SELECT q.*, s.code AS subject_code, s.name AS subject_name,
             d.code AS division_code, d.name AS division_name,
             u.full_name AS teacher_name
      FROM quizzes q
      JOIN subjects s ON s.id = q.subject_id
      JOIN divisions d ON d.id = q.division_id
      JOIN users u ON u.id = q.teacher_id
      WHERE q.id = ?
    `).get(id) as any;

    if (!quiz) {
      res.status(404).json({ error: 'Online test not found.' });
      return;
    }

    const user = req.user!;
    if (user.role === 'teacher' && quiz.teacher_id !== user.id) {
      res.status(403).json({ error: 'You cannot access another teacher’s test.' });
      return;
    }
    if (user.role === 'student' && (quiz.division_id !== user.divisionId || quiz.status === 'draft')) {
      res.status(403).json({ error: 'This test is not available for your division.' });
      return;
    }

    const rawQuestions = ctx.db.prepare(
      'SELECT * FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order ASC, id ASC'
    ).all(id) as any[];

    const myAttempt = user.role === 'student'
      ? (ctx.db.prepare('SELECT * FROM quiz_attempts WHERE quiz_id = ? AND student_id = ?').get(id, user.id) as any)
      : null;

    const revealAnswers =
      user.role === 'teacher' ||
      user.role === 'admin' ||
      (Boolean(myAttempt) && Boolean(quiz.show_answers_after_submit));

    const questions = rawQuestions.map((q) => ({
      id: q.id,
      questionType: q.question_type,
      prompt: q.prompt,
      options: JSON.parse(q.options_json) as string[],
      marks: q.marks,
      ...(revealAnswers
        ? {
            correctIndices: JSON.parse(q.correct_indices_json) as number[],
            explanation: q.explanation || '',
          }
        : {}),
    }));

    let attempts: any[] = [];
    if (user.role === 'teacher' || user.role === 'admin') {
      attempts = ctx.db.prepare(`
        SELECT qa.id, qa.student_id AS studentId, u.full_name AS studentName, u.roll_number AS rollNumber,
               qa.score, qa.max_score AS maxScore, qa.percentage,
               qa.correct_count AS correctCount, qa.total_questions AS totalQuestions,
               qa.duration_seconds AS durationSeconds, qa.submitted_at AS submittedAt
        FROM quiz_attempts qa
        JOIN users u ON u.id = qa.student_id
        WHERE qa.quiz_id = ?
        ORDER BY qa.percentage DESC, qa.duration_seconds ASC
      `).all(id) as any[];
    }

    res.json({
      quiz: {
        id: quiz.id,
        title: quiz.title,
        description: quiz.description,
        durationMinutes: quiz.duration_minutes,
        status: quiz.status,
        showAnswersAfterSubmit: Boolean(quiz.show_answers_after_submit),
        subjectCode: quiz.subject_code,
        subjectName: quiz.subject_name,
        divisionCode: quiz.division_code,
        divisionName: quiz.division_name,
        teacherName: quiz.teacher_name,
        totalMarks: rawQuestions.reduce((acc, q) => acc + Number(q.marks), 0),
      },
      questions,
      myAttempt: myAttempt
        ? {
            id: myAttempt.id,
            answers: JSON.parse(myAttempt.answers_json),
            score: myAttempt.score,
            maxScore: myAttempt.max_score,
            percentage: myAttempt.percentage,
            correctCount: myAttempt.correct_count,
            totalQuestions: myAttempt.total_questions,
            durationSeconds: myAttempt.duration_seconds,
            submittedAt: myAttempt.submitted_at,
          }
        : null,
      attempts,
    });
  });

  // Student submits quiz (server-side exact grading for both single MCQ and multi-select MSQ)
  router.post('/:id/submit', requireRole('student'), (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid test id.' });
      return;
    }

    const parsed = submitQuizSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid submission format.' });
      return;
    }

    const quiz = ctx.db.prepare('SELECT * FROM quizzes WHERE id = ?').get(id) as any;
    if (!quiz) {
      res.status(404).json({ error: 'Online test not found.' });
      return;
    }
    if (quiz.division_id !== req.user!.divisionId) {
      res.status(403).json({ error: 'You are not enrolled in this test’s division.' });
      return;
    }
    if (quiz.status !== 'published') {
      res.status(400).json({ error: 'This test is currently closed for submissions.' });
      return;
    }

    const already = ctx.db.prepare(
      'SELECT id FROM quiz_attempts WHERE quiz_id = ? AND student_id = ?'
    ).get(id, req.user!.id);
    if (already) {
      res.status(409).json({ error: 'You have already submitted this test.' });
      return;
    }

    const questions = ctx.db.prepare(
      'SELECT * FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order ASC, id ASC'
    ).all(id) as any[];

    let score = 0;
    let maxScore = 0;
    let correctCount = 0;
    const answers = parsed.data.answers;

    for (const q of questions) {
      const marks = Number(q.marks);
      maxScore += marks;
      const correctIndices = JSON.parse(q.correct_indices_json) as number[];
      const submittedRaw = answers[String(q.id)] || [];
      const submittedClean = Array.from(new Set(submittedRaw.map(Number).filter((n) => Number.isInteger(n) && n >= 0)));

      if (arraysEqualSorted(submittedClean, correctIndices)) {
        score += marks;
        correctCount += 1;
      }
    }

    const percentage = maxScore > 0 ? Math.round((score / maxScore) * 1000) / 10 : 0;
    const nowIso = new Date(ctx.now()).toISOString();

    const info = ctx.db.prepare(`
      INSERT INTO quiz_attempts (
        quiz_id, student_id, answers_json, score, max_score, percentage,
        correct_count, total_questions, started_at, submitted_at, duration_seconds
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      req.user!.id,
      JSON.stringify(answers),
      score,
      maxScore,
      percentage,
      correctCount,
      questions.length,
      parsed.data.startedAt || nowIso,
      nowIso,
      parsed.data.durationSeconds
    );

    res.status(201).json({
      id: Number(info.lastInsertRowid),
      score,
      maxScore,
      percentage,
      correctCount,
      totalQuestions: questions.length,
      submittedAt: nowIso,
    });
  });

  // Teacher updates quiz status (draft / published / closed)
  router.put('/:id/status', requireRole('teacher'), (req, res) => {
    const id = parsePositiveInt(req.params.id);
    const status = String(req.body.status || '');
    if (!id || !['draft', 'published', 'closed'].includes(status)) {
      res.status(400).json({ error: 'Invalid quiz id or status.' });
      return;
    }
    const quiz = ctx.db.prepare('SELECT * FROM quizzes WHERE id = ?').get(id) as any;
    if (!quiz) {
      res.status(404).json({ error: 'Test not found.' });
      return;
    }
    if (quiz.teacher_id !== req.user!.id) {
      res.status(403).json({ error: 'You cannot modify another teacher’s test.' });
      return;
    }
    ctx.db.prepare('UPDATE quizzes SET status = ?, updated_at = ? WHERE id = ?').run(
      status,
      new Date(ctx.now()).toISOString(),
      id
    );
    res.json({ ok: true, status });
  });

  // Teacher deletes quiz
  router.delete('/:id', requireRole('teacher'), (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid test id.' });
      return;
    }
    const quiz = ctx.db.prepare('SELECT * FROM quizzes WHERE id = ?').get(id) as any;
    if (!quiz) {
      res.status(404).json({ error: 'Test not found.' });
      return;
    }
    if (quiz.teacher_id !== req.user!.id) {
      res.status(403).json({ error: 'You cannot delete another teacher’s test.' });
      return;
    }
    ctx.db.prepare('DELETE FROM quizzes WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // Teacher exports CSV of test results
  router.get('/:id/results/csv', requireRole('teacher', 'admin'), (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid test id.' });
      return;
    }
    const quiz = ctx.db.prepare('SELECT * FROM quizzes WHERE id = ?').get(id) as any;
    if (!quiz) {
      res.status(404).json({ error: 'Test not found.' });
      return;
    }
    if (req.user!.role === 'teacher' && quiz.teacher_id !== req.user!.id) {
      res.status(403).json({ error: 'You cannot export another teacher’s test results.' });
      return;
    }
    const attempts = ctx.db.prepare(`
      SELECT u.roll_number, u.full_name, qa.score, qa.max_score, qa.percentage,
             qa.correct_count, qa.total_questions, qa.duration_seconds, qa.submitted_at
      FROM quiz_attempts qa JOIN users u ON u.id = qa.student_id
      WHERE qa.quiz_id = ?
      ORDER BY qa.percentage DESC, u.roll_number ASC
    `).all(id) as any[];

    const csv = toCsv(
      ['Roll Number', 'Student Name', 'Score', 'Max Score', 'Percentage', 'Correct Questions', 'Total Questions', 'Seconds Taken', 'Submitted At'],
      attempts.map((a) => [
        a.roll_number,
        a.full_name,
        a.score,
        a.max_score,
        `${a.percentage}%`,
        a.correct_count,
        a.total_questions,
        a.duration_seconds,
        a.submitted_at,
      ])
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="test_${id}_results.csv"`);
    res.send(csv);
  });

  return router;
}
