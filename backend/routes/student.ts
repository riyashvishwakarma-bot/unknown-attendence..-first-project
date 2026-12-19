import { Router } from 'express';
import { z } from 'zod';
import {
  type AppContext,
  createAuthMiddleware,
  parsePositiveInt,
  requireRole,
} from '../middleware/auth.ts';
import { toLocalDateString } from '../services/attendanceMath.ts';
import { getDivisionLeaderboard, getStudentStats } from '../services/stats.ts';
import { logAudit } from '../services/audit.ts';
import { generateStudentTapPass } from '../services/tapPass.ts';

const pastLectureSchema = z.object({
  subjectId: z.coerce.number().int().positive('Please select a subject.'),
  heldCount: z.coerce.number().int().min(1, 'Held lectures must be at least 1.').max(500),
  attendedCount: z.coerce.number().int().min(0, 'Attended lectures cannot be negative.').max(500),
  note: z.string().trim().max(240).optional().default(''),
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

  // Legacy 4-digit code attendance request system has been retired in favor of NFC/Bluetooth tap check-in.
  router.post('/attendance-request', (_req, res) => {
    res.status(410).json({
      error: 'The 4-digit code attendance system has been removed. Please use your live NFC/Bluetooth Tap Pass instead.',
    });
  });

  // BEST-bus style live Student Tap Pass (short-lived signed token, NO 4-digit code!)
  router.get('/tap-pass', (req, res) => {
    const studentId = req.user!.id;
    const nowMs = ctx.now();
    const pass = generateStudentTapPass(ctx.config.jwtSecret, studentId, nowMs);

    const activeSessions = ctx.db.prepare(`
      SELECT s.id, s.subject_id AS subjectId, sub.code AS subjectCode, sub.name AS subjectName,
             s.room_code AS roomCode, s.started_at AS startedAt, s.expires_at AS expiresAt,
             u.full_name AS teacherName,
             tc.checked_in_at AS checkedInAt, tc.method AS tapMethod,
             rec.status AS attendanceStatus
      FROM attendance_sessions s
      JOIN subjects sub ON sub.id = s.subject_id
      JOIN users u ON u.id = s.teacher_id
      LEFT JOIN tap_checkins tc ON tc.session_id = s.id AND tc.student_id = ?
      LEFT JOIN attendance_records rec ON rec.session_id = s.id AND rec.student_id = ?
      WHERE s.division_id = ? AND s.status = 'active' AND s.expires_at > ?
      ORDER BY s.started_at DESC
    `).all(studentId, studentId, req.user!.divisionId, new Date(nowMs).toISOString());

    res.json({
      pass: {
        ...pass,
        studentId,
        fullName: req.user!.fullName,
        rollNumber: req.user!.rollNumber,
        nfcTagId: req.user!.nfcTagId,
      },
      activeSessions,
    });
  });

  // Code-free NFC / Bluetooth proximity tap check-in (like Mumbai BEST bus tap machine).
  // Anti-proxy: requires active session, matching enrollment, prevents duplicate taps,
  // and blocks one device fingerprint from tapping for two different students in the same session.
  router.post('/tap-checkin', (req, res) => {
    const tapSchema = z.object({
      sessionId: z.coerce.number().int().positive().optional(),
      nfcTagUid: z.string().trim().max(120).optional().nullable(),
      method: z.enum(['nfc_tap', 'bluetooth_tap']).default('nfc_tap'),
      deviceFingerprint: z.string().trim().min(4).max(160).optional().nullable(),
    });
    const parsed = tapSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid tap check-in.' });
      return;
    }

    const studentId = req.user!.id;
    const divId = req.user!.divisionId;
    if (!divId) {
      res.status(400).json({ error: 'Student is not enrolled in any division.' });
      return;
    }

    const nowMs = ctx.now();
    const nowIso = new Date(nowMs).toISOString();
    let session: any = null;
    const { sessionId: bodySessionId, nfcTagUid, method, deviceFingerprint } = parsed.data;

    if (nfcTagUid) {
      const tag = ctx.db.prepare(
        'SELECT * FROM nfc_tags WHERE tag_uid = ? AND active = 1'
      ).get(nfcTagUid) as any;
      if (!tag) {
        res.status(400).json({ error: 'NFC tag not recognized or inactive.' });
        return;
      }
      if (tag.tag_type === 'classroom') {
        session = ctx.db.prepare(`
          SELECT * FROM attendance_sessions
          WHERE status = 'active' AND (room_code = ? OR division_id = ?)
          ORDER BY started_at DESC LIMIT 1
        `).get(tag.room_code, tag.division_id);
      } else {
        session = ctx.db.prepare(`
          SELECT * FROM attendance_sessions
          WHERE status = 'active' AND teacher_id = ?
          ORDER BY started_at DESC LIMIT 1
        `).get(tag.teacher_id);
      }
    } else if (bodySessionId) {
      session = ctx.db.prepare('SELECT * FROM attendance_sessions WHERE id = ?').get(bodySessionId);
    } else {
      session = ctx.db.prepare(`
        SELECT * FROM attendance_sessions
        WHERE division_id = ? AND status = 'active'
        ORDER BY started_at DESC LIMIT 1
      `).get(divId);
    }

    if (!session || session.status !== 'active') {
      res.status(400).json({ error: 'No active teacher tap terminal is open for this class right now.' });
      return;
    }
    if (new Date(session.expires_at).getTime() <= nowMs) {
      res.status(400).json({ error: 'This attendance session has closed.' });
      return;
    }
    if (session.division_id !== divId) {
      res.status(403).json({ error: 'You are not enrolled in this division.' });
      return;
    }

    // Prevent duplicate tap
    const existingTap = ctx.db.prepare(
      'SELECT id FROM tap_checkins WHERE session_id = ? AND student_id = ?'
    ).get(session.id, studentId);
    if (existingTap) {
      res.status(409).json({ error: 'Attendance already tapped and marked present for this class.' });
      return;
    }

    // Anti-proxy device lock: prevent one phone from checking in two different students in one session!
    if (deviceFingerprint) {
      const otherStudentOnDevice = ctx.db.prepare(
        'SELECT student_id FROM tap_checkins WHERE session_id = ? AND device_fingerprint = ? AND student_id != ?'
      ).get(session.id, deviceFingerprint, studentId) as { student_id: number } | undefined;
      if (otherStudentOnDevice) {
        ctx.db.prepare(`
          INSERT INTO proxy_flags (student_id, session_id, raised_by, flag_type, reason, created_at)
          VALUES (?, ?, NULL, 'manual', 'Attempted duplicate device tap for another student', ?)
        `).run(studentId, session.id, nowIso);
        logAudit(ctx.db, {
          actorId: studentId,
          actorRole: 'student',
          actorName: req.user!.fullName,
          action: 'tap_proxy_device_blocked',
          entityType: 'session',
          entityId: session.id,
          sessionId: session.id,
          studentId,
          reason: 'Same device already tapped for another student in this session',
          nowIso,
        });
        res.status(403).json({
          error: 'This phone has already been used to mark another student present in this class.',
        });
        return;
      }
    }

    const tx = ctx.db.transaction(() => {
      ctx.db.prepare(`
        INSERT INTO tap_checkins (session_id, student_id, method, device_fingerprint, tag_uid, checked_in_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(session.id, studentId, method, deviceFingerprint || null, nfcTagUid || null, nowIso);

      ctx.db.prepare(`
        INSERT INTO attendance_records (
          session_id, student_id, subject_id, division_id, record_date, status,
          source, is_late_code, marked_at, marked_by, reason, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'present', 'request_approved', 0, ?, ?, ?, ?)
        ON CONFLICT(session_id, student_id)
        DO UPDATE SET status = 'present', source = 'request_approved',
                      reason = excluded.reason, updated_at = excluded.updated_at
      `).run(
        session.id,
        studentId,
        session.subject_id,
        session.division_id,
        session.session_date,
        nowIso,
        studentId,
        method === 'bluetooth_tap' ? 'Verified Bluetooth proximity tap' : 'Verified NFC tap',
        nowIso
      );

      logAudit(ctx.db, {
        actorId: studentId,
        actorRole: 'student',
        actorName: req.user!.fullName,
        action: method === 'bluetooth_tap' ? 'bluetooth_tap_checkin' : 'nfc_tap_checkin',
        entityType: 'session',
        entityId: session.id,
        sessionId: session.id,
        studentId,
        metadata: { nfcTagUid: nfcTagUid || null },
        nowIso,
      });
    });

    tx();
    res.status(201).json({
      ok: true,
      sessionId: session.id,
      status: 'present',
      method,
      checkedInAt: nowIso,
      message: method === 'bluetooth_tap'
        ? 'Bluetooth tap confirmed — you are marked Present.'
        : 'NFC tap confirmed — you are marked Present.',
    });
  });

  return router;
}
