import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import {
  type AppContext,
  createAuthMiddleware,
  sanitizeUserProfile,
  signToken,
} from '../middleware/auth.ts';
import { logAudit } from '../services/audit.ts';
import { getSetting } from '../../database/db.ts';

const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.'),
  password: z.string().min(1, 'Password is required.'),
  expectedRole: z.enum(['student', 'teacher', 'admin']).optional(),
});

const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(120),
  email: z.string().trim().email('Please enter a valid email address.').max(160),
  password: z.string().min(6, 'Password must be at least 6 characters.').max(120),
  rollNumber: z.string().trim().min(1, 'Roll number is required.').max(30),
  courseId: z.coerce.number().int().positive('Please select a course.'),
  classId: z.coerce.number().int().positive('Please select a class.'),
  divisionId: z.coerce.number().int().positive('Please select a division.'),
  phone: z.string().trim().max(25).optional(),
});

const profileUpdateSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(25).optional(),
});

export function createAuthRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(ctx);

  // Public metadata for registration dropdowns and branding
  router.get('/options', (_req, res) => {
    const collegeName = getSetting(ctx.db, 'college_name', 'Vidya Institute of Engineering');
    const courses = ctx.db.prepare('SELECT id, code, name FROM courses ORDER BY name ASC').all();
    const classes = ctx.db.prepare('SELECT id, code, name, course_id AS courseId FROM academic_classes ORDER BY name ASC').all();
    const divisions = ctx.db.prepare('SELECT id, code, name, class_id AS classId, course_id AS courseId, room_code AS roomCode FROM divisions ORDER BY code ASC').all();
    res.json({ collegeName, courses, classes, divisions });
  });

  router.post('/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid login details.' });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const row = ctx.db.prepare(`
      SELECT id, role, full_name, email, password_hash, active
      FROM users
      WHERE LOWER(email) = ?
    `).get(email) as any;

    if (!row || !row.active) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const match = bcrypt.compareSync(parsed.data.password, row.password_hash);
    if (!match) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (parsed.data.expectedRole && row.role !== parsed.data.expectedRole) {
      res.status(403).json({
        error: `This account is registered as a ${row.role}. Please use the ${row.role} login tab.`,
      });
      return;
    }

    const token = signToken({ id: row.id, role: row.role }, ctx.config);
    const user = sanitizeUserProfile(ctx.db, row.id);
    res.json({ token, user });
  });

  router.post('/register', (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration details.' });
      return;
    }

    const { fullName, password, rollNumber, courseId, classId, divisionId, phone } = parsed.data;
    const email = parsed.data.email.toLowerCase();
    const normalizedRoll = rollNumber.toUpperCase();

    const div = ctx.db.prepare('SELECT id, code, class_id, course_id FROM divisions WHERE id = ?').get(divisionId) as any;
    if (!div) {
      res.status(400).json({ error: 'Selected division does not exist.' });
      return;
    }
    if (div.class_id !== classId || div.course_id !== courseId) {
      res.status(400).json({ error: 'Selected division does not match the chosen class and course.' });
      return;
    }

    const existingEmail = ctx.db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
    if (existingEmail) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const existingRoll = ctx.db.prepare(
      "SELECT id FROM users WHERE role = 'student' AND division_id = ? AND UPPER(roll_number) = ?"
    ).get(divisionId, normalizedRoll);
    if (existingRoll) {
      res.status(409).json({ error: `Roll number ${normalizedRoll} is already taken in division ${div.code}.` });
      return;
    }

    const nowIso = new Date(ctx.now()).toISOString();
    const passwordHash = bcrypt.hashSync(password, ctx.config.bcryptRounds);
    const nfcTagId = `STU-${div.code}-${normalizedRoll.replace(/[^A-Z0-9-]/g, '')}`;
    const safeTag = ctx.db.prepare('SELECT id FROM users WHERE nfc_tag_id = ?').get(nfcTagId) ? null : nfcTagId;

    const info = ctx.db.prepare(`
      INSERT INTO users (
        role, full_name, email, password_hash, roll_number, course_id, class_id, division_id, phone, nfc_tag_id, active, created_at
      ) VALUES ('student', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(fullName, email, passwordHash, normalizedRoll, courseId, classId, divisionId, phone || null, safeTag, nowIso);

    const userId = Number(info.lastInsertRowid);
    logAudit(ctx.db, {
      actorId: userId,
      actorRole: 'student',
      actorName: fullName,
      action: 'student_registered',
      entityType: 'user',
      entityId: userId,
      studentId: userId,
      metadata: { rollNumber: normalizedRoll, divisionCode: div.code },
      nowIso,
    });

    const token = signToken({ id: userId, role: 'student' }, ctx.config);
    const user = sanitizeUserProfile(ctx.db, userId);
    res.status(201).json({ token, user });
  });

  router.get('/me', requireAuth, (req, res) => {
    const user = sanitizeUserProfile(ctx.db, req.user!.id);
    res.json({ user });
  });

  router.put('/profile', requireAuth, (req, res) => {
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile data.' });
      return;
    }

    const current = ctx.db.prepare('SELECT full_name, phone FROM users WHERE id = ?').get(req.user!.id) as any;
    const nextName = parsed.data.fullName ?? current.full_name;
    const nextPhone = parsed.data.phone !== undefined ? (parsed.data.phone || null) : current.phone;

    ctx.db.prepare('UPDATE users SET full_name = ?, phone = ? WHERE id = ?').run(nextName, nextPhone, req.user!.id);
    const user = sanitizeUserProfile(ctx.db, req.user!.id);
    res.json({ user });
  });

  router.post('/logout', (_req, res) => {
    res.json({ ok: true });
  });

  return router;
}
