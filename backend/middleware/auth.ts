import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import type Database from 'better-sqlite3';
import type { AppConfig } from '../../config/config.ts';

export type UserRole = 'student' | 'teacher' | 'admin';

export interface AuthUser {
  id: number;
  role: UserRole;
  fullName: string;
  email: string;
  rollNumber: string | null;
  employeeId: string | null;
  divisionId: number | null;
  classId: number | null;
  courseId: number | null;
  nfcTagId: string | null;
}

export interface AppContext {
  db: Database.Database;
  config: AppConfig;
  now: () => number;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function signToken(user: { id: number; role: UserRole }, config: AppConfig): string {
  return jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn as any,
  });
}

export function loadAuthUser(db: Database.Database, userId: number): AuthUser | null {
  const row = db.prepare(`
    SELECT id, role, full_name, email, roll_number, employee_id, division_id, class_id, course_id, nfc_tag_id, active
    FROM users
    WHERE id = ?
  `).get(userId) as any;

  if (!row || !row.active) return null;
  return {
    id: row.id,
    role: row.role,
    fullName: row.full_name,
    email: row.email,
    rollNumber: row.roll_number ?? null,
    employeeId: row.employee_id ?? null,
    divisionId: row.division_id ?? null,
    classId: row.class_id ?? null,
    courseId: row.course_id ?? null,
    nfcTagId: row.nfc_tag_id ?? null,
  };
}

export function createAuthMiddleware(ctx: AppContext) {
  return (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    if (!token) {
      res.status(401).json({ error: 'Invalid authentication token.' });
      return;
    }
    try {
      const payload = jwt.verify(token, ctx.config.jwtSecret) as { sub: number | string; role: UserRole };
      const userId = Number(payload.sub);
      const user = loadAuthUser(ctx.db, userId);
      if (!user) {
        res.status(401).json({ error: 'Account not found or inactive.' });
        return;
      }
      req.user = user;
      next();
    } catch {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    }
  };
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({
        error: `Access denied. This action requires ${roles.join(' or ')} role.`,
      });
      return;
    }
    next();
  };
}

export function parsePositiveInt(val: unknown): number | null {
  const num = Number(val);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

export function sanitizeUserProfile(db: Database.Database, userId: number) {
  const row = db.prepare(`
    SELECT u.id, u.role, u.full_name, u.email, u.roll_number, u.employee_id,
           u.division_id, u.class_id, u.course_id, u.phone, u.nfc_tag_id, u.created_at,
           d.code AS division_code, d.name AS division_name, d.room_code,
           c.code AS class_code, c.name AS class_name,
           cr.code AS course_code, cr.name AS course_name
    FROM users u
    LEFT JOIN divisions d ON d.id = u.division_id
    LEFT JOIN academic_classes c ON c.id = u.class_id
    LEFT JOIN courses cr ON cr.id = u.course_id
    WHERE u.id = ?
  `).get(userId) as any;

  if (!row) return null;
  return {
    id: row.id,
    role: row.role as UserRole,
    fullName: row.full_name,
    email: row.email,
    rollNumber: row.roll_number,
    employeeId: row.employee_id,
    divisionId: row.division_id,
    divisionCode: row.division_code,
    divisionName: row.division_name,
    roomCode: row.room_code,
    classId: row.class_id,
    classCode: row.class_code,
    className: row.class_name,
    courseId: row.course_id,
    courseCode: row.course_code,
    courseName: row.course_name,
    phone: row.phone,
    nfcTagId: row.nfc_tag_id,
    createdAt: row.created_at,
  };
}
