import { Router } from 'express';
import { z } from 'zod';
import {
  type AppContext,
  createAuthMiddleware,
  parsePositiveInt,
} from '../middleware/auth.ts';
import { logAudit } from '../services/audit.ts';

const createMeetingSchema = z.object({
  title: z.string().trim().min(2, 'Meeting title is required.').max(140),
  agenda: z.string().trim().max(1000).optional().default(''),
  meetingType: z.enum(['division', 'selected', 'one_on_one']).default('division'),
  mode: z.enum(['in_person', 'online']).default('in_person'),
  locationOrLink: z.string().trim().max(300).optional().default(''),
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid date (YYYY-MM-DD).'),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Choose a valid time (HH:MM).'),
  durationMinutes: z.coerce.number().int().min(10).max(240).default(30),
  divisionId: z.coerce.number().int().positive().optional().nullable(),
  subjectId: z.coerce.number().int().positive().optional().nullable(),
  teacherId: z.coerce.number().int().positive().optional().nullable(),
  studentIds: z.array(z.coerce.number().int().positive()).optional().default([]),
});

const respondSchema = z.object({
  action: z.enum(['accept', 'decline', 'start', 'complete', 'cancel', 'rsvp_going', 'rsvp_maybe', 'rsvp_declined']),
  note: z.string().trim().max(300).optional(),
  locationOrLink: z.string().trim().max(300).optional(),
});

export function createMeetingsRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(ctx);
  router.use(requireAuth);

  // Directory helpers for scheduling dropdowns
  router.get('/directory', (req, res) => {
    const teachers = ctx.db.prepare(`
      SELECT id, full_name AS fullName, employee_id AS employeeId, email
      FROM users WHERE role = 'teacher' AND active = 1 ORDER BY full_name ASC
    `).all();
    const divisions = ctx.db.prepare(`
      SELECT id, code, name, room_code AS roomCode FROM divisions ORDER BY code ASC
    `).all();
    const subjects = ctx.db.prepare(`
      SELECT s.id, s.code, s.name, s.division_id AS divisionId, d.code AS divisionCode
      FROM subjects s JOIN divisions d ON d.id = s.division_id
      ORDER BY d.code ASC, s.code ASC
    `).all();
    const students =
      req.user!.role === 'teacher' || req.user!.role === 'admin'
        ? ctx.db.prepare(`
            SELECT u.id, u.full_name AS fullName, u.roll_number AS rollNumber,
                   u.division_id AS divisionId, d.code AS divisionCode
            FROM users u JOIN divisions d ON d.id = u.division_id
            WHERE u.role = 'student' AND u.active = 1
            ORDER BY d.code ASC, u.roll_number ASC
          `).all()
        : [];
    res.json({ teachers, divisions, subjects, students });
  });

  // List meetings tailored to the signed-in role
  router.get('/', (req, res) => {
    const user = req.user!;
    let rows: any[] = [];

    if (user.role === 'teacher') {
      rows = ctx.db.prepare(`
        SELECT m.*, t.full_name AS teacher_name,
               d.code AS division_code, d.name AS division_name,
               s.code AS subject_code, s.name AS subject_name,
               req_u.full_name AS requested_by_name, req_u.roll_number AS requested_by_roll
        FROM meetings m
        JOIN users t ON t.id = m.teacher_id
        LEFT JOIN divisions d ON d.id = m.division_id
        LEFT JOIN subjects s ON s.id = m.subject_id
        LEFT JOIN users req_u ON req_u.id = m.requested_by_student_id
        WHERE m.teacher_id = ?
        ORDER BY m.scheduled_date DESC, m.start_time DESC
      `).all(user.id) as any[];
    } else if (user.role === 'student') {
      rows = ctx.db.prepare(`
        SELECT DISTINCT m.*, t.full_name AS teacher_name,
               d.code AS division_code, d.name AS division_name,
               s.code AS subject_code, s.name AS subject_name,
               req_u.full_name AS requested_by_name, req_u.roll_number AS requested_by_roll,
               mp.rsvp_status AS my_rsvp
        FROM meetings m
        JOIN users t ON t.id = m.teacher_id
        LEFT JOIN divisions d ON d.id = m.division_id
        LEFT JOIN subjects s ON s.id = m.subject_id
        LEFT JOIN users req_u ON req_u.id = m.requested_by_student_id
        LEFT JOIN meeting_participants mp ON mp.meeting_id = m.id AND mp.student_id = ?
        WHERE m.requested_by_student_id = ?
           OR mp.student_id IS NOT NULL
           OR (m.meeting_type = 'division' AND m.division_id = ?)
        ORDER BY m.scheduled_date DESC, m.start_time DESC
      `).all(user.id, user.id, user.divisionId) as any[];
    } else {
      rows = ctx.db.prepare(`
        SELECT m.*, t.full_name AS teacher_name,
               d.code AS division_code, d.name AS division_name,
               s.code AS subject_code, s.name AS subject_name,
               req_u.full_name AS requested_by_name, req_u.roll_number AS requested_by_roll
        FROM meetings m
        JOIN users t ON t.id = m.teacher_id
        LEFT JOIN divisions d ON d.id = m.division_id
        LEFT JOIN subjects s ON s.id = m.subject_id
        LEFT JOIN users req_u ON req_u.id = m.requested_by_student_id
        ORDER BY m.scheduled_date DESC, m.start_time DESC
      `).all() as any[];
    }

    const mapped = rows.map((m) => {
      const counts = ctx.db.prepare(`
        SELECT COUNT(*) AS total,
               COALESCE(SUM(CASE WHEN rsvp_status = 'going' THEN 1 ELSE 0 END), 0) AS goingCount,
               COALESCE(SUM(CASE WHEN rsvp_status = 'maybe' THEN 1 ELSE 0 END), 0) AS maybeCount
        FROM meeting_participants WHERE meeting_id = ?
      `).get(m.id) as { total: number; goingCount: number; maybeCount: number };

      return {
        id: m.id,
        title: m.title,
        agenda: m.agenda,
        meetingType: m.meeting_type,
        mode: m.mode,
        locationOrLink: m.location_or_link,
        scheduledDate: m.scheduled_date,
        startTime: m.start_time,
        durationMinutes: m.duration_minutes,
        status: m.status,
        teacherId: m.teacher_id,
        teacherName: m.teacher_name,
        divisionId: m.division_id,
        divisionCode: m.division_code,
        divisionName: m.division_name,
        subjectCode: m.subject_code,
        subjectName: m.subject_name,
        requestedByStudentId: m.requested_by_student_id,
        requestedByName: m.requested_by_name,
        requestedByRoll: m.requested_by_roll,
        teacherNote: m.teacher_note,
        myRsvp: m.my_rsvp || null,
        invitedCount: counts.total,
        goingCount: counts.goingCount,
        maybeCount: counts.maybeCount,
      };
    });

    res.json({ meetings: mapped });
  });

  // Teacher creates meeting OR Student requests a 1-on-1 meeting with a teacher
  router.post('/', (req, res) => {
    const parsed = createMeetingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid meeting details.' });
      return;
    }

    const user = req.user!;
    const d = parsed.data;
    const nowIso = new Date(ctx.now()).toISOString();

    if (d.mode === 'online' && d.locationOrLink && !/^https?:\/\//i.test(d.locationOrLink)) {
      res.status(400).json({ error: 'Online meeting link must start with https:// or http://.' });
      return;
    }

    if (user.role === 'student') {
      if (!d.teacherId) {
        res.status(400).json({ error: 'Please choose a teacher for your meeting request.' });
        return;
      }
      const teacher = ctx.db.prepare("SELECT id, full_name FROM users WHERE id = ? AND role = 'teacher'").get(d.teacherId) as any;
      if (!teacher) {
        res.status(404).json({ error: 'Teacher not found.' });
        return;
      }

      const info = ctx.db.prepare(`
        INSERT INTO meetings (
          teacher_id, division_id, subject_id, requested_by_student_id,
          title, agenda, meeting_type, mode, location_or_link,
          scheduled_date, start_time, duration_minutes, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'one_on_one', ?, ?, ?, ?, ?, 'requested', ?, ?)
      `).run(
        teacher.id,
        user.divisionId,
        d.subjectId || null,
        user.id,
        d.title,
        d.agenda,
        d.mode,
        d.locationOrLink,
        d.scheduledDate,
        d.startTime,
        d.durationMinutes,
        nowIso,
        nowIso
      );
      const id = Number(info.lastInsertRowid);
      ctx.db.prepare(
        "INSERT OR IGNORE INTO meeting_participants (meeting_id, student_id, rsvp_status, responded_at) VALUES (?, ?, 'going', ?)"
      ).run(id, user.id, nowIso);

      logAudit(ctx.db, {
        actorId: user.id,
        actorRole: user.role,
        actorName: user.fullName,
        action: 'meeting_requested',
        entityType: 'meeting',
        entityId: id,
        studentId: user.id,
        metadata: { teacherId: teacher.id, title: d.title },
        nowIso,
      });

      res.status(201).json({ id, status: 'requested' });
      return;
    }

    if (user.role !== 'teacher') {
      res.status(403).json({ error: 'Only teachers and students can schedule meetings.' });
      return;
    }

    let invitedIds: number[] = [];
    if (d.meetingType === 'division') {
      if (!d.divisionId) {
        res.status(400).json({ error: 'Please select a division for this meeting.' });
        return;
      }
      invitedIds = (
        ctx.db.prepare("SELECT id FROM users WHERE role = 'student' AND active = 1 AND division_id = ?").all(d.divisionId) as { id: number }[]
      ).map((r) => r.id);
    } else {
      invitedIds = Array.from(new Set(d.studentIds || []));
      if (invitedIds.length === 0) {
        res.status(400).json({ error: 'Select at least one student for this meeting.' });
        return;
      }
    }

    const tx = ctx.db.transaction(() => {
      const info = ctx.db.prepare(`
        INSERT INTO meetings (
          teacher_id, division_id, subject_id, requested_by_student_id,
          title, agenda, meeting_type, mode, location_or_link,
          scheduled_date, start_time, duration_minutes, status, created_at, updated_at
        ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?)
      `).run(
        user.id,
        d.divisionId || null,
        d.subjectId || null,
        d.title,
        d.agenda,
        d.meetingType,
        d.mode,
        d.locationOrLink,
        d.scheduledDate,
        d.startTime,
        d.durationMinutes,
        nowIso,
        nowIso
      );
      const id = Number(info.lastInsertRowid);
      const ins = ctx.db.prepare(
        "INSERT OR IGNORE INTO meeting_participants (meeting_id, student_id, rsvp_status) VALUES (?, ?, 'pending')"
      );
      for (const sid of invitedIds) {
        ins.run(id, sid);
      }
      return id;
    });

    const id = tx();
    logAudit(ctx.db, {
      actorId: user.id,
      actorRole: user.role,
      actorName: user.fullName,
      action: 'meeting_created',
      entityType: 'meeting',
      entityId: id,
      metadata: { meetingType: d.meetingType, invitedCount: invitedIds.length },
      nowIso,
    });

    res.status(201).json({ id, status: 'scheduled', invitedCount: invitedIds.length });
  });

  // Teacher accept/decline/start/complete/cancel OR Student RSVP
  router.post('/:id/respond', (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid meeting id.' });
      return;
    }

    const parsed = respondSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid action.' });
      return;
    }

    const meeting = ctx.db.prepare('SELECT * FROM meetings WHERE id = ?').get(id) as any;
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }

    const { action, note, locationOrLink } = parsed.data;
    const nowIso = new Date(ctx.now()).toISOString();
    const user = req.user!;

    if (action.startsWith('rsvp_')) {
      if (user.role !== 'student') {
        res.status(403).json({ error: 'Only students submit RSVPs.' });
        return;
      }
      const allowedByDiv = meeting.meeting_type === 'division' && meeting.division_id === user.divisionId;
      const invited = ctx.db.prepare('SELECT 1 FROM meeting_participants WHERE meeting_id = ? AND student_id = ?').get(id, user.id);
      if (!allowedByDiv && !invited) {
        res.status(403).json({ error: 'You are not invited to this meeting.' });
        return;
      }
      const rsvpStatus = action === 'rsvp_going' ? 'going' : action === 'rsvp_maybe' ? 'maybe' : 'declined';
      ctx.db.prepare(`
        INSERT INTO meeting_participants (meeting_id, student_id, rsvp_status, responded_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(meeting_id, student_id)
        DO UPDATE SET rsvp_status = excluded.rsvp_status, responded_at = excluded.responded_at
      `).run(id, user.id, rsvpStatus, nowIso);

      res.json({ ok: true, rsvpStatus });
      return;
    }

    // Teacher management actions
    if (user.role !== 'teacher' || meeting.teacher_id !== user.id) {
      res.status(403).json({ error: 'Only the assigned teacher can update this meeting.' });
      return;
    }

    const statusMap: Record<string, string> = {
      accept: 'scheduled',
      decline: 'declined',
      start: 'live',
      complete: 'completed',
      cancel: 'cancelled',
    };
    const nextStatus = statusMap[action];
    const nextLocation = locationOrLink !== undefined && locationOrLink.trim() ? locationOrLink.trim() : meeting.location_or_link;

    ctx.db.prepare(`
      UPDATE meetings
      SET status = ?, teacher_note = ?, location_or_link = ?, updated_at = ?
      WHERE id = ?
    `).run(nextStatus, note ?? meeting.teacher_note, nextLocation, nowIso, id);

    logAudit(ctx.db, {
      actorId: user.id,
      actorRole: user.role,
      actorName: user.fullName,
      action: `meeting_${action}`,
      entityType: 'meeting',
      entityId: id,
      reason: note || null,
      nowIso,
    });

    res.json({ ok: true, status: nextStatus });
  });

  // Delete meeting (teacher owner or student cancelling own pending request)
  router.delete('/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid meeting id.' });
      return;
    }
    const meeting = ctx.db.prepare('SELECT * FROM meetings WHERE id = ?').get(id) as any;
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    const user = req.user!;
    const isTeacherOwner = user.role === 'teacher' && meeting.teacher_id === user.id;
    const isStudentOwnerPending =
      user.role === 'student' && meeting.requested_by_student_id === user.id && meeting.status === 'requested';

    if (!isTeacherOwner && !isStudentOwnerPending) {
      res.status(403).json({ error: 'You do not have permission to delete this meeting.' });
      return;
    }

    ctx.db.prepare('DELETE FROM meetings WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  return router;
}
