import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import {
  type AppContext,
  createAuthMiddleware,
  parsePositiveInt,
  requireRole,
} from '../middleware/auth.ts';
import { getSetting, setSetting } from '../../database/db.ts';
import { toLocalDateString } from '../services/attendanceMath.ts';
import { getDivisionLeaderboard, getStudentStats, getThreshold } from '../services/stats.ts';
import { logAudit } from '../services/audit.ts';
import { toCsv } from '../services/csv.ts';

const createUserSchema = z.object({
  role: z.enum(['student', 'teacher']),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160),
  password: z.string().min(6).max(120),
  rollNumber: z.string().trim().max(30).optional().nullable(),
  employeeId: z.string().trim().max(30).optional().nullable(),
  courseId: z.coerce.number().int().positive().optional().nullable(),
  classId: z.coerce.number().int().positive().optional().nullable(),
  divisionId: z.coerce.number().int().positive().optional().nullable(),
  phone: z.string().trim().max(25).optional().nullable(),
  nfcTagId: z.string().trim().max(80).optional().nullable(),
});

const updateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().email().max(160).optional(),
  password: z.string().min(6).max(120).optional(),
  rollNumber: z.string().trim().max(30).optional().nullable(),
  employeeId: z.string().trim().max(30).optional().nullable(),
  courseId: z.coerce.number().int().positive().optional().nullable(),
  classId: z.coerce.number().int().positive().optional().nullable(),
  divisionId: z.coerce.number().int().positive().optional().nullable(),
  phone: z.string().trim().max(25).optional().nullable(),
  nfcTagId: z.string().trim().max(80).optional().nullable(),
  active: z.boolean().optional(),
});

const adminCorrectionSchema = z.object({
  studentId: z.coerce.number().int().positive(),
  status: z.enum(['present', 'absent']),
  reason: z.string().trim().min(3, 'A mandatory reason is required for admin attendance corrections.').max(300),
});

export function createAdminRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(ctx);
  router.use(requireAuth, requireRole('admin'));

  router.get('/dashboard', (_req, res) => {
    const nowMs = ctx.now();
    const todayStr = toLocalDateString(nowMs);
    const threshold = getThreshold(ctx.db);

    const divisions = ctx.db.prepare(`
      SELECT id, code, name, room_code AS roomCode
      FROM divisions ORDER BY code ASC
    `).all() as { id: number; code: string; name: string; roomCode: string }[];

    const divisionBreakdown = divisions.map((d) => {
      const students = ctx.db.prepare(
        "SELECT id FROM users WHERE role = 'student' AND active = 1 AND division_id = ?"
      ).all(d.id) as { id: number }[];
      let sumPct = 0;
      let belowCount = 0;
      for (const st of students) {
        const stats = getStudentStats(ctx.db, st.id);
        if (stats) {
          sumPct += stats.overall.percentage;
          if (stats.overall.belowThreshold) belowCount++;
        }
      }
      const avgPct = students.length > 0 ? Math.round((sumPct / students.length) * 10) / 10 : 0;
      return {
        ...d,
        studentCount: students.length,
        avgPercentage: avgPct,
        belowThresholdCount: belowCount,
      };
    });

    const leaderboard = getDivisionLeaderboard(ctx.db, null);
    const totalStudents = leaderboard.length;
    const avgPercentage = totalStudents > 0
      ? Math.round((leaderboard.reduce((acc, r) => acc + r.percentage, 0) / totalStudents) * 10) / 10
      : 0;
    const below75 = leaderboard.filter((r) => r.belowThreshold).length;
    const topper = leaderboard[0] || null;
    const top5 = leaderboard.slice(0, 5);

    const lecturesToday = (ctx.db.prepare(
      "SELECT COUNT(*) AS cnt FROM attendance_sessions WHERE session_date = ? AND status IN ('active', 'closed')"
    ).get(todayStr) as { cnt: number }).cnt;
    const totalFlags = (ctx.db.prepare('SELECT COUNT(*) AS cnt FROM proxy_flags').get() as { cnt: number }).cnt;
    const countMismatches = (ctx.db.prepare(
      'SELECT COUNT(*) AS cnt FROM attendance_sessions WHERE count_mismatch = 1'
    ).get() as { cnt: number }).cnt;
    const totalTeachers = (ctx.db.prepare(
      "SELECT COUNT(*) AS cnt FROM users WHERE role = 'teacher' AND active = 1"
    ).get() as { cnt: number }).cnt;

    // Aggregate notes counts ONLY — admin NEVER sees private note contents or titles.
    const notesCounts = ctx.db.prepare(`
      SELECT COUNT(*) AS total,
             COALESCE(SUM(CASE WHEN visibility = 'public' THEN 1 ELSE 0 END), 0) AS publicCount,
             COALESCE(SUM(CASE WHEN visibility = 'private' THEN 1 ELSE 0 END), 0) AS privateCount
      FROM notes
    `).get() as { total: number; publicCount: number; privateCount: number };

    const recentFlags = ctx.db.prepare(`
      SELECT f.id, f.student_id AS studentId, u.full_name AS studentName, u.roll_number AS rollNumber,
             d.code AS divisionCode, f.flag_type AS flagType, f.reason, f.created_at AS createdAt
      FROM proxy_flags f
      JOIN users u ON u.id = f.student_id
      LEFT JOIN divisions d ON d.id = u.division_id
      ORDER BY f.created_at DESC
      LIMIT 10
    `).all();

    const recentMismatches = ctx.db.prepare(`
      SELECT s.id AS sessionId, s.session_date AS sessionDate, s.room_code AS roomCode,
             s.head_count_entered AS headCountEntered, s.approved_count AS approvedCount,
             s.mismatch_delta AS mismatchDelta, sub.code AS subjectCode,
             d.code AS divisionCode, u.full_name AS teacherName
      FROM attendance_sessions s
      JOIN subjects sub ON sub.id = s.subject_id
      JOIN divisions d ON d.id = s.division_id
      JOIN users u ON u.id = s.teacher_id
      WHERE s.count_mismatch = 1
      ORDER BY s.session_date DESC
      LIMIT 10
    `).all();

    res.json({
      threshold,
      today: todayStr,
      summary: {
        totalStudents,
        totalTeachers,
        avgPercentage,
        below75,
        lecturesToday,
        totalFlags,
        countMismatches,
        notesCounts,
      },
      topper,
      top5,
      divisionBreakdown,
      recentFlags,
      recentMismatches,
    });
  });

  // Users CRUD (students & teachers)
  router.get('/users', (req, res) => {
    const roleFilter = String(req.query.role || 'all');
    const q = String(req.query.q || '').trim().toLowerCase();
    const divId = req.query.divisionId ? parsePositiveInt(req.query.divisionId) : null;

    const rows = ctx.db.prepare(`
      SELECT u.id, u.role, u.full_name AS fullName, u.email, u.roll_number AS rollNumber,
             u.employee_id AS employeeId, u.course_id AS courseId, u.class_id AS classId,
             u.division_id AS divisionId, u.phone, u.nfc_tag_id AS nfcTagId,
             u.active, u.created_at AS createdAt,
             d.code AS divisionCode, d.name AS divisionName,
             c.name AS className, cr.name AS courseName,
             (SELECT COUNT(*) FROM proxy_flags pf WHERE pf.student_id = u.id) AS flagCount
      FROM users u
      LEFT JOIN divisions d ON d.id = u.division_id
      LEFT JOIN academic_classes c ON c.id = u.class_id
      LEFT JOIN courses cr ON cr.id = u.course_id
      WHERE u.role IN ('student', 'teacher')
      ORDER BY u.role ASC, d.code ASC, u.roll_number ASC, u.full_name ASC
    `).all() as any[];

    const filtered = rows.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (divId && u.divisionId !== divId) return false;
      if (q) {
        return (
          u.fullName.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          (u.rollNumber || '').toLowerCase().includes(q) ||
          (u.employeeId || '').toLowerCase().includes(q)
        );
      }
      return true;
    });

    res.json({ users: filtered });
  });

  router.post('/users', (req, res) => {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user details.' });
      return;
    }

    const d = parsed.data;
    const email = d.email.toLowerCase();
    if (ctx.db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    if (d.role === 'student') {
      if (!d.divisionId || !d.rollNumber) {
        res.status(400).json({ error: 'Students require a division and roll number.' });
        return;
      }
      const normRoll = d.rollNumber.toUpperCase();
      if (ctx.db.prepare("SELECT id FROM users WHERE role='student' AND division_id = ? AND UPPER(roll_number) = ?").get(d.divisionId, normRoll)) {
        res.status(409).json({ error: `Roll number ${normRoll} already exists in this division.` });
        return;
      }
    }

    const nfcTag = d.nfcTagId?.trim() || null;
    if (nfcTag && ctx.db.prepare('SELECT id FROM users WHERE nfc_tag_id = ?').get(nfcTag)) {
      res.status(409).json({ error: 'This NFC tag id is already assigned to another user.' });
      return;
    }

    const nowIso = new Date(ctx.now()).toISOString();
    const hash = bcrypt.hashSync(d.password, ctx.config.bcryptRounds);
    const info = ctx.db.prepare(`
      INSERT INTO users (
        role, full_name, email, password_hash, roll_number, employee_id,
        course_id, class_id, division_id, phone, nfc_tag_id, active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
      d.role,
      d.fullName,
      email,
      hash,
      d.role === 'student' ? d.rollNumber!.toUpperCase() : null,
      d.role === 'teacher' ? (d.employeeId || null) : null,
      d.courseId || null,
      d.classId || null,
      d.divisionId || null,
      d.phone || null,
      nfcTag,
      nowIso
    );
    const newId = Number(info.lastInsertRowid);

    logAudit(ctx.db, {
      actorId: req.user!.id,
      actorRole: 'admin',
      actorName: req.user!.fullName,
      action: 'user_created',
      entityType: 'user',
      entityId: newId,
      studentId: d.role === 'student' ? newId : null,
      metadata: { role: d.role, email },
      nowIso,
    });

    res.status(201).json({ id: newId });
  });

  router.put('/users/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid user id.' });
      return;
    }
    const existing = ctx.db.prepare("SELECT * FROM users WHERE id = ? AND role IN ('student','teacher')").get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const parsed = updateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user update.' });
      return;
    }

    const d = parsed.data;
    const nextEmail = d.email ? d.email.toLowerCase() : existing.email;
    const nextName = d.fullName ?? existing.full_name;
    const nextRoll = d.rollNumber !== undefined ? (d.rollNumber ? d.rollNumber.toUpperCase() : null) : existing.roll_number;
    const nextEmp = d.employeeId !== undefined ? (d.employeeId || null) : existing.employee_id;
    const nextDiv = d.divisionId !== undefined ? d.divisionId : existing.division_id;
    const nextClass = d.classId !== undefined ? d.classId : existing.class_id;
    const nextCourse = d.courseId !== undefined ? d.courseId : existing.course_id;
    const nextPhone = d.phone !== undefined ? (d.phone || null) : existing.phone;
    const nextTag = d.nfcTagId !== undefined ? (d.nfcTagId?.trim() || null) : existing.nfc_tag_id;
    const nextActive = d.active !== undefined ? (d.active ? 1 : 0) : existing.active;
    const nextHash = d.password ? bcrypt.hashSync(d.password, ctx.config.bcryptRounds) : existing.password_hash;

    try {
      ctx.db.prepare(`
        UPDATE users
        SET full_name = ?, email = ?, password_hash = ?, roll_number = ?, employee_id = ?,
            course_id = ?, class_id = ?, division_id = ?, phone = ?, nfc_tag_id = ?, active = ?
        WHERE id = ?
      `).run(nextName, nextEmail, nextHash, nextRoll, nextEmp, nextCourse, nextClass, nextDiv, nextPhone, nextTag, nextActive, id);
    } catch (err: any) {
      res.status(409).json({ error: 'Update conflicts with an existing email, roll number, or NFC tag.' });
      return;
    }

    logAudit(ctx.db, {
      actorId: req.user!.id,
      actorRole: 'admin',
      actorName: req.user!.fullName,
      action: 'user_updated',
      entityType: 'user',
      entityId: id,
      studentId: existing.role === 'student' ? id : null,
      nowIso: new Date(ctx.now()).toISOString(),
    });

    res.json({ ok: true });
  });

  router.delete('/users/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid user id.' });
      return;
    }
    const existing = ctx.db.prepare("SELECT id, full_name, role FROM users WHERE id = ? AND role IN ('student','teacher')").get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    ctx.db.prepare('DELETE FROM users WHERE id = ?').run(id);
    logAudit(ctx.db, {
      actorId: req.user!.id,
      actorRole: 'admin',
      actorName: req.user!.fullName,
      action: 'user_deleted',
      entityType: 'user',
      entityId: id,
      metadata: { role: existing.role, fullName: existing.full_name },
      nowIso: new Date(ctx.now()).toISOString(),
    });

    res.json({ ok: true });
  });

  // Academics overview (courses, classes, divisions, subjects, assignments, nfcTags)
  router.get('/academics', (_req, res) => {
    const courses = ctx.db.prepare('SELECT id, code, name FROM courses ORDER BY name ASC').all();
    const classes = ctx.db.prepare('SELECT id, code, name, course_id AS courseId FROM academic_classes ORDER BY name ASC').all();
    const divisions = ctx.db.prepare(`
      SELECT d.id, d.code, d.name, d.class_id AS classId, d.course_id AS courseId, d.room_code AS roomCode,
             c.name AS className, cr.name AS courseName,
             (SELECT COUNT(*) FROM users u WHERE u.role='student' AND u.division_id = d.id AND u.active = 1) AS studentCount
      FROM divisions d
      JOIN academic_classes c ON c.id = d.class_id
      JOIN courses cr ON cr.id = d.course_id
      ORDER BY d.code ASC
    `).all();
    const subjects = ctx.db.prepare(`
      SELECT s.id, s.code, s.name, s.division_id AS divisionId, s.class_id AS classId, s.course_id AS courseId,
             d.code AS divisionCode, c.name AS className
      FROM subjects s
      JOIN divisions d ON d.id = s.division_id
      JOIN academic_classes c ON c.id = s.class_id
      ORDER BY d.code ASC, s.code ASC
    `).all();
    const assignments = ctx.db.prepare(`
      SELECT ta.id, ta.teacher_id AS teacherId, ta.subject_id AS subjectId, ta.division_id AS divisionId,
             ta.class_id AS classId, ta.room_code AS roomCode,
             u.full_name AS teacherName, sub.code AS subjectCode, sub.name AS subjectName,
             d.code AS divisionCode
      FROM teacher_assignments ta
      JOIN users u ON u.id = ta.teacher_id
      JOIN subjects sub ON sub.id = ta.subject_id
      JOIN divisions d ON d.id = ta.division_id
      ORDER BY u.full_name ASC, d.code ASC
    `).all();
    const nfcTags = ctx.db.prepare(`
      SELECT t.id, t.tag_uid AS tagUid, t.tag_type AS tagType, t.label, t.room_code AS roomCode,
             t.division_id AS divisionId, t.teacher_id AS teacherId, t.active,
             d.code AS divisionCode, u.full_name AS teacherName
      FROM nfc_tags t
      LEFT JOIN divisions d ON d.id = t.division_id
      LEFT JOIN users u ON u.id = t.teacher_id
      ORDER BY t.tag_type ASC, t.tag_uid ASC
    `).all();

    res.json({ courses, classes, divisions, subjects, assignments, nfcTags });
  });

  router.post('/courses', (req, res) => {
    const schema = z.object({ code: z.string().trim().min(2).max(20), name: z.string().trim().min(2).max(120) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid course.' });
      return;
    }
    try {
      const info = ctx.db.prepare('INSERT INTO courses (code, name, created_at) VALUES (?, ?, ?)').run(
        parsed.data.code.toUpperCase(),
        parsed.data.name,
        new Date(ctx.now()).toISOString()
      );
      res.status(201).json({ id: Number(info.lastInsertRowid) });
    } catch {
      res.status(409).json({ error: 'Course code already exists.' });
    }
  });

  router.post('/classes', (req, res) => {
    const schema = z.object({
      code: z.string().trim().min(2).max(20),
      name: z.string().trim().min(2).max(120),
      courseId: z.coerce.number().int().positive(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid class.' });
      return;
    }
    try {
      const info = ctx.db.prepare('INSERT INTO academic_classes (code, name, course_id, created_at) VALUES (?, ?, ?, ?)').run(
        parsed.data.code.toUpperCase(),
        parsed.data.name,
        parsed.data.courseId,
        new Date(ctx.now()).toISOString()
      );
      res.status(201).json({ id: Number(info.lastInsertRowid) });
    } catch {
      res.status(409).json({ error: 'Class code already exists.' });
    }
  });

  router.post('/divisions', (req, res) => {
    const schema = z.object({
      code: z.string().trim().min(1).max(20),
      name: z.string().trim().min(2).max(120),
      classId: z.coerce.number().int().positive(),
      courseId: z.coerce.number().int().positive(),
      roomCode: z.string().trim().min(1).max(40),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid division.' });
      return;
    }
    try {
      const info = ctx.db.prepare(
        'INSERT INTO divisions (code, name, class_id, course_id, room_code, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(
        parsed.data.code.toUpperCase(),
        parsed.data.name,
        parsed.data.classId,
        parsed.data.courseId,
        parsed.data.roomCode,
        new Date(ctx.now()).toISOString()
      );
      res.status(201).json({ id: Number(info.lastInsertRowid) });
    } catch {
      res.status(409).json({ error: 'Division code already exists.' });
    }
  });

  router.post('/subjects', (req, res) => {
    const schema = z.object({
      code: z.string().trim().min(2).max(20),
      name: z.string().trim().min(2).max(120),
      divisionId: z.coerce.number().int().positive(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid subject.' });
      return;
    }
    const div = ctx.db.prepare('SELECT id, class_id, course_id FROM divisions WHERE id = ?').get(parsed.data.divisionId) as any;
    if (!div) {
      res.status(400).json({ error: 'Division not found.' });
      return;
    }
    try {
      const info = ctx.db.prepare(
        'INSERT INTO subjects (code, name, division_id, class_id, course_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(parsed.data.code.toUpperCase(), parsed.data.name, div.id, div.class_id, div.course_id, new Date(ctx.now()).toISOString());
      res.status(201).json({ id: Number(info.lastInsertRowid) });
    } catch {
      res.status(409).json({ error: 'Subject code already exists in this division.' });
    }
  });

  router.post('/assignments', (req, res) => {
    const schema = z.object({
      teacherId: z.coerce.number().int().positive(),
      subjectId: z.coerce.number().int().positive(),
      roomCode: z.string().trim().max(40).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid assignment.' });
      return;
    }
    const teacher = ctx.db.prepare("SELECT id FROM users WHERE id = ? AND role = 'teacher'").get(parsed.data.teacherId);
    const subject = ctx.db.prepare('SELECT id, division_id, class_id FROM subjects WHERE id = ?').get(parsed.data.subjectId) as any;
    if (!teacher || !subject) {
      res.status(400).json({ error: 'Teacher or subject not found.' });
      return;
    }
    try {
      const info = ctx.db.prepare(
        'INSERT INTO teacher_assignments (teacher_id, subject_id, class_id, division_id, room_code, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(parsed.data.teacherId, subject.id, subject.class_id, subject.division_id, parsed.data.roomCode || null, new Date(ctx.now()).toISOString());
      res.status(201).json({ id: Number(info.lastInsertRowid) });
    } catch {
      res.status(409).json({ error: 'This teacher is already assigned to this subject.' });
    }
  });

  router.delete('/assignments/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid assignment id.' });
      return;
    }
    ctx.db.prepare('DELETE FROM teacher_assignments WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // NFC Tag Management
  router.post('/nfc-tags', (req, res) => {
    const schema = z.object({
      tagUid: z.string().trim().min(2).max(80),
      tagType: z.enum(['classroom', 'teacher']),
      label: z.string().trim().min(2).max(120),
      roomCode: z.string().trim().max(40).optional().nullable(),
      divisionId: z.coerce.number().int().positive().optional().nullable(),
      teacherId: z.coerce.number().int().positive().optional().nullable(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid NFC tag.' });
      return;
    }
    try {
      const info = ctx.db.prepare(
        'INSERT INTO nfc_tags (tag_uid, tag_type, label, room_code, division_id, teacher_id, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)'
      ).run(
        parsed.data.tagUid.trim(),
        parsed.data.tagType,
        parsed.data.label,
        parsed.data.roomCode || null,
        parsed.data.divisionId || null,
        parsed.data.teacherId || null,
        new Date(ctx.now()).toISOString()
      );
      res.status(201).json({ id: Number(info.lastInsertRowid) });
    } catch {
      res.status(409).json({ error: 'An NFC tag with this UID already exists.' });
    }
  });

  router.put('/nfc-tags/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid tag id.' });
      return;
    }
    const existing = ctx.db.prepare('SELECT * FROM nfc_tags WHERE id = ?').get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'NFC tag not found.' });
      return;
    }
    const active = req.body.active !== undefined ? (req.body.active ? 1 : 0) : existing.active;
    const label = req.body.label ? String(req.body.label).trim() : existing.label;
    ctx.db.prepare('UPDATE nfc_tags SET label = ?, active = ? WHERE id = ?').run(label, active, id);
    res.json({ ok: true });
  });

  router.delete('/nfc-tags/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid tag id.' });
      return;
    }
    ctx.db.prepare('DELETE FROM nfc_tags WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // System settings
  router.get('/settings', (_req, res) => {
    res.json({
      collegeName: getSetting(ctx.db, 'college_name', 'Vidya Institute of Engineering'),
      attendanceThreshold: Number(getSetting(ctx.db, 'attendance_threshold', '75')),
      codeRotationSeconds: Number(getSetting(ctx.db, 'code_rotation_seconds', '30')),
      defaultSessionMinutes: Number(getSetting(ctx.db, 'default_session_minutes', '15')),
      maxCodeAttempts: Number(getSetting(ctx.db, 'max_code_attempts', '3')),
      spotCheckSize: Number(getSetting(ctx.db, 'spot_check_size', '5')),
    });
  });

  router.put('/settings', (req, res) => {
    const schema = z.object({
      collegeName: z.string().trim().min(2).max(120).optional(),
      attendanceThreshold: z.coerce.number().int().min(50).max(95).optional(),
      codeRotationSeconds: z.coerce.number().int().min(10).max(120).optional(),
      defaultSessionMinutes: z.coerce.number().int().min(2).max(60).optional(),
      maxCodeAttempts: z.coerce.number().int().min(1).max(10).optional(),
      spotCheckSize: z.coerce.number().int().min(1).max(20).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings.' });
      return;
    }
    const nowIso = new Date(ctx.now()).toISOString();
    const d = parsed.data;
    if (d.collegeName !== undefined) setSetting(ctx.db, 'college_name', d.collegeName, nowIso);
    if (d.attendanceThreshold !== undefined) setSetting(ctx.db, 'attendance_threshold', String(d.attendanceThreshold), nowIso);
    if (d.codeRotationSeconds !== undefined) setSetting(ctx.db, 'code_rotation_seconds', String(d.codeRotationSeconds), nowIso);
    if (d.defaultSessionMinutes !== undefined) setSetting(ctx.db, 'default_session_minutes', String(d.defaultSessionMinutes), nowIso);
    if (d.maxCodeAttempts !== undefined) setSetting(ctx.db, 'max_code_attempts', String(d.maxCodeAttempts), nowIso);
    if (d.spotCheckSize !== undefined) setSetting(ctx.db, 'spot_check_size', String(d.spotCheckSize), nowIso);

    logAudit(ctx.db, {
      actorId: req.user!.id,
      actorRole: 'admin',
      actorName: req.user!.fullName,
      action: 'settings_updated',
      entityType: 'settings',
      metadata: d,
      nowIso,
    });
    res.json({ ok: true });
  });

  // Read-only attendance sessions + detailed view
  router.get('/attendance/sessions', (_req, res) => {
    const sessions = ctx.db.prepare(`
      SELECT s.id, s.session_date AS sessionDate, s.room_code AS roomCode, s.status,
             s.head_count_entered AS headCountEntered, s.approved_count AS approvedCount,
             s.count_mismatch AS countMismatch, s.mismatch_delta AS mismatchDelta,
             sub.code AS subjectCode, sub.name AS subjectName,
             d.code AS divisionCode, d.name AS divisionName,
             u.full_name AS teacherName
      FROM attendance_sessions s
      JOIN subjects sub ON sub.id = s.subject_id
      JOIN divisions d ON d.id = s.division_id
      JOIN users u ON u.id = s.teacher_id
      ORDER BY s.session_date DESC, s.started_at DESC
    `).all();
    res.json({ sessions });
  });

  router.get('/attendance/sessions/:id', (req, res) => {
    const sessionId = parsePositiveInt(req.params.id);
    if (!sessionId) {
      res.status(400).json({ error: 'Invalid session id.' });
      return;
    }
    const session = ctx.db.prepare(`
      SELECT s.id, s.session_date AS sessionDate, s.room_code AS roomCode, s.status,
             s.head_count_entered AS headCountEntered, s.approved_count AS approvedCount,
             s.count_mismatch AS countMismatch, s.mismatch_delta AS mismatchDelta,
             sub.code AS subjectCode, sub.name AS subjectName,
             d.code AS divisionCode, d.name AS divisionName,
             u.full_name AS teacherName
      FROM attendance_sessions s
      JOIN subjects sub ON sub.id = s.subject_id
      JOIN divisions d ON d.id = s.division_id
      JOIN users u ON u.id = s.teacher_id
      WHERE s.id = ?
    `).get(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    const records = ctx.db.prepare(`
      SELECT rec.id, rec.student_id AS studentId, u.full_name AS studentName, u.roll_number AS rollNumber,
             rec.status, rec.source, rec.is_late_code AS isLateCode, rec.reason, rec.updated_at AS updatedAt,
             (SELECT COUNT(*) FROM proxy_flags pf WHERE pf.student_id = u.id) AS flagCount
      FROM attendance_records rec
      JOIN users u ON u.id = rec.student_id
      WHERE rec.session_id = ?
      ORDER BY u.roll_number ASC
    `).all(sessionId);

    res.json({ session, records });
  });

  // Admin correction ALWAYS requires a mandatory reason and writes an audit log entry
  router.post('/attendance/sessions/:id/correct', (req, res) => {
    const sessionId = parsePositiveInt(req.params.id);
    if (!sessionId) {
      res.status(400).json({ error: 'Invalid session id.' });
      return;
    }
    const parsed = adminCorrectionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Reason is required for admin corrections.' });
      return;
    }

    const session = ctx.db.prepare('SELECT * FROM attendance_sessions WHERE id = ?').get(sessionId) as any;
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }

    const prev = ctx.db.prepare(
      'SELECT status FROM attendance_records WHERE session_id = ? AND student_id = ?'
    ).get(sessionId, parsed.data.studentId) as { status: string } | undefined;

    const nowIso = new Date(ctx.now()).toISOString();
    ctx.db.prepare(`
      INSERT INTO attendance_records (
        session_id, student_id, subject_id, division_id, record_date, status,
        source, is_late_code, marked_at, marked_by, reason, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'correction', 0, ?, ?, ?, ?)
      ON CONFLICT(session_id, student_id)
      DO UPDATE SET status = excluded.status, source = 'correction',
                    marked_by = excluded.marked_by, reason = excluded.reason,
                    updated_at = excluded.updated_at
    `).run(
      sessionId,
      parsed.data.studentId,
      session.subject_id,
      session.division_id,
      session.session_date,
      parsed.data.status,
      nowIso,
      req.user!.id,
      parsed.data.reason,
      nowIso
    );

    if (session.status === 'closed') {
      const presentCount = (
        ctx.db.prepare("SELECT COUNT(*) AS cnt FROM attendance_records WHERE session_id = ? AND status = 'present'").get(sessionId) as { cnt: number }
      ).cnt;
      ctx.db.prepare('UPDATE attendance_sessions SET approved_count = ? WHERE id = ?').run(presentCount, sessionId);
    }

    logAudit(ctx.db, {
      actorId: req.user!.id,
      actorRole: 'admin',
      actorName: req.user!.fullName,
      action: 'admin_attendance_corrected',
      entityType: 'attendance_record',
      sessionId,
      studentId: parsed.data.studentId,
      reason: parsed.data.reason,
      metadata: { previousStatus: prev?.status ?? 'unmarked', newStatus: parsed.data.status },
      nowIso,
    });

    res.json({ ok: true });
  });

  // Audit logs
  router.get('/audit-logs', (req, res) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 100)));
    const logs = ctx.db.prepare(`
      SELECT a.id, a.actor_id AS actorId, a.actor_role AS actorRole, a.actor_name AS actorName,
             a.action, a.entity_type AS entityType, a.entity_id AS entityId,
             a.session_id AS sessionId, a.student_id AS studentId,
             a.reason, a.metadata_json AS metadataJson, a.created_at AS createdAt,
             stu.full_name AS studentName
      FROM audit_logs a
      LEFT JOIN users stu ON stu.id = a.student_id
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT ?
    `).all(limit);
    res.json({ logs });
  });

  // College-wide CSV export
  router.get('/reports/csv', (_req, res) => {
    const entries = getDivisionLeaderboard(ctx.db, null);
    const rows = entries.map((e) => [
      e.rank,
      e.rollNumber,
      e.fullName,
      e.divisionCode,
      e.held,
      e.attended,
      `${e.percentage}%`,
      e.flagCount,
      e.belowThreshold ? 'Below 75%' : 'On Track',
    ]);
    const csv = toCsv(
      ['Rank', 'Roll Number', 'Student Name', 'Division', 'Held', 'Attended', 'Percentage', 'Flags', 'Status'],
      rows
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="college_attendance_report.csv"');
    res.send(csv);
  });

  // Self-entered past lectures oversight for admin
  router.get('/self-entered', (_req, res) => {
    const rows = ctx.db.prepare(`
      SELECT pl.id, pl.student_id AS studentId, u.full_name AS studentName, u.roll_number AS rollNumber,
             d.code AS divisionCode, sub.code AS subjectCode, sub.name AS subjectName,
             pl.held_count AS heldCount, pl.attended_count AS attendedCount,
             pl.entry_date AS entryDate, pl.note, pl.created_at AS createdAt
      FROM past_lectures pl
      JOIN users u ON u.id = pl.student_id
      JOIN divisions d ON d.id = u.division_id
      JOIN subjects sub ON sub.id = pl.subject_id
      WHERE pl.is_undone = 0
      ORDER BY pl.created_at DESC
    `).all();
    res.json({ entries: rows });
  });

  return router;
}
