import { Router } from 'express';
import { z } from 'zod';
import {
  type AppContext,
  createAuthMiddleware,
  parsePositiveInt,
  requireRole,
} from '../middleware/auth.ts';
import { getNumericSetting } from '../../database/db.ts';
import { toLocalDateString, validateRotatingCode } from '../services/attendanceMath.ts';
import { getDivisionLeaderboard, getStudentStats } from '../services/stats.ts';
import { logAudit } from '../services/audit.ts';

const pastLectureSchema = z.object({
  subjectId: z.coerce.number().int().positive('Please select a subject.'),
  heldCount: z.coerce.number().int().min(1, 'Held lectures must be at least 1.').max(500),
  attendedCount: z.coerce.number().int().min(0, 'Attended lectures cannot be negative.').max(500),
  note: z.string().trim().max(240).optional().default(''),
});

const attendanceRequestSchema = z.object({
  sessionId: z.coerce.number().int().positive().optional(),
  code: z.string().trim().regex(/^\d{4}$/, 'Enter the 4-digit class code.'),
  nfcMethod: z.enum(['classroom_tag', 'teacher_tag', 'manual_code']).optional().default('manual_code'),
  nfcTagUid: z.string().trim().max(120).optional().nullable(),
});

export function createStudentRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(ctx);
  router.use(requireAuth, requireRole('student'));

  router.get('/dashboard', (req, res) => {
    const studentId = req.user!.id;
    const stats = getStudentStats(ctx.db, studentId);
    if (!stats) {
      res.status(404).json({ error: 'Student enrollment not found.' });
      return;
    }

    const nowMs = ctx.now();
    const nowIso = new Date(nowMs).toISOString();
    const todayStr = toLocalDateString(nowMs);

    // Active sessions for the student's division (NEVER expose session_secret or rotating code!)
    const activeSessions = ctx.db.prepare(`
      SELECT s.id, s.subject_id AS subjectId, sub.code AS subjectCode, sub.name AS subjectName,
             s.room_code AS roomCode, s.started_at AS startedAt, s.expires_at AS expiresAt,
             u.full_name AS teacherName,
             ar.id AS requestId, ar.status AS requestStatus, ar.is_late_code AS isLateCode,
             ar.nfc_method AS nfcMethod,
             ca.wrong_attempts AS wrongAttempts, ca.locked AS locked,
             rec.status AS attendanceStatus
      FROM attendance_sessions s
      JOIN subjects sub ON sub.id = s.subject_id
      JOIN users u ON u.id = s.teacher_id
      LEFT JOIN attendance_requests ar ON ar.session_id = s.id AND ar.student_id = ?
      LEFT JOIN code_attempts ca ON ca.session_id = s.id AND ca.student_id = ?
      LEFT JOIN attendance_records rec ON rec.session_id = s.id AND rec.student_id = ?
      WHERE s.division_id = ? AND s.status = 'active' AND s.expires_at > ?
      ORDER BY s.started_at DESC
    `).all(studentId, studentId, studentId, stats.divisionId, nowIso);

    const flags = ctx.db.prepare(`
      SELECT f.id, f.flag_type AS flagType, f.reason, f.created_at AS createdAt,
             s.session_date AS sessionDate, sub.code AS subjectCode, sub.name AS subjectName
      FROM proxy_flags f
      LEFT JOIN attendance_sessions s ON s.id = f.session_id
      LEFT JOIN subjects sub ON sub.id = s.subject_id
      WHERE f.student_id = ?
      ORDER BY f.created_at DESC
    `).all(studentId);

    const pastLectures = ctx.db.prepare(`
      SELECT pl.id, pl.subject_id AS subjectId, sub.code AS subjectCode, sub.name AS subjectName,
             pl.held_count AS heldCount, pl.attended_count AS attendedCount,
             pl.entry_date AS entryDate, pl.note, pl.is_undone AS isUndone, pl.created_at AS createdAt
      FROM past_lectures pl
      JOIN subjects sub ON sub.id = pl.subject_id
      WHERE pl.student_id = ? AND pl.is_undone = 0
      ORDER BY pl.created_at DESC
    `).all(studentId) as any[];

    const recentHistory = ctx.db.prepare(`
      SELECT ar.id, ar.session_id AS sessionId, ar.record_date AS recordDate, ar.status,
             ar.source, ar.is_late_code AS isLateCode, ar.marked_at AS markedAt, ar.reason,
             sub.code AS subjectCode, sub.name AS subjectName,
             u.full_name AS teacherName
      FROM attendance_records ar
      JOIN attendance_sessions s ON s.id = ar.session_id
      JOIN subjects sub ON sub.id = ar.subject_id
      JOIN users u ON u.id = s.teacher_id
      WHERE ar.student_id = ? AND s.status = 'closed'
      ORDER BY ar.record_date DESC, ar.marked_at DESC
      LIMIT 12
    `).all(studentId);

    const leaderboard = getDivisionLeaderboard(ctx.db, stats.divisionId);
    const myRankEntry = leaderboard.find((l) => l.studentId === studentId) || null;

    res.json({
      stats,
      today: todayStr,
      rank: myRankEntry?.rank ?? null,
      divisionSize: leaderboard.length,
      activeSessions,
      flags,
      pastLectures: pastLectures.map((pl) => ({ ...pl, canUndo: pl.entryDate === todayStr })),
      recentHistory,
    });
  });

  router.get('/history', (req, res) => {
    const studentId = req.user!.id;
    const subjectId = req.query.subjectId ? parsePositiveInt(req.query.subjectId) : null;
    const statusFilter = String(req.query.status || 'all');
    const todayStr = toLocalDateString(ctx.now());

    const params: unknown[] = [studentId];
    let where = `WHERE ar.student_id = ? AND s.status = 'closed'`;
    if (subjectId) {
      where += ` AND ar.subject_id = ?`;
      params.push(subjectId);
    }
    if (statusFilter === 'present' || statusFilter === 'absent') {
      where += ` AND ar.status = ?`;
      params.push(statusFilter);
    }

    const records = ctx.db.prepare(`
      SELECT ar.id, ar.session_id AS sessionId, ar.record_date AS recordDate, ar.status,
             ar.source, ar.is_late_code AS isLateCode, ar.marked_at AS markedAt, ar.reason,
             sub.id AS subjectId, sub.code AS subjectCode, sub.name AS subjectName,
             u.full_name AS teacherName
      FROM attendance_records ar
      JOIN attendance_sessions s ON s.id = ar.session_id
      JOIN subjects sub ON sub.id = ar.subject_id
      JOIN users u ON u.id = s.teacher_id
      ${where}
      ORDER BY ar.record_date DESC, ar.marked_at DESC
    `).all(...params);

    const pastLectures = ctx.db.prepare(`
      SELECT pl.id, pl.subject_id AS subjectId, sub.code AS subjectCode, sub.name AS subjectName,
             pl.held_count AS heldCount, pl.attended_count AS attendedCount,
             pl.entry_date AS entryDate, pl.note, pl.created_at AS createdAt
      FROM past_lectures pl
      JOIN subjects sub ON sub.id = pl.subject_id
      WHERE pl.student_id = ? AND pl.is_undone = 0
      ORDER BY pl.created_at DESC
    `).all(studentId) as any[];

    res.json({
      records,
      pastLectures: pastLectures.map((pl) => ({ ...pl, canUndo: pl.entryDate === todayStr })),
    });
  });

  // Add self-entered past lectures (labeled self-entered to teachers and admin)
  router.post('/past-lectures', (req, res) => {
    const parsed = pastLectureSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid lecture counts.' });
      return;
    }

    const { subjectId, heldCount, attendedCount, note } = parsed.data;
    if (attendedCount > heldCount) {
      res.status(400).json({ error: 'Attended lectures cannot exceed lectures held.' });
      return;
    }

    const subject = ctx.db.prepare(
      'SELECT id, code, name, division_id FROM subjects WHERE id = ?'
    ).get(subjectId) as any;
    if (!subject || subject.division_id !== req.user!.divisionId) {
      res.status(400).json({ error: 'Please select a subject from your own division.' });
      return;
    }

    const nowMs = ctx.now();
    const nowIso = new Date(nowMs).toISOString();
    const entryDate = toLocalDateString(nowMs);

    const info = ctx.db.prepare(`
      INSERT INTO past_lectures (student_id, subject_id, held_count, attended_count, entry_date, note, is_undone, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?)
    `).run(req.user!.id, subjectId, heldCount, attendedCount, entryDate, note || null, nowIso);

    const id = Number(info.lastInsertRowid);
    logAudit(ctx.db, {
      actorId: req.user!.id,
      actorRole: 'student',
      actorName: req.user!.fullName,
      action: 'past_lectures_added',
      entityType: 'past_lecture',
      entityId: id,
      studentId: req.user!.id,
      reason: note || 'Self-entered baseline before using app',
      metadata: { subjectCode: subject.code, heldCount, attendedCount, selfEntered: true },
      nowIso,
    });

    const stats = getStudentStats(ctx.db, req.user!.id);
    res.status(201).json({ id, entryDate, stats });
  });

  // Undo self-entered past lectures (allowed on the same day only)
  router.delete('/past-lectures/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid entry id.' });
      return;
    }

    const entry = ctx.db.prepare(
      'SELECT * FROM past_lectures WHERE id = ? AND student_id = ? AND is_undone = 0'
    ).get(id, req.user!.id) as any;
    if (!entry) {
      res.status(404).json({ error: 'Past lecture entry not found.' });
      return;
    }

    const nowMs = ctx.now();
    const todayStr = toLocalDateString(nowMs);
    if (entry.entry_date !== todayStr) {
      res.status(403).json({ error: 'Self-entered past lectures can only be undone on the same day they were added.' });
      return;
    }

    const nowIso = new Date(nowMs).toISOString();
    ctx.db.prepare('UPDATE past_lectures SET is_undone = 1, undone_at = ? WHERE id = ?').run(nowIso, id);

    logAudit(ctx.db, {
      actorId: req.user!.id,
      actorRole: 'student',
      actorName: req.user!.fullName,
      action: 'past_lectures_undone',
      entityType: 'past_lecture',
      entityId: id,
      studentId: req.user!.id,
      metadata: { heldCount: entry.held_count, attendedCount: entry.attended_count },
      nowIso,
    });

    const stats = getStudentStats(ctx.db, req.user!.id);
    res.json({ ok: true, stats });
  });

  // Division leaderboard (podium for top 3, ties broken by lectures attended)
  router.get('/leaderboard', (req, res) => {
    const scope = String(req.query.scope || 'division');
    const divId = scope === 'college' ? null : req.user!.divisionId;
    const entries = getDivisionLeaderboard(ctx.db, divId);
    res.json({ scope, entries });
  });

  // Submit attendance request (NEVER marks student directly present!)
  router.post('/attendance-request', (req, res) => {
    const parsed = attendanceRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid attendance request.' });
      return;
    }

    const studentId = req.user!.id;
    const studentDivisionId = req.user!.divisionId;
    if (!studentDivisionId) {
      res.status(400).json({ error: 'You are not enrolled in any division.' });
      return;
    }

    const nowMs = ctx.now();
    const nowIso = new Date(nowMs).toISOString();
    const { sessionId: bodySessionId, code, nfcTagUid } = parsed.data;
    let nfcMethod = parsed.data.nfcMethod;
    let session: any = null;

    // Resolve & verify NFC tag when provided
    if (nfcTagUid) {
      const tag = ctx.db.prepare(`
        SELECT id, tag_uid, tag_type, room_code, division_id, teacher_id, active
        FROM nfc_tags
        WHERE tag_uid = ? AND active = 1
      `).get(nfcTagUid) as any;

      if (!tag) {
        res.status(400).json({ error: 'NFC tag is invalid or inactive.' });
        return;
      }

      if (tag.tag_type === 'classroom') {
        nfcMethod = 'classroom_tag';
        session = ctx.db.prepare(`
          SELECT * FROM attendance_sessions
          WHERE status = 'active' AND (room_code = ? OR division_id = ?)
          ORDER BY started_at DESC LIMIT 1
        `).get(tag.room_code, tag.division_id);
      } else {
        nfcMethod = 'teacher_tag';
        session = ctx.db.prepare(`
          SELECT * FROM attendance_sessions
          WHERE status = 'active' AND teacher_id = ?
          ORDER BY started_at DESC LIMIT 1
        `).get(tag.teacher_id);
      }

      if (!session) {
        res.status(400).json({ error: 'No active attendance session found for this NFC tag.' });
        return;
      }

      if (bodySessionId && session.id !== bodySessionId) {
        res.status(400).json({ error: 'NFC tag does not match the selected session.' });
        return;
      }
    } else if (bodySessionId) {
      session = ctx.db.prepare('SELECT * FROM attendance_sessions WHERE id = ?').get(bodySessionId);
      if (!session) {
        res.status(404).json({ error: 'Attendance session not found.' });
        return;
      }
    } else {
      session = ctx.db.prepare(`
        SELECT * FROM attendance_sessions
        WHERE division_id = ? AND status = 'active'
        ORDER BY started_at DESC LIMIT 1
      `).get(studentDivisionId);
    }

    if (!session) {
      res.status(400).json({ error: 'No active attendance session found for your division.' });
      return;
    }

    if (session.status !== 'active') {
      res.status(400).json({ error: 'This attendance session is no longer active.' });
      return;
    }

    if (new Date(session.expires_at).getTime() <= nowMs) {
      res.status(400).json({ error: 'This attendance session has expired.' });
      return;
    }

    if (session.division_id !== studentDivisionId) {
      res.status(403).json({ error: 'You are not enrolled in the division for this session.' });
      return;
    }

    // Duplicate prevention: reject if already requested or already marked present
    const existingReq = ctx.db.prepare(
      'SELECT id, status FROM attendance_requests WHERE session_id = ? AND student_id = ?'
    ).get(session.id, studentId) as { id: number; status: string } | undefined;
    if (existingReq) {
      res.status(409).json({
        error: `You have already submitted an attendance request for this session (status: ${existingReq.status}).`,
      });
      return;
    }

    const existingRec = ctx.db.prepare(
      'SELECT id, status FROM attendance_records WHERE session_id = ? AND student_id = ?'
    ).get(session.id, studentId) as { id: number; status: string } | undefined;
    if (existingRec && existingRec.status === 'present') {
      res.status(409).json({ error: 'Your attendance is already marked present for this session.' });
      return;
    }

    const maxAttempts = getNumericSetting(ctx.db, 'max_code_attempts', ctx.config.maxCodeAttemptsPerSession);
    const rotationSeconds = getNumericSetting(ctx.db, 'code_rotation_seconds', ctx.config.codeRotationSeconds);

    const attemptRow = ctx.db.prepare(
      'SELECT wrong_attempts, locked FROM code_attempts WHERE session_id = ? AND student_id = ?'
    ).get(session.id, studentId) as { wrong_attempts: number; locked: number } | undefined;

    if (attemptRow?.locked) {
      res.status(423).json({
        error: `You are locked out after ${maxAttempts} wrong code attempts for this session. Ask your teacher for manual review.`,
      });
      return;
    }

    const codeCheck = validateRotatingCode(session.session_secret, code, nowMs, rotationSeconds);
    if (!codeCheck.valid || codeCheck.matchedSlot === null) {
      const nextAttempts = (attemptRow?.wrong_attempts || 0) + 1;
      const shouldLock = nextAttempts >= maxAttempts ? 1 : 0;

      ctx.db.prepare(`
        INSERT INTO code_attempts (session_id, student_id, wrong_attempts, locked, last_attempt_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(session_id, student_id)
        DO UPDATE SET wrong_attempts = excluded.wrong_attempts, locked = excluded.locked, last_attempt_at = excluded.last_attempt_at
      `).run(session.id, studentId, nextAttempts, shouldLock, nowIso);

      if (shouldLock) {
        ctx.db.prepare(`
          INSERT INTO proxy_flags (student_id, session_id, raised_by, flag_type, reason, created_at)
          VALUES (?, ?, NULL, 'code_lockout', ?, ?)
        `).run(studentId, session.id, `Exceeded ${maxAttempts} wrong class code attempts`, nowIso);

        logAudit(ctx.db, {
          actorId: studentId,
          actorRole: 'student',
          actorName: req.user!.fullName,
          action: 'code_attempt_lockout',
          entityType: 'session',
          entityId: session.id,
          sessionId: session.id,
          studentId,
          reason: `Locked after ${maxAttempts} wrong code attempts`,
          nowIso,
        });

        res.status(423).json({
          error: `Incorrect code. You are now locked out after ${maxAttempts} failed attempts for this session.`,
          wrongAttempts: nextAttempts,
          remainingAttempts: 0,
          locked: true,
        });
        return;
      }

      res.status(400).json({
        error: `Incorrect class code. ${maxAttempts - nextAttempts} attempt(s) remaining.`,
        wrongAttempts: nextAttempts,
        remainingAttempts: maxAttempts - nextAttempts,
        locked: false,
      });
      return;
    }

    // Valid rotating code! Insert pending request — never mark directly present.
    const reqInfo = ctx.db.prepare(`
      INSERT INTO attendance_requests (
        session_id, student_id, submitted_code, code_slot, is_late_code,
        nfc_method, nfc_tag_uid, status, requested_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(
      session.id,
      studentId,
      code,
      codeCheck.matchedSlot,
      codeCheck.isLateCode ? 1 : 0,
      nfcMethod,
      nfcTagUid || null,
      nowIso
    );

    const requestId = Number(reqInfo.lastInsertRowid);

    logAudit(ctx.db, {
      actorId: studentId,
      actorRole: 'student',
      actorName: req.user!.fullName,
      action: 'attendance_request_submitted',
      entityType: 'attendance_request',
      entityId: requestId,
      sessionId: session.id,
      studentId,
      metadata: {
        nfcMethod,
        nfcTagUid: nfcTagUid || null,
        isLateCode: codeCheck.isLateCode,
      },
      nowIso,
    });

    res.status(201).json({
      id: requestId,
      sessionId: session.id,
      status: 'pending',
      isLateCode: codeCheck.isLateCode,
      nfcMethod,
      message: codeCheck.isLateCode
        ? 'Request sent (tagged as Late code from previous 30s slot). Waiting for teacher approval.'
        : 'Attendance request sent. Waiting for teacher approval.',
    });
  });

  return router;
}
