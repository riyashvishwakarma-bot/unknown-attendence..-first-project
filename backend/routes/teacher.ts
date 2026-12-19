import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  type AppContext,
  createAuthMiddleware,
  parsePositiveInt,
  requireRole,
} from '../middleware/auth.ts';
import { getNumericSetting } from '../../database/db.ts';
import {
  generateRotatingCode,
  getCodeSlot,
  getSlotSecondsRemaining,
  toLocalDateString,
} from '../services/attendanceMath.ts';
import { getStudentStats, getThreshold } from '../services/stats.ts';
import { logAudit } from '../services/audit.ts';
import { toCsv } from '../services/csv.ts';
import { verifyStudentTapPass } from '../services/tapPass.ts';

const startSessionSchema = z.object({
  subjectId: z.coerce.number().int().positive('Please select a subject.'),
  divisionId: z.coerce.number().int().positive('Please select a division.'),
  roomCode: z.string().trim().max(40).optional(),
  durationMinutes: z.coerce.number().int().min(1).max(60).optional(),
});

const decisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  note: z.string().trim().max(240).optional(),
});

const manualMarkSchema = z.object({
  studentId: z.coerce.number().int().positive(),
  status: z.enum(['present', 'absent']),
  reason: z.string().trim().max(300).optional(),
});

const spotCheckMarkSchema = z.object({
  studentId: z.coerce.number().int().positive(),
  result: z.enum(['here', 'not_here']),
});

const closeSessionSchema = z.object({
  headCount: z.coerce.number().int().min(0, 'Head count must be 0 or higher.').max(500),
  note: z.string().trim().max(300).optional(),
});

export function createTeacherRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(ctx);
  router.use(requireAuth, requireRole('teacher'));

  function assertOwnsSession(sessionId: number, teacherId: number): { session?: any; error?: string; status?: number } {
    const session = ctx.db.prepare(`
      SELECT s.*, sub.code AS subject_code, sub.name AS subject_name,
             d.code AS division_code, d.name AS division_name,
             c.name AS class_name
      FROM attendance_sessions s
      JOIN subjects sub ON sub.id = s.subject_id
      JOIN divisions d ON d.id = s.division_id
      JOIN academic_classes c ON c.id = s.class_id
      WHERE s.id = ?
    `).get(sessionId) as any;

    if (!session) {
      return { status: 404, error: 'Attendance session not found.' };
    }
    if (session.teacher_id !== teacherId) {
      return { status: 403, error: 'Access denied. You cannot manage another teacher’s session.' };
    }
    return { session };
  }

  router.get('/dashboard', (req, res) => {
    const teacherId = req.user!.id;
    const nowMs = ctx.now();
    const threshold = getThreshold(ctx.db);

    const assignments = ctx.db.prepare(`
      SELECT ta.id, ta.subject_id AS subjectId, ta.division_id AS divisionId, ta.class_id AS classId,
             ta.room_code AS roomCode,
             sub.code AS subjectCode, sub.name AS subjectName,
             d.code AS divisionCode, d.name AS divisionName,
             c.name AS className
      FROM teacher_assignments ta
      JOIN subjects sub ON sub.id = ta.subject_id
      JOIN divisions d ON d.id = ta.division_id
      JOIN academic_classes c ON c.id = ta.class_id
      WHERE ta.teacher_id = ?
      ORDER BY d.code ASC, sub.code ASC
    `).all(teacherId) as any[];

    const activeSessions = ctx.db.prepare(`
      SELECT s.id, s.subject_id AS subjectId, s.division_id AS divisionId, s.room_code AS roomCode,
             s.session_date AS sessionDate, s.started_at AS startedAt, s.expires_at AS expiresAt,
             sub.code AS subjectCode, sub.name AS subjectName,
             d.code AS divisionCode, d.name AS divisionName,
             (SELECT COUNT(*) FROM attendance_requests ar WHERE ar.session_id = s.id AND ar.status = 'pending') AS pendingCount,
             (SELECT COUNT(*) FROM attendance_records rec WHERE rec.session_id = s.id AND rec.status = 'present') AS presentCount
      FROM attendance_sessions s
      JOIN subjects sub ON sub.id = s.subject_id
      JOIN divisions d ON d.id = s.division_id
      WHERE s.teacher_id = ? AND s.status = 'active'
      ORDER BY s.started_at DESC
    `).all(teacherId);

    const closedStats = ctx.db.prepare(`
      SELECT COUNT(*) AS classesHeld,
             COALESCE(SUM(count_mismatch), 0) AS countMismatches
      FROM attendance_sessions
      WHERE teacher_id = ? AND status = 'closed'
    `).get(teacherId) as { classesHeld: number; countMismatches: number };

    const recordTotals = ctx.db.prepare(`
      SELECT COUNT(*) AS totalRecords,
             COALESCE(SUM(CASE WHEN ar.status = 'present' THEN 1 ELSE 0 END), 0) AS presentRecords
      FROM attendance_records ar
      JOIN attendance_sessions s ON s.id = ar.session_id
      WHERE s.teacher_id = ? AND s.status = 'closed'
    `).get(teacherId) as { totalRecords: number; presentRecords: number };

    const avgPresentRate = recordTotals.totalRecords > 0
      ? Math.round((recordTotals.presentRecords / recordTotals.totalRecords) * 1000) / 10
      : 0;

    // Students enrolled in divisions taught by this teacher
    const divIds = Array.from(new Set(assignments.map((a) => a.divisionId)));
    let belowThresholdCount = 0;
    let flagsRaised = 0;
    if (divIds.length > 0) {
      const placeholders = divIds.map(() => '?').join(',');
      const students = ctx.db.prepare(
        `SELECT id FROM users WHERE role = 'student' AND active = 1 AND division_id IN (${placeholders})`
      ).all(...divIds) as { id: number }[];
      for (const st of students) {
        const stStats = getStudentStats(ctx.db, st.id);
        if (stStats && stStats.overall.belowThreshold) belowThresholdCount++;
      }
      const flagRow = ctx.db.prepare(`
        SELECT COUNT(*) AS cnt FROM proxy_flags f
        JOIN users u ON u.id = f.student_id
        WHERE u.division_id IN (${placeholders})
      `).get(...divIds) as { cnt: number };
      flagsRaised = flagRow.cnt;
    }

    const recentSessions = ctx.db.prepare(`
      SELECT s.id, s.session_date AS sessionDate, s.started_at AS startedAt, s.ended_at AS endedAt,
             s.room_code AS roomCode, s.status, s.head_count_entered AS headCountEntered,
             s.approved_count AS approvedCount, s.count_mismatch AS countMismatch,
             s.mismatch_delta AS mismatchDelta,
             sub.code AS subjectCode, sub.name AS subjectName,
             d.code AS divisionCode, d.name AS divisionName,
             (SELECT COUNT(*) FROM attendance_records rec WHERE rec.session_id = s.id AND rec.status = 'present') AS presentCount,
             (SELECT COUNT(*) FROM attendance_records rec WHERE rec.session_id = s.id) AS totalCount
      FROM attendance_sessions s
      JOIN subjects sub ON sub.id = s.subject_id
      JOIN divisions d ON d.id = s.division_id
      WHERE s.teacher_id = ?
      ORDER BY s.started_at DESC
      LIMIT 15
    `).all(teacherId);

    const teacherTag = ctx.db.prepare(
      "SELECT tag_uid FROM nfc_tags WHERE teacher_id = ? AND tag_type = 'teacher' AND active = 1 LIMIT 1"
    ).get(teacherId) as { tag_uid: string } | undefined;

    res.json({
      threshold,
      today: toLocalDateString(nowMs),
      teacherNfcTag: teacherTag?.tag_uid ?? req.user!.nfcTagId,
      stats: {
        classesHeld: closedStats.classesHeld,
        avgPresentRate,
        studentsBelow75: belowThresholdCount,
        flagsRaised,
        countMismatches: closedStats.countMismatches,
      },
      assignments,
      activeSessions,
      recentSessions,
    });
  });

  // Start an attendance session
  router.post('/sessions', (req, res) => {
    const parsed = startSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid session parameters.' });
      return;
    }

    const teacherId = req.user!.id;
    const { subjectId, divisionId } = parsed.data;

    const assignment = ctx.db.prepare(`
      SELECT ta.*, d.room_code AS div_room_code, d.code AS division_code, sub.code AS subject_code, sub.name AS subject_name
      FROM teacher_assignments ta
      JOIN divisions d ON d.id = ta.division_id
      JOIN subjects sub ON sub.id = ta.subject_id
      WHERE ta.teacher_id = ? AND ta.subject_id = ? AND ta.division_id = ?
    `).get(teacherId, subjectId, divisionId) as any;

    if (!assignment) {
      res.status(403).json({ error: 'You are not assigned to teach this subject for the selected division.' });
      return;
    }

    const existingActive = ctx.db.prepare(`
      SELECT id FROM attendance_sessions
      WHERE teacher_id = ? AND division_id = ? AND subject_id = ? AND status = 'active'
    `).get(teacherId, divisionId, subjectId) as { id: number } | undefined;
    if (existingActive) {
      res.status(409).json({
        error: 'An active session for this subject and division is already running.',
        sessionId: existingActive.id,
      });
      return;
    }

    const defaultMinutes = getNumericSetting(ctx.db, 'default_session_minutes', ctx.config.defaultSessionMinutes);
    const durationMinutes = parsed.data.durationMinutes ?? defaultMinutes;
    const roomCode = parsed.data.roomCode || assignment.room_code || assignment.div_room_code || 'TBD';

    const nowMs = ctx.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresIso = new Date(nowMs + durationMinutes * 60_000).toISOString();
    const sessionDate = toLocalDateString(nowMs);
    const sessionSecret = crypto.randomBytes(24).toString('hex');

    const info = ctx.db.prepare(`
      INSERT INTO attendance_sessions (
        teacher_id, subject_id, class_id, division_id, room_code, session_secret,
        session_date, started_at, expires_at, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
    `).run(
      teacherId,
      subjectId,
      assignment.class_id,
      divisionId,
      roomCode,
      sessionSecret,
      sessionDate,
      nowIso,
      expiresIso,
      nowIso
    );

    const sessionId = Number(info.lastInsertRowid);
    logAudit(ctx.db, {
      actorId: teacherId,
      actorRole: 'teacher',
      actorName: req.user!.fullName,
      action: 'session_started',
      entityType: 'session',
      entityId: sessionId,
      sessionId,
      metadata: {
        subjectCode: assignment.subject_code,
        divisionCode: assignment.division_code,
        roomCode,
        durationMinutes,
      },
      nowIso,
    });

    res.status(201).json({ id: sessionId, expiresAt: expiresIso, roomCode });
  });

  // Live view of session (rotating code, countdown, pending requests, present/absent, roster, spot-checks)
  router.get('/sessions/:id/live', (req, res) => {
    const sessionId = parsePositiveInt(req.params.id);
    if (!sessionId) {
      res.status(400).json({ error: 'Invalid session id.' });
      return;
    }

    const check = assertOwnsSession(sessionId, req.user!.id);
    if (!check.session) {
      res.status(check.status!).json({ error: check.error });
      return;
    }
    const session = check.session;

    const nowMs = ctx.now();
    const rotationSeconds = getNumericSetting(ctx.db, 'code_rotation_seconds', ctx.config.codeRotationSeconds);
    const currentSlot = getCodeSlot(nowMs, rotationSeconds);
    const rotatingCode = session.status === 'active'
      ? generateRotatingCode(session.session_secret, currentSlot)
      : null;
    const codeSecondsRemaining = session.status === 'active'
      ? getSlotSecondsRemaining(nowMs, rotationSeconds)
      : 0;
    const expiresInSeconds = session.status === 'active'
      ? Math.max(0, Math.floor((new Date(session.expires_at).getTime() - nowMs) / 1000))
      : 0;
    const isExpired = session.status === 'active' && new Date(session.expires_at).getTime() <= nowMs;

    const requests = ctx.db.prepare(`
      SELECT ar.id, ar.student_id AS studentId, ar.submitted_code AS submittedCode,
             ar.is_late_code AS isLateCode, ar.nfc_method AS nfcMethod, ar.nfc_tag_uid AS nfcTagUid,
             ar.status, ar.requested_at AS requestedAt, ar.reviewed_at AS reviewedAt, ar.review_note AS reviewNote,
             u.full_name AS studentName, u.roll_number AS rollNumber,
             (SELECT COUNT(*) FROM proxy_flags pf WHERE pf.student_id = u.id) AS flagCount
      FROM attendance_requests ar
      JOIN users u ON u.id = ar.student_id
      WHERE ar.session_id = ?
      ORDER BY ar.requested_at ASC
    `).all(sessionId) as any[];

    const rosterRows = ctx.db.prepare(`
      SELECT u.id AS studentId, u.full_name AS fullName, u.roll_number AS rollNumber, u.email,
             rec.status AS recordStatus, rec.source AS recordSource, rec.is_late_code AS isLateCode,
             rec.reason AS recordReason, rec.marked_at AS markedAt, rec.updated_at AS updatedAt,
             ar.id AS requestId, ar.status AS requestStatus, ar.nfc_method AS nfcMethod,
             ca.wrong_attempts AS wrongAttempts, ca.locked AS locked,
             (SELECT COUNT(*) FROM proxy_flags pf WHERE pf.student_id = u.id) AS flagCount,
             (SELECT COALESCE(SUM(pl.held_count), 0) FROM past_lectures pl WHERE pl.student_id = u.id AND pl.subject_id = ? AND pl.is_undone = 0) AS selfEnteredHeld
      FROM users u
      LEFT JOIN attendance_records rec ON rec.session_id = ? AND rec.student_id = u.id
      LEFT JOIN attendance_requests ar ON ar.session_id = ? AND ar.student_id = u.id
      LEFT JOIN code_attempts ca ON ca.session_id = ? AND ca.student_id = u.id
      WHERE u.role = 'student' AND u.active = 1 AND u.division_id = ?
      ORDER BY u.roll_number ASC
    `).all(session.subject_id, sessionId, sessionId, sessionId, session.division_id) as any[];

    const latestSpotCheck = ctx.db.prepare(`
      SELECT * FROM spot_checks WHERE session_id = ? ORDER BY created_at DESC LIMIT 1
    `).get(sessionId) as any;

    let spotCheckData = null;
    if (latestSpotCheck) {
      const items = ctx.db.prepare(`
        SELECT sci.id, sci.student_id AS studentId, sci.was_previously_flagged AS wasPreviouslyFlagged,
               sci.result, sci.checked_at AS checkedAt,
               u.full_name AS studentName, u.roll_number AS rollNumber
        FROM spot_check_items sci
        JOIN users u ON u.id = sci.student_id
        WHERE sci.spot_check_id = ?
        ORDER BY sci.was_previously_flagged DESC, u.roll_number ASC
      `).all(latestSpotCheck.id);
      spotCheckData = {
        id: latestSpotCheck.id,
        createdAt: latestSpotCheck.created_at,
        items,
      };
    }

    const classroomTag = ctx.db.prepare(
      "SELECT tag_uid FROM nfc_tags WHERE (room_code = ? OR division_id = ?) AND tag_type = 'classroom' AND active = 1 LIMIT 1"
    ).get(session.room_code, session.division_id) as { tag_uid: string } | undefined;

    const teacherTag = ctx.db.prepare(
      "SELECT tag_uid FROM nfc_tags WHERE teacher_id = ? AND tag_type = 'teacher' AND active = 1 LIMIT 1"
    ).get(req.user!.id) as { tag_uid: string } | undefined;

    const auditTrail = ctx.db.prepare(`
      SELECT id, actor_role AS actorRole, actor_name AS actorName, action,
             student_id AS studentId, reason, metadata_json AS metadataJson, created_at AS createdAt
      FROM audit_logs
      WHERE session_id = ?
      ORDER BY created_at DESC
      LIMIT 30
    `).all(sessionId);

    const presentList = rosterRows.filter((r) => r.recordStatus === 'present');
    const absentList = rosterRows.filter((r) => r.recordStatus !== 'present');
    const pendingRequests = requests.filter((r) => r.status === 'pending');

    const tapCheckins = ctx.db.prepare(`
      SELECT tc.id, tc.student_id AS studentId, tc.method, tc.tag_uid AS tagUid,
             tc.checked_in_at AS checkedInAt,
             u.full_name AS studentName, u.roll_number AS rollNumber,
             (SELECT COUNT(*) FROM proxy_flags pf WHERE pf.student_id = u.id) AS flagCount
      FROM tap_checkins tc
      JOIN users u ON u.id = tc.student_id
      WHERE tc.session_id = ?
      ORDER BY tc.checked_in_at DESC
    `).all(sessionId);

    res.json({
      session: {
        id: session.id,
        subjectId: session.subject_id,
        subjectCode: session.subject_code,
        subjectName: session.subject_name,
        divisionId: session.division_id,
        divisionCode: session.division_code,
        divisionName: session.division_name,
        className: session.class_name,
        roomCode: session.room_code,
        sessionDate: session.session_date,
        startedAt: session.started_at,
        expiresAt: session.expires_at,
        endedAt: session.ended_at,
        status: session.status,
        headCountEntered: session.head_count_entered,
        approvedCount: session.approved_count,
        countMismatch: Boolean(session.count_mismatch),
        mismatchDelta: session.mismatch_delta,
        isSameDay: session.session_date === toLocalDateString(nowMs),
      },
      liveCode: {
        code: rotatingCode,
        rotationSeconds,
        secondsRemaining: codeSecondsRemaining,
        expiresInSeconds,
        isExpired,
      },
      nfc: {
        classroomTagUid: classroomTag?.tag_uid ?? null,
        teacherTagUid: teacherTag?.tag_uid ?? null,
      },
      pendingRequests,
      presentList,
      absentList,
      roster: rosterRows,
      tapCheckins,
      spotCheck: spotCheckData,
      auditTrail,
    });
  });

  // BEST-bus style Tap Machine scan: accepts student's rotating signed pass token, NFC tag UID, or direct studentId tap.
  router.post('/sessions/:id/tap-scan', (req, res) => {
    const sessionId = parsePositiveInt(req.params.id);
    if (!sessionId) {
      res.status(400).json({ error: 'Invalid session id.' });
      return;
    }

    const scanSchema = z.object({
      passToken: z.string().trim().max(200).optional(),
      tagUid: z.string().trim().max(120).optional(),
      studentId: z.coerce.number().int().positive().optional(),
      method: z.enum(['nfc_tap', 'bluetooth_tap', 'teacher_pass_scan']).default('teacher_pass_scan'),
    });
    const parsed = scanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a student tap pass, NFC tag, or select a student.' });
      return;
    }

    const check = assertOwnsSession(sessionId, req.user!.id);
    if (!check.session) {
      res.status(check.status!).json({ error: check.error });
      return;
    }
    const session = check.session;
    if (session.status !== 'active') {
      res.status(400).json({ error: 'This tap session is no longer active.' });
      return;
    }

    const nowMs = ctx.now();
    const nowIso = new Date(nowMs).toISOString();
    let targetStudent: any = null;
    let passSlot: number | null = null;
    let recordedTag: string | null = parsed.data.tagUid || null;

    if (parsed.data.passToken) {
      const verified = verifyStudentTapPass(ctx.config.jwtSecret, parsed.data.passToken, nowMs);
      if (!verified.valid || !verified.studentId) {
        res.status(400).json({ error: verified.reason || 'Invalid or expired student tap pass.' });
        return;
      }
      passSlot = verified.slot ?? null;
      targetStudent = ctx.db.prepare("SELECT * FROM users WHERE id = ? AND role = 'student'").get(verified.studentId);
    } else if (parsed.data.tagUid) {
      targetStudent = ctx.db.prepare("SELECT * FROM users WHERE nfc_tag_id = ? AND role = 'student'").get(parsed.data.tagUid);
      if (!targetStudent) {
        res.status(404).json({ error: 'No student found for this NFC tag UID.' });
        return;
      }
    } else if (parsed.data.studentId) {
      targetStudent = ctx.db.prepare("SELECT * FROM users WHERE id = ? AND role = 'student'").get(parsed.data.studentId);
    }

    if (!targetStudent) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    if (targetStudent.division_id !== session.division_id) {
      res.status(403).json({
        error: `${targetStudent.full_name} is not enrolled in Division ${session.division_code}.`,
      });
      return;
    }

    const alreadyTapped = ctx.db.prepare(
      'SELECT id FROM tap_checkins WHERE session_id = ? AND student_id = ?'
    ).get(sessionId, targetStudent.id);
    if (alreadyTapped) {
      res.status(409).json({
        error: `${targetStudent.full_name} (${targetStudent.roll_number}) is already tapped in.`,
      });
      return;
    }

    const tx = ctx.db.transaction(() => {
      ctx.db.prepare(`
        INSERT INTO tap_checkins (session_id, student_id, method, tag_uid, pass_slot, checked_in_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(sessionId, targetStudent.id, parsed.data.method, recordedTag, passSlot, nowIso);

      ctx.db.prepare(`
        INSERT INTO attendance_records (
          session_id, student_id, subject_id, division_id, record_date, status,
          source, is_late_code, marked_at, marked_by, reason, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'present', 'request_approved', 0, ?, ?, ?, ?)
        ON CONFLICT(session_id, student_id)
        DO UPDATE SET status = 'present', source = 'request_approved',
                      marked_by = excluded.marked_by, reason = excluded.reason,
                      updated_at = excluded.updated_at
      `).run(
        sessionId,
        targetStudent.id,
        session.subject_id,
        session.division_id,
        session.session_date,
        nowIso,
        req.user!.id,
        `Tap machine scan (${parsed.data.method.replace(/_/g, ' ')})`,
        nowIso
      );

      logAudit(ctx.db, {
        actorId: req.user!.id,
        actorRole: 'teacher',
        actorName: req.user!.fullName,
        action: 'tap_machine_scan',
        entityType: 'session',
        entityId: sessionId,
        sessionId,
        studentId: targetStudent.id,
        metadata: { method: parsed.data.method, tagUid: recordedTag },
        nowIso,
      });
    });

    tx();
    res.status(201).json({
      ok: true,
      student: {
        id: targetStudent.id,
        fullName: targetStudent.full_name,
        rollNumber: targetStudent.roll_number,
      },
      method: parsed.data.method,
      checkedInAt: nowIso,
    });
  });

  // Undo a tap check-in on the live terminal
  router.delete('/sessions/:id/tap-checkins/:studentId', (req, res) => {
    const sessionId = parsePositiveInt(req.params.id);
    const studentId = parsePositiveInt(req.params.studentId);
    if (!sessionId || !studentId) {
      res.status(400).json({ error: 'Invalid session or student id.' });
      return;
    }
    const check = assertOwnsSession(sessionId, req.user!.id);
    if (!check.session) {
      res.status(check.status!).json({ error: check.error });
      return;
    }
    const tx = ctx.db.transaction(() => {
      ctx.db.prepare('DELETE FROM tap_checkins WHERE session_id = ? AND student_id = ?').run(sessionId, studentId);
      ctx.db.prepare('DELETE FROM attendance_records WHERE session_id = ? AND student_id = ?').run(sessionId, studentId);
      logAudit(ctx.db, {
        actorId: req.user!.id,
        actorRole: 'teacher',
        actorName: req.user!.fullName,
        action: 'tap_checkin_undone',
        entityType: 'session',
        entityId: sessionId,
        sessionId,
        studentId,
        nowIso: new Date(ctx.now()).toISOString(),
      });
    });
    tx();
    res.json({ ok: true });
  });

  // Approve or reject a single pending request
  router.post('/sessions/:id/requests/:requestId/decision', (req, res) => {
    const sessionId = parsePositiveInt(req.params.id);
    const requestId = parsePositiveInt(req.params.requestId);
    if (!sessionId || !requestId) {
      res.status(400).json({ error: 'Invalid session or request id.' });
      return;
    }

    const parsed = decisionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid decision.' });
      return;
    }

    const check = assertOwnsSession(sessionId, req.user!.id);
    if (!check.session) {
      res.status(check.status!).json({ error: check.error });
      return;
    }
    const session = check.session;
    if (session.status !== 'active') {
      res.status(400).json({ error: 'Cannot review requests on a closed session.' });
      return;
    }

    const requestRow = ctx.db.prepare(
      'SELECT * FROM attendance_requests WHERE id = ? AND session_id = ?'
    ).get(requestId, sessionId) as any;
    if (!requestRow) {
      res.status(404).json({ error: 'Attendance request not found.' });
      return;
    }

    const nowIso = new Date(ctx.now()).toISOString();
    const statusValue = parsed.data.decision === 'approve' ? 'approved' : 'rejected';

    const tx = ctx.db.transaction(() => {
      ctx.db.prepare(`
        UPDATE attendance_requests
        SET status = ?, reviewed_at = ?, reviewed_by = ?, review_note = ?
        WHERE id = ?
      `).run(statusValue, nowIso, req.user!.id, parsed.data.note || null, requestId);

      if (statusValue === 'approved') {
        // Single row upsert per (session_id, student_id) prevents double counting!
        ctx.db.prepare(`
          INSERT INTO attendance_records (
            session_id, student_id, subject_id, division_id, record_date, status,
            source, is_late_code, marked_at, marked_by, reason, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'present', 'request_approved', ?, ?, ?, ?, ?)
          ON CONFLICT(session_id, student_id)
          DO UPDATE SET status = 'present', source = 'request_approved',
                        is_late_code = excluded.is_late_code,
                        marked_by = excluded.marked_by, updated_at = excluded.updated_at
        `).run(
          sessionId,
          requestRow.student_id,
          session.subject_id,
          session.division_id,
          session.session_date,
          requestRow.is_late_code,
          nowIso,
          req.user!.id,
          parsed.data.note || null,
          nowIso
        );
      } else {
        // If rejecting a previously approved record in this live session, mark absent
        ctx.db.prepare(`
          DELETE FROM attendance_records WHERE session_id = ? AND student_id = ? AND source = 'request_approved'
        `).run(sessionId, requestRow.student_id);
      }

      logAudit(ctx.db, {
        actorId: req.user!.id,
        actorRole: 'teacher',
        actorName: req.user!.fullName,
        action: statusValue === 'approved' ? 'request_approved' : 'request_rejected',
        entityType: 'attendance_request',
        entityId: requestId,
        sessionId,
        studentId: requestRow.student_id,
        reason: parsed.data.note || null,
        metadata: { isLateCode: Boolean(requestRow.is_late_code), nfcMethod: requestRow.nfc_method },
        nowIso,
      });
    });

    tx();
    res.json({ ok: true, status: statusValue });
  });

  // Approve all waiting requests
  router.post('/sessions/:id/approve-all', (req, res) => {
    const sessionId = parsePositiveInt(req.params.id);
    if (!sessionId) {
      res.status(400).json({ error: 'Invalid session id.' });
      return;
    }

    const check = assertOwnsSession(sessionId, req.user!.id);
    if (!check.session) {
      res.status(check.status!).json({ error: check.error });
      return;
    }
    const session = check.session;
    if (session.status !== 'active') {
      res.status(400).json({ error: 'Cannot approve requests on a closed session.' });
      return;
    }

    const pending = ctx.db.prepare(
      "SELECT * FROM attendance_requests WHERE session_id = ? AND status = 'pending'"
    ).all(sessionId) as any[];

    const nowIso = new Date(ctx.now()).toISOString();
    const tx = ctx.db.transaction(() => {
      for (const r of pending) {
        ctx.db.prepare(`
          UPDATE attendance_requests SET status = 'approved', reviewed_at = ?, reviewed_by = ? WHERE id = ?
        `).run(nowIso, req.user!.id, r.id);

        ctx.db.prepare(`
          INSERT INTO attendance_records (
            session_id, student_id, subject_id, division_id, record_date, status,
            source, is_late_code, marked_at, marked_by, reason, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'present', 'request_approved', ?, ?, ?, NULL, ?)
          ON CONFLICT(session_id, student_id)
          DO UPDATE SET status = 'present', source = 'request_approved',
                        is_late_code = excluded.is_late_code,
                        marked_by = excluded.marked_by, updated_at = excluded.updated_at
        `).run(
          sessionId,
          r.student_id,
          session.subject_id,
          session.division_id,
          session.session_date,
          r.is_late_code,
          nowIso,
          req.user!.id,
          nowIso
        );
      }

      if (pending.length > 0) {
        logAudit(ctx.db, {
          actorId: req.user!.id,
          actorRole: 'teacher',
          actorName: req.user!.fullName,
          action: 'requests_approved_all',
          entityType: 'session',
          entityId: sessionId,
          sessionId,
          metadata: { approvedCount: pending.length },
          nowIso,
        });
      }
    });

    tx();
    res.json({ ok: true, approvedCount: pending.length });
  });

  // Manual mark (extra attendance or correction). Older days strictly require a mandatory reason!
  function handleManualOrCorrection(req: any, res: any, isCorrectionEndpoint: boolean) {
    const sessionId = parsePositiveInt(req.params.id);
    if (!sessionId) {
      res.status(400).json({ error: 'Invalid session id.' });
      return;
    }

    const parsed = manualMarkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid attendance mark.' });
      return;
    }

    const check = assertOwnsSession(sessionId, req.user!.id);
    if (!check.session) {
      res.status(check.status!).json({ error: check.error });
      return;
    }
    const session = check.session;

    const student = ctx.db.prepare(
      "SELECT id, full_name, division_id FROM users WHERE id = ? AND role = 'student'"
    ).get(parsed.data.studentId) as any;
    if (!student || student.division_id !== session.division_id) {
      res.status(400).json({ error: 'Student is not enrolled in this session’s division.' });
      return;
    }

    const nowMs = ctx.now();
    const todayStr = toLocalDateString(nowMs);
    const isOlderDay = session.session_date !== todayStr;
    const reason = (parsed.data.reason || '').trim();

    if ((isOlderDay || isCorrectionEndpoint) && reason.length < 3) {
      res.status(400).json({
        error: isOlderDay
          ? 'A mandatory reason (at least 3 characters) is required to correct attendance from an earlier day.'
          : 'Please provide a reason for this attendance correction.',
      });
      return;
    }

    const nowIso = new Date(nowMs).toISOString();
    const prevRec = ctx.db.prepare(
      'SELECT status FROM attendance_records WHERE session_id = ? AND student_id = ?'
    ).get(sessionId, student.id) as { status: string } | undefined;

    const source = isCorrectionEndpoint || session.status === 'closed' ? 'correction' : 'manual_extra';

    ctx.db.prepare(`
      INSERT INTO attendance_records (
        session_id, student_id, subject_id, division_id, record_date, status,
        source, is_late_code, marked_at, marked_by, reason, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
      ON CONFLICT(session_id, student_id)
      DO UPDATE SET status = excluded.status, source = excluded.source,
                    marked_by = excluded.marked_by, reason = excluded.reason,
                    updated_at = excluded.updated_at
    `).run(
      sessionId,
      student.id,
      session.subject_id,
      session.division_id,
      session.session_date,
      parsed.data.status,
      source,
      nowIso,
      req.user!.id,
      reason || null,
      nowIso
    );

    // If closed session was edited, keep approved_count in sync with present count
    if (session.status === 'closed') {
      const presentCount = (
        ctx.db.prepare("SELECT COUNT(*) AS cnt FROM attendance_records WHERE session_id = ? AND status = 'present'").get(sessionId) as { cnt: number }
      ).cnt;
      ctx.db.prepare('UPDATE attendance_sessions SET approved_count = ? WHERE id = ?').run(presentCount, sessionId);
    }

    logAudit(ctx.db, {
      actorId: req.user!.id,
      actorRole: 'teacher',
      actorName: req.user!.fullName,
      action: isCorrectionEndpoint ? 'attendance_corrected' : 'manual_mark',
      entityType: 'attendance_record',
      sessionId,
      studentId: student.id,
      reason: reason || (parsed.data.status === 'present' ? 'Manually marked present' : 'Manually marked absent'),
      metadata: {
        previousStatus: prevRec?.status ?? 'unmarked',
        newStatus: parsed.data.status,
        sessionDate: session.session_date,
        isOlderDay,
      },
      nowIso,
    });

    res.json({ ok: true, studentId: student.id, status: parsed.data.status, source });
  }

  router.post('/sessions/:id/manual-mark', (req, res) => handleManualOrCorrection(req, res, false));
  router.post('/sessions/:id/correct', (req, res) => handleManualOrCorrection(req, res, true));

  // Random spot-check: pick up to 5 approved/present students (previously flagged students FIRST!)
  router.post('/sessions/:id/spot-check', (req, res) => {
    const sessionId = parsePositiveInt(req.params.id);
    if (!sessionId) {
      res.status(400).json({ error: 'Invalid session id.' });
      return;
    }

    const check = assertOwnsSession(sessionId, req.user!.id);
    if (!check.session) {
      res.status(check.status!).json({ error: check.error });
      return;
    }

    const spotCount = getNumericSetting(ctx.db, 'spot_check_size', ctx.config.spotCheckCount);
    const presentStudents = ctx.db.prepare(`
      SELECT rec.student_id AS studentId, u.full_name AS studentName, u.roll_number AS rollNumber,
             (SELECT COUNT(*) FROM proxy_flags pf WHERE pf.student_id = rec.student_id) AS flagCount
      FROM attendance_records rec
      JOIN users u ON u.id = rec.student_id
      WHERE rec.session_id = ? AND rec.status = 'present'
    `).all(sessionId) as { studentId: number; studentName: string; rollNumber: string; flagCount: number }[];

    if (presentStudents.length === 0) {
      res.status(400).json({ error: 'No approved/present students yet to run a spot-check.' });
      return;
    }

    // Prioritize previously flagged students first, shuffle within each group.
    const flagged = presentStudents.filter((s) => s.flagCount > 0);
    const clean = presentStudents.filter((s) => s.flagCount === 0);
    const shuffle = <T,>(arr: T[]) => {
      const copy = [...arr];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = crypto.randomInt(0, i + 1);
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    };
    const picked = [...shuffle(flagged), ...shuffle(clean)].slice(0, spotCount);

    const nowIso = new Date(ctx.now()).toISOString();
    const tx = ctx.db.transaction(() => {
      const info = ctx.db.prepare(
        'INSERT INTO spot_checks (session_id, teacher_id, created_at) VALUES (?, ?, ?)'
      ).run(sessionId, req.user!.id, nowIso);
      const scId = Number(info.lastInsertRowid);

      const ins = ctx.db.prepare(`
        INSERT INTO spot_check_items (spot_check_id, session_id, student_id, was_previously_flagged, result)
        VALUES (?, ?, ?, ?, 'pending')
      `);
      for (const p of picked) {
        ins.run(scId, sessionId, p.studentId, p.flagCount > 0 ? 1 : 0);
      }

      logAudit(ctx.db, {
        actorId: req.user!.id,
        actorRole: 'teacher',
        actorName: req.user!.fullName,
        action: 'spot_check_created',
        entityType: 'spot_check',
        entityId: scId,
        sessionId,
        metadata: { selectedCount: picked.length, flaggedPrioritized: picked.filter((p) => p.flagCount > 0).length },
        nowIso,
      });

      return scId;
    });

    const spotCheckId = tx();
    const items = ctx.db.prepare(`
      SELECT sci.id, sci.student_id AS studentId, sci.was_previously_flagged AS wasPreviouslyFlagged,
             sci.result, u.full_name AS studentName, u.roll_number AS rollNumber
      FROM spot_check_items sci
      JOIN users u ON u.id = sci.student_id
      WHERE sci.spot_check_id = ?
      ORDER BY sci.was_previously_flagged DESC, u.roll_number ASC
    `).all(spotCheckId);

    res.status(201).json({ id: spotCheckId, createdAt: nowIso, items });
  });

  // Mark student Here / Not here during spot-check
  router.post('/sessions/:id/spot-check/:spotCheckId/mark', (req, res) => {
    const sessionId = parsePositiveInt(req.params.id);
    const spotCheckId = parsePositiveInt(req.params.spotCheckId);
    if (!sessionId || !spotCheckId) {
      res.status(400).json({ error: 'Invalid session or spot-check id.' });
      return;
    }

    const parsed = spotCheckMarkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid spot-check mark.' });
      return;
    }

    const check = assertOwnsSession(sessionId, req.user!.id);
    if (!check.session) {
      res.status(check.status!).json({ error: check.error });
      return;
    }
    const session = check.session;

    const item = ctx.db.prepare(
      'SELECT * FROM spot_check_items WHERE spot_check_id = ? AND session_id = ? AND student_id = ?'
    ).get(spotCheckId, sessionId, parsed.data.studentId) as any;
    if (!item) {
      res.status(404).json({ error: 'Student is not part of this spot-check.' });
      return;
    }

    const nowIso = new Date(ctx.now()).toISOString();
    const tx = ctx.db.transaction(() => {
      ctx.db.prepare(
        'UPDATE spot_check_items SET result = ?, checked_at = ? WHERE id = ?'
      ).run(parsed.data.result, nowIso, item.id);

      if (parsed.data.result === 'not_here') {
        // Remove attendance and add a proxy flag!
        ctx.db.prepare(`
          INSERT INTO attendance_records (
            session_id, student_id, subject_id, division_id, record_date, status,
            source, is_late_code, marked_at, marked_by, reason, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'absent', 'spot_check_removed', 0, ?, ?, 'Removed during spot-check (not physically present)', ?)
          ON CONFLICT(session_id, student_id)
          DO UPDATE SET status = 'absent', source = 'spot_check_removed',
                        marked_by = excluded.marked_by,
                        reason = 'Removed during spot-check (not physically present)',
                        updated_at = excluded.updated_at
        `).run(
          sessionId,
          parsed.data.studentId,
          session.subject_id,
          session.division_id,
          session.session_date,
          nowIso,
          req.user!.id,
          nowIso
        );

        // Avoid duplicating flag for same spot-check click if already flagged for this session & type
        const existingFlag = ctx.db.prepare(
          "SELECT id FROM proxy_flags WHERE student_id = ? AND session_id = ? AND flag_type = 'spot_check_absent'"
        ).get(parsed.data.studentId, sessionId);
        if (!existingFlag) {
          ctx.db.prepare(`
            INSERT INTO proxy_flags (student_id, session_id, raised_by, flag_type, reason, created_at)
            VALUES (?, ?, ?, 'spot_check_absent', ?, ?)
          `).run(
            parsed.data.studentId,
            sessionId,
            req.user!.id,
            `Not physically present during spot-check (${session.subject_code}, Room ${session.room_code})`,
            nowIso
          );
        }

        logAudit(ctx.db, {
          actorId: req.user!.id,
          actorRole: 'teacher',
          actorName: req.user!.fullName,
          action: 'spot_check_not_here',
          entityType: 'spot_check',
          entityId: spotCheckId,
          sessionId,
          studentId: parsed.data.studentId,
          reason: 'Student not present during spot-check; attendance removed and proxy flag added',
          nowIso,
        });
      } else {
        logAudit(ctx.db, {
          actorId: req.user!.id,
          actorRole: 'teacher',
          actorName: req.user!.fullName,
          action: 'spot_check_here',
          entityType: 'spot_check',
          entityId: spotCheckId,
          sessionId,
          studentId: parsed.data.studentId,
          reason: 'Confirmed physically present during spot-check',
          nowIso,
        });
      }
    });

    tx();
    res.json({ ok: true, result: parsed.data.result });
  });

  // Close session with physical head count check and finalize whole division (+1 lecture for all, +1 attended for confirmed present)
  router.post('/sessions/:id/close', (req, res) => {
    const sessionId = parsePositiveInt(req.params.id);
    if (!sessionId) {
      res.status(400).json({ error: 'Invalid session id.' });
      return;
    }

    const parsed = closeSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid physical head count.' });
      return;
    }

    const check = assertOwnsSession(sessionId, req.user!.id);
    if (!check.session) {
      res.status(check.status!).json({ error: check.error });
      return;
    }
    const session = check.session;
    if (session.status !== 'active') {
      res.status(400).json({ error: 'This session is already closed or cancelled.' });
      return;
    }

    const nowIso = new Date(ctx.now()).toISOString();
    const headCountEntered = parsed.data.headCount;

    const result = ctx.db.transaction(() => {
      const divStudents = ctx.db.prepare(
        "SELECT id FROM users WHERE role = 'student' AND active = 1 AND division_id = ?"
      ).all(session.division_id) as { id: number }[];

      // Any unmarked division student gets marked absent at session close (single row per session+student)
      const insertAbsent = ctx.db.prepare(`
        INSERT INTO attendance_records (
          session_id, student_id, subject_id, division_id, record_date, status,
          source, is_late_code, marked_at, marked_by, reason, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'absent', 'session_close_absent', 0, ?, ?, NULL, ?)
        ON CONFLICT(session_id, student_id) DO NOTHING
      `);
      for (const st of divStudents) {
        insertAbsent.run(
          sessionId,
          st.id,
          session.subject_id,
          session.division_id,
          session.session_date,
          nowIso,
          req.user!.id,
          nowIso
        );
      }

      // Reject any still-pending requests so they don't linger
      ctx.db.prepare(`
        UPDATE attendance_requests
        SET status = 'rejected', reviewed_at = ?, reviewed_by = ?, review_note = 'Session closed before approval'
        WHERE session_id = ? AND status = 'pending'
      `).run(nowIso, req.user!.id, sessionId);

      const approvedCount = (
        ctx.db.prepare(
          "SELECT COUNT(*) AS cnt FROM attendance_records WHERE session_id = ? AND status = 'present'"
        ).get(sessionId) as { cnt: number }
      ).cnt;

      const mismatchDelta = headCountEntered - approvedCount;
      const countMismatch = mismatchDelta !== 0 ? 1 : 0;

      ctx.db.prepare(`
        UPDATE attendance_sessions
        SET status = 'closed', ended_at = ?, head_count_entered = ?,
            approved_count = ?, count_mismatch = ?, mismatch_delta = ?
        WHERE id = ?
      `).run(nowIso, headCountEntered, approvedCount, countMismatch, mismatchDelta, sessionId);

      logAudit(ctx.db, {
        actorId: req.user!.id,
        actorRole: 'teacher',
        actorName: req.user!.fullName,
        action: countMismatch ? 'head_count_mismatch' : 'session_closed',
        entityType: 'session',
        entityId: sessionId,
        sessionId,
        reason: parsed.data.note || (countMismatch ? `Head count (${headCountEntered}) differed from approved (${approvedCount})` : 'Session closed and finalized'),
        metadata: {
          headCountEntered,
          approvedCount,
          delta: mismatchDelta,
          totalDivisionStudents: divStudents.length,
        },
        nowIso,
      });

      return { headCountEntered, approvedCount, countMismatch: Boolean(countMismatch), mismatchDelta, totalDivisionStudents: divStudents.length };
    })();

    res.json({ ok: true, ...result });
  });

  // Cancel active session (does NOT count toward lectures held)
  router.post('/sessions/:id/cancel', (req, res) => {
    const sessionId = parsePositiveInt(req.params.id);
    if (!sessionId) {
      res.status(400).json({ error: 'Invalid session id.' });
      return;
    }

    const check = assertOwnsSession(sessionId, req.user!.id);
    if (!check.session) {
      res.status(check.status!).json({ error: check.error });
      return;
    }
    if (check.session.status !== 'active') {
      res.status(400).json({ error: 'Only active sessions can be cancelled.' });
      return;
    }

    const nowIso = new Date(ctx.now()).toISOString();
    ctx.db.prepare("UPDATE attendance_sessions SET status = 'cancelled', ended_at = ? WHERE id = ?").run(nowIso, sessionId);

    logAudit(ctx.db, {
      actorId: req.user!.id,
      actorRole: 'teacher',
      actorName: req.user!.fullName,
      action: 'session_cancelled',
      entityType: 'session',
      entityId: sessionId,
      sessionId,
      nowIso,
    });

    res.json({ ok: true });
  });

  // History of teacher's sessions for corrections
  router.get('/history-sessions', (req, res) => {
    const sessions = ctx.db.prepare(`
      SELECT s.id, s.session_date AS sessionDate, s.room_code AS roomCode, s.status,
             s.head_count_entered AS headCountEntered, s.approved_count AS approvedCount,
             s.count_mismatch AS countMismatch, s.mismatch_delta AS mismatchDelta,
             sub.code AS subjectCode, sub.name AS subjectName,
             d.code AS divisionCode, d.name AS divisionName
      FROM attendance_sessions s
      JOIN subjects sub ON sub.id = s.subject_id
      JOIN divisions d ON d.id = s.division_id
      WHERE s.teacher_id = ?
      ORDER BY s.session_date DESC, s.started_at DESC
    `).all(req.user!.id);
    res.json({ sessions });
  });

  // Teacher reports (per division/subject/student, flagged students, count mismatches, self-entered entries)
  router.get('/reports', (req, res) => {
    const teacherId = req.user!.id;
    const filterDivisionId = req.query.divisionId ? parsePositiveInt(req.query.divisionId) : null;
    const threshold = getThreshold(ctx.db);

    const assignments = ctx.db.prepare(`
      SELECT DISTINCT ta.division_id AS divisionId, d.code AS divisionCode, d.name AS divisionName
      FROM teacher_assignments ta
      JOIN divisions d ON d.id = ta.division_id
      WHERE ta.teacher_id = ?
    `).all(teacherId) as { divisionId: number; divisionCode: string; divisionName: string }[];

    const allowedDivIds = assignments.map((a) => a.divisionId);
    const targetDivIds = filterDivisionId
      ? allowedDivIds.filter((id) => id === filterDivisionId)
      : allowedDivIds;

    const studentReports: any[] = [];
    const subjectReports: any[] = [];
    let flaggedStudents: any[] = [];
    let selfEnteredEntries: any[] = [];

    if (targetDivIds.length > 0) {
      const ph = targetDivIds.map(() => '?').join(',');
      const students = ctx.db.prepare(
        `SELECT id FROM users WHERE role = 'student' AND active = 1 AND division_id IN (${ph}) ORDER BY division_id ASC, roll_number ASC`
      ).all(...targetDivIds) as { id: number }[];

      for (const s of students) {
        const stats = getStudentStats(ctx.db, s.id);
        if (!stats) continue;
        studentReports.push({
          studentId: stats.studentId,
          fullName: stats.fullName,
          rollNumber: stats.rollNumber,
          divisionCode: stats.divisionCode,
          held: stats.overall.held,
          attended: stats.overall.attended,
          absent: stats.overall.absent,
          percentage: stats.overall.percentage,
          belowThreshold: stats.overall.belowThreshold,
          pastHeld: stats.pastHeld,
          pastAttended: stats.pastAttended,
          flagCount: stats.flagCount,
          guidanceMessage: stats.overall.guidanceMessage,
        });
      }

      const assignedSubjs = ctx.db.prepare(`
        SELECT DISTINCT sub.id, sub.code, sub.name, d.code AS divisionCode, d.id AS divisionId
        FROM teacher_assignments ta
        JOIN subjects sub ON sub.id = ta.subject_id
        JOIN divisions d ON d.id = ta.division_id
        WHERE ta.teacher_id = ? AND ta.division_id IN (${ph})
        ORDER BY d.code ASC, sub.code ASC
      `).all(teacherId, ...targetDivIds) as any[];

      for (const sub of assignedSubjs) {
        const heldCnt = (ctx.db.prepare(
          "SELECT COUNT(*) AS cnt FROM attendance_sessions WHERE subject_id = ? AND status = 'closed'"
        ).get(sub.id) as { cnt: number }).cnt;
        const recStats = ctx.db.prepare(`
          SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN ar.status = 'present' THEN 1 ELSE 0 END), 0) AS present
          FROM attendance_records ar
          JOIN attendance_sessions s ON s.id = ar.session_id
          WHERE ar.subject_id = ? AND s.status = 'closed'
        `).get(sub.id) as { total: number; present: number };
        subjectReports.push({
          subjectId: sub.id,
          subjectCode: sub.code,
          subjectName: sub.name,
          divisionCode: sub.divisionCode,
          sessionsHeld: heldCnt,
          avgPercentage: recStats.total > 0 ? Math.round((recStats.present / recStats.total) * 1000) / 10 : 0,
        });
      }

      flaggedStudents = ctx.db.prepare(`
        SELECT f.id, f.student_id AS studentId, u.full_name AS studentName, u.roll_number AS rollNumber,
               d.code AS divisionCode, f.flag_type AS flagType, f.reason, f.created_at AS createdAt,
               s.session_date AS sessionDate, sub.code AS subjectCode
        FROM proxy_flags f
        JOIN users u ON u.id = f.student_id
        JOIN divisions d ON d.id = u.division_id
        LEFT JOIN attendance_sessions s ON s.id = f.session_id
        LEFT JOIN subjects sub ON sub.id = s.subject_id
        WHERE u.division_id IN (${ph})
        ORDER BY f.created_at DESC
      `).all(...targetDivIds);

      selfEnteredEntries = ctx.db.prepare(`
        SELECT pl.id, pl.student_id AS studentId, u.full_name AS studentName, u.roll_number AS rollNumber,
               d.code AS divisionCode, sub.code AS subjectCode, sub.name AS subjectName,
               pl.held_count AS heldCount, pl.attended_count AS attendedCount,
               pl.entry_date AS entryDate, pl.note
        FROM past_lectures pl
        JOIN users u ON u.id = pl.student_id
        JOIN divisions d ON d.id = u.division_id
        JOIN subjects sub ON sub.id = pl.subject_id
        WHERE u.division_id IN (${ph}) AND pl.is_undone = 0
        ORDER BY pl.created_at DESC
      `).all(...targetDivIds);
    }

    const mismatches = ctx.db.prepare(`
      SELECT s.id AS sessionId, s.session_date AS sessionDate, s.room_code AS roomCode,
             s.head_count_entered AS headCountEntered, s.approved_count AS approvedCount,
             s.mismatch_delta AS mismatchDelta,
             sub.code AS subjectCode, d.code AS divisionCode
      FROM attendance_sessions s
      JOIN subjects sub ON sub.id = s.subject_id
      JOIN divisions d ON d.id = s.division_id
      WHERE s.teacher_id = ? AND s.count_mismatch = 1
      ORDER BY s.session_date DESC
    `).all(teacherId);

    res.json({
      threshold,
      divisions: assignments,
      studentReports,
      subjectReports,
      flaggedStudents,
      selfEnteredEntries,
      mismatches,
    });
  });

  router.get('/reports/csv', (req, res) => {
    const teacherId = req.user!.id;
    const divisionId = req.query.divisionId ? parsePositiveInt(req.query.divisionId) : null;
    const allowedDivIds = (ctx.db.prepare(
      'SELECT DISTINCT division_id FROM teacher_assignments WHERE teacher_id = ?'
    ).all(teacherId) as { division_id: number }[]).map((r) => r.division_id);

    const targetDivIds = divisionId ? allowedDivIds.filter((id) => id === divisionId) : allowedDivIds;
    const rows: unknown[][] = [];

    if (targetDivIds.length > 0) {
      const ph = targetDivIds.map(() => '?').join(',');
      const students = ctx.db.prepare(
        `SELECT id FROM users WHERE role = 'student' AND active = 1 AND division_id IN (${ph}) ORDER BY division_id ASC, roll_number ASC`
      ).all(...targetDivIds) as { id: number }[];
      for (const s of students) {
        const stats = getStudentStats(ctx.db, s.id);
        if (!stats) continue;
        rows.push([
          stats.rollNumber,
          stats.fullName,
          stats.divisionCode,
          stats.overall.held,
          stats.overall.attended,
          stats.overall.absent,
          `${stats.overall.percentage}%`,
          stats.pastHeld > 0 ? `Yes (${stats.pastAttended}/${stats.pastHeld})` : 'No',
          stats.flagCount,
          stats.overall.belowThreshold ? 'Below 75%' : 'On Track',
        ]);
      }
    }

    const csv = toCsv(
      ['Roll Number', 'Student Name', 'Division', 'Lectures Held', 'Attended', 'Absent', 'Percentage', 'Self-Entered Past', 'Proxy Flags', 'Status'],
      rows
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="teacher_attendance_report.csv"');
    res.send(csv);
  });

  return router;
}
