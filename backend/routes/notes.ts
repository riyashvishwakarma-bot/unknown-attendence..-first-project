import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import { Router } from 'express';
import { z } from 'zod';
import {
  type AppContext,
  createAuthMiddleware,
  parsePositiveInt,
} from '../middleware/auth.ts';
import { logAudit } from '../services/audit.ts';
import { getNotesLeaderboard, NOTE_POINTS, recordNoteActivity } from '../services/notesScore.ts';

function isValidPdfHeader(buffer: Buffer): boolean {
  if (!buffer || buffer.length < 5) return false;
  // Standard PDF header starts with %PDF- (0x25 0x50 0x44 0x46 0x2D)
  return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
}

function parseSharedIds(raw: unknown): number[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return Array.from(new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n > 0)));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return Array.from(new Set(parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0)));
      }
    } catch {
      return Array.from(
        new Set(
          trimmed
            .split(',')
            .map((x) => Number(x.trim()))
            .filter((n) => Number.isInteger(n) && n > 0)
        )
      );
    }
  }
  return [];
}

function safeResolveUploadPath(uploadsDir: string, filename: string): string | null {
  const base = path.basename(filename);
  const resolvedBase = path.resolve(uploadsDir);
  const target = path.resolve(resolvedBase, base);
  if (!target.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return target;
}

const noteMetaSchema = z.object({
  title: z.string().trim().min(2, 'Title must be at least 2 characters.').max(140),
  description: z.string().trim().max(1000).optional().default(''),
  subjectId: z.union([z.coerce.number().int().positive(), z.literal(''), z.null()]).optional(),
  visibility: z.enum(['public', 'private']),
});

export function createNotesRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(ctx);

  fs.mkdirSync(ctx.config.uploadsDir, { recursive: true });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: ctx.config.maxPdfBytes,
      files: 1,
    },
  });

  function handlePdfUpload(req: any, res: any, next: any) {
    upload.single('pdf')(req, res, (err: any) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(400).json({ error: 'PDF file exceeds the 8 MB maximum size limit.' });
          return;
        }
        res.status(400).json({ error: 'Failed to process uploaded PDF file.' });
        return;
      }
      next();
    });
  }

  function canReadNote(note: any, user: { id: number; role: string }): boolean {
    if (note.visibility === 'public') return true;
    // Strict privacy rule: private notes are readable ONLY by the owner and chosen students.
    // Teachers and admins are explicitly forbidden from reading private notes.
    if (note.owner_id === user.id) return true;
    if (user.role !== 'student') return false;
    const shared = ctx.db.prepare(
      'SELECT 1 FROM note_shares WHERE note_id = ? AND student_id = ?'
    ).get(note.id, user.id);
    return Boolean(shared);
  }

  // Searchable student directory grouped by division for private note sharing checklist
  router.get('/students', requireAuth, (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const rows = ctx.db.prepare(`
      SELECT u.id, u.full_name, u.roll_number, u.division_id, d.code AS division_code, d.name AS division_name
      FROM users u
      JOIN divisions d ON d.id = u.division_id
      WHERE u.role = 'student' AND u.active = 1
      ORDER BY d.code ASC, u.roll_number ASC
    `).all() as any[];

    const filtered = q
      ? rows.filter(
          (r) =>
            r.full_name.toLowerCase().includes(q) ||
            (r.roll_number || '').toLowerCase().includes(q) ||
            r.division_code.toLowerCase().includes(q)
        )
      : rows;

    const groupsMap = new Map<string, { divisionId: number; divisionCode: string; divisionName: string; students: any[] }>();
    for (const r of filtered) {
      if (!groupsMap.has(r.division_code)) {
        groupsMap.set(r.division_code, {
          divisionId: r.division_id,
          divisionCode: r.division_code,
          divisionName: r.division_name,
          students: [],
        });
      }
      groupsMap.get(r.division_code)!.students.push({
        id: r.id,
        fullName: r.full_name,
        rollNumber: r.roll_number,
        divisionId: r.division_id,
        divisionCode: r.division_code,
      });
    }

    res.json({ groups: Array.from(groupsMap.values()) });
  });

  // Subjects list for tagging notes
  router.get('/subjects', requireAuth, (_req, res) => {
    const subjects = ctx.db.prepare(`
      SELECT s.id, s.code, s.name, d.code AS division_code
      FROM subjects s
      JOIN divisions d ON d.id = s.division_id
      ORDER BY d.code ASC, s.code ASC
    `).all();
    res.json({ subjects });
  });

  // Notes engagement score leaderboard (must stay declared before /:id)
  router.get('/leaderboard', requireAuth, (req, res) => {
    const scope = String(req.query.scope || 'college');
    const divId = scope === 'division' && req.user!.divisionId ? req.user!.divisionId : null;
    const entries = getNotesLeaderboard(ctx.db, divId);
    res.json({ scope, points: NOTE_POINTS, entries });
  });

  // List notes with server-enforced visibility filter
  router.get('/', requireAuth, (req, res) => {
    const filter = String(req.query.filter || 'all');
    const q = String(req.query.q || '').trim().toLowerCase();
    const user = req.user!;

    let rows: any[];
    if (filter === 'public') {
      rows = ctx.db.prepare(`
        SELECT n.*, u.full_name AS owner_name, u.role AS owner_role, u.roll_number AS owner_roll,
               d.code AS owner_division, s.code AS subject_code, s.name AS subject_name
        FROM notes n
        JOIN users u ON u.id = n.owner_id
        LEFT JOIN divisions d ON d.id = u.division_id
        LEFT JOIN subjects s ON s.id = n.subject_id
        WHERE n.visibility = 'public'
        ORDER BY n.updated_at DESC
      `).all();
    } else if (filter === 'mine') {
      rows = ctx.db.prepare(`
        SELECT n.*, u.full_name AS owner_name, u.role AS owner_role, u.roll_number AS owner_roll,
               d.code AS owner_division, s.code AS subject_code, s.name AS subject_name
        FROM notes n
        JOIN users u ON u.id = n.owner_id
        LEFT JOIN divisions d ON d.id = u.division_id
        LEFT JOIN subjects s ON s.id = n.subject_id
        WHERE n.owner_id = ?
        ORDER BY n.updated_at DESC
      `).all(user.id);
    } else if (filter === 'shared') {
      if (user.role !== 'student') {
        rows = [];
      } else {
        rows = ctx.db.prepare(`
          SELECT n.*, u.full_name AS owner_name, u.role AS owner_role, u.roll_number AS owner_roll,
                 d.code AS owner_division, s.code AS subject_code, s.name AS subject_name
          FROM notes n
          JOIN note_shares ns ON ns.note_id = n.id
          JOIN users u ON u.id = n.owner_id
          LEFT JOIN divisions d ON d.id = u.division_id
          LEFT JOIN subjects s ON s.id = n.subject_id
          WHERE ns.student_id = ? AND n.owner_id != ? AND n.visibility = 'private'
          ORDER BY n.updated_at DESC
        `).all(user.id, user.id);
      }
    } else {
      // 'all' strictly respects privacy
      if (user.role === 'student') {
        rows = ctx.db.prepare(`
          SELECT DISTINCT n.*, u.full_name AS owner_name, u.role AS owner_role, u.roll_number AS owner_roll,
                 d.code AS owner_division, s.code AS subject_code, s.name AS subject_name
          FROM notes n
          JOIN users u ON u.id = n.owner_id
          LEFT JOIN divisions d ON d.id = u.division_id
          LEFT JOIN subjects s ON s.id = n.subject_id
          LEFT JOIN note_shares ns ON ns.note_id = n.id AND ns.student_id = ?
          WHERE n.visibility = 'public' OR n.owner_id = ? OR ns.student_id IS NOT NULL
          ORDER BY n.updated_at DESC
        `).all(user.id, user.id);
      } else {
        // Teachers and Admin ONLY see public notes and any notes they themselves own
        rows = ctx.db.prepare(`
          SELECT n.*, u.full_name AS owner_name, u.role AS owner_role, u.roll_number AS owner_roll,
                 d.code AS owner_division, s.code AS subject_code, s.name AS subject_name
          FROM notes n
          JOIN users u ON u.id = n.owner_id
          LEFT JOIN divisions d ON d.id = u.division_id
          LEFT JOIN subjects s ON s.id = n.subject_id
          WHERE n.visibility = 'public' OR n.owner_id = ?
          ORDER BY n.updated_at DESC
        `).all(user.id);
      }
    }

    const mapped = rows
      .filter((r) => {
        if (!q) return true;
        return (
          r.title.toLowerCase().includes(q) ||
          (r.description || '').toLowerCase().includes(q) ||
          (r.owner_name || '').toLowerCase().includes(q) ||
          (r.subject_name || '').toLowerCase().includes(q) ||
          (r.subject_code || '').toLowerCase().includes(q)
        );
      })
      .map((r) => {
        const isOwner = r.owner_id === user.id;
        const shareCount = (
          ctx.db.prepare('SELECT COUNT(*) AS cnt FROM note_shares WHERE note_id = ?').get(r.id) as { cnt: number }
        ).cnt;
        const sharedStudentIds = isOwner
          ? (ctx.db.prepare('SELECT student_id FROM note_shares WHERE note_id = ?').all(r.id) as { student_id: number }[]).map(
              (x) => x.student_id
            )
          : [];
        return {
          id: r.id,
          title: r.title,
          description: r.description,
          visibility: r.visibility,
          subjectId: r.subject_id,
          subjectCode: r.subject_code,
          subjectName: r.subject_name,
          ownerId: r.owner_id,
          ownerName: r.owner_name,
          ownerRole: r.owner_role,
          ownerRoll: r.owner_roll,
          ownerDivision: r.owner_division,
          isOwner,
          hasPdf: Boolean(r.pdf_filename),
          pdfOriginalName: r.pdf_original_name,
          pdfSizeBytes: r.pdf_size_bytes,
          shareCount,
          sharedStudentIds,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        };
      });

    res.json({ notes: mapped });
  });

  // Get single note metadata
  router.get('/:id', requireAuth, (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid note id.' });
      return;
    }

    const row = ctx.db.prepare(`
      SELECT n.*, u.full_name AS owner_name, u.role AS owner_role, u.roll_number AS owner_roll,
             d.code AS owner_division, s.code AS subject_code, s.name AS subject_name
      FROM notes n
      JOIN users u ON u.id = n.owner_id
      LEFT JOIN divisions d ON d.id = u.division_id
      LEFT JOIN subjects s ON s.id = n.subject_id
      WHERE n.id = ?
    `).get(id) as any;

    if (!row) {
      res.status(404).json({ error: 'Note not found.' });
      return;
    }

    if (!canReadNote(row, req.user!)) {
      res.status(403).json({ error: 'You do not have permission to view this private note.' });
      return;
    }

    const isOwner = row.owner_id === req.user!.id;
    const sharedStudents = isOwner
      ? ctx.db.prepare(`
          SELECT u.id, u.full_name AS fullName, u.roll_number AS rollNumber, d.code AS divisionCode
          FROM note_shares ns
          JOIN users u ON u.id = ns.student_id
          LEFT JOIN divisions d ON d.id = u.division_id
          WHERE ns.note_id = ?
          ORDER BY d.code ASC, u.roll_number ASC
        `).all(id)
      : [];

    res.json({
      note: {
        id: row.id,
        title: row.title,
        description: row.description,
        visibility: row.visibility,
        subjectId: row.subject_id,
        subjectCode: row.subject_code,
        subjectName: row.subject_name,
        ownerId: row.owner_id,
        ownerName: row.owner_name,
        ownerRole: row.owner_role,
        ownerRoll: row.owner_roll,
        ownerDivision: row.owner_division,
        isOwner,
        hasPdf: Boolean(row.pdf_filename),
        pdfOriginalName: row.pdf_original_name,
        pdfSizeBytes: row.pdf_size_bytes,
        sharedStudents,
        sharedStudentIds: (sharedStudents as any[]).map((s) => s.id),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
    });
  });

  // Create note with optional PDF upload (max 8 MB, strict %PDF- header validation)
  router.post('/', requireAuth, handlePdfUpload, (req, res) => {
    const parsed = noteMetaSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid note details.' });
      return;
    }

    const file = req.file;
    let savedFilename: string | null = null;
    let originalName: string | null = null;
    let sizeBytes: number | null = null;

    if (file) {
      if (file.size > ctx.config.maxPdfBytes) {
        res.status(400).json({ error: 'PDF file exceeds the 8 MB limit.' });
        return;
      }
      if (!isValidPdfHeader(file.buffer)) {
        res.status(400).json({ error: 'Invalid PDF file. File header must start with %PDF-.' });
        return;
      }
      savedFilename = `${crypto.randomUUID()}.pdf`;
      const dest = safeResolveUploadPath(ctx.config.uploadsDir, savedFilename);
      if (!dest) {
        res.status(500).json({ error: 'Failed to store uploaded file safely.' });
        return;
      }
      fs.writeFileSync(dest, file.buffer);
      originalName = path.basename(file.originalname || 'document.pdf').replace(/[^\w.\- ()]/g, '_');
      sizeBytes = file.size;
    }

    const subjectId = parsed.data.subjectId ? Number(parsed.data.subjectId) : null;
    if (subjectId) {
      const subjExists = ctx.db.prepare('SELECT id FROM subjects WHERE id = ?').get(subjectId);
      if (!subjExists) {
        if (savedFilename) {
          const dest = safeResolveUploadPath(ctx.config.uploadsDir, savedFilename);
          if (dest && fs.existsSync(dest)) fs.unlinkSync(dest);
        }
        res.status(400).json({ error: 'Selected subject does not exist.' });
        return;
      }
    }

    const sharedStudentIds = parsed.data.visibility === 'private' ? parseSharedIds(req.body.sharedStudentIds) : [];
    const nowIso = new Date(ctx.now()).toISOString();

    const createTx = ctx.db.transaction(() => {
      const info = ctx.db.prepare(`
        INSERT INTO notes (
          owner_id, title, description, subject_id, visibility,
          pdf_filename, pdf_original_name, pdf_size_bytes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        req.user!.id,
        parsed.data.title,
        parsed.data.description,
        subjectId,
        parsed.data.visibility,
        savedFilename,
        originalName,
        sizeBytes,
        nowIso,
        nowIso
      );
      const noteId = Number(info.lastInsertRowid);

      if (parsed.data.visibility === 'private' && sharedStudentIds.length > 0) {
        const insertShare = ctx.db.prepare(
          'INSERT OR IGNORE INTO note_shares (note_id, student_id) VALUES (?, ?)'
        );
        for (const sid of sharedStudentIds) {
          const validStudent = ctx.db.prepare("SELECT id FROM users WHERE id = ? AND role = 'student'").get(sid);
          if (validStudent) {
            insertShare.run(noteId, sid);
          }
        }
      }
      return noteId;
    });

    const noteId = createTx();
    recordNoteActivity(ctx.db, {
      noteId,
      userId: req.user!.id,
      userRole: req.user!.role,
      ownerId: req.user!.id,
      activityType: 'upload',
      nowMs: ctx.now(),
    });
    if (parsed.data.visibility === 'private' && sharedStudentIds.length > 0) {
      recordNoteActivity(ctx.db, {
        noteId,
        userId: req.user!.id,
        userRole: req.user!.role,
        ownerId: req.user!.id,
        activityType: 'share_setup',
        nowMs: ctx.now(),
      });
    }

    logAudit(ctx.db, {
      actorId: req.user!.id,
      actorRole: req.user!.role,
      actorName: req.user!.fullName,
      action: 'note_created',
      entityType: 'note',
      entityId: noteId,
      metadata: { visibility: parsed.data.visibility, hasPdf: Boolean(savedFilename), sharedCount: sharedStudentIds.length },
      nowIso,
    });

    res.status(201).json({ id: noteId, hasPdf: Boolean(savedFilename) });
  });

  // Owner updates note metadata, visibility, shared recipients, or replaces PDF
  router.put('/:id', requireAuth, handlePdfUpload, (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid note id.' });
      return;
    }

    const existing = ctx.db.prepare('SELECT * FROM notes WHERE id = ?').get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Note not found.' });
      return;
    }
    if (existing.owner_id !== req.user!.id) {
      res.status(403).json({ error: 'Only the note owner can edit or change visibility.' });
      return;
    }

    const parsed = noteMetaSchema.safeParse({
      title: req.body.title ?? existing.title,
      description: req.body.description ?? existing.description,
      subjectId: req.body.subjectId !== undefined ? req.body.subjectId : existing.subject_id,
      visibility: req.body.visibility ?? existing.visibility,
    });
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid note update.' });
      return;
    }

    let nextFilename = existing.pdf_filename;
    let nextOriginal = existing.pdf_original_name;
    let nextSize = existing.pdf_size_bytes;

    if (req.file) {
      if (!isValidPdfHeader(req.file.buffer)) {
        res.status(400).json({ error: 'Invalid PDF file. File header must start with %PDF-.' });
        return;
      }
      const newFile = `${crypto.randomUUID()}.pdf`;
      const dest = safeResolveUploadPath(ctx.config.uploadsDir, newFile);
      if (!dest) {
        res.status(500).json({ error: 'Failed to store PDF safely.' });
        return;
      }
      fs.writeFileSync(dest, req.file.buffer);
      if (existing.pdf_filename) {
        const oldPath = safeResolveUploadPath(ctx.config.uploadsDir, existing.pdf_filename);
        if (oldPath && fs.existsSync(oldPath)) {
          fs.unlinkSync(oldPath);
        }
      }
      nextFilename = newFile;
      nextOriginal = path.basename(req.file.originalname || 'document.pdf').replace(/[^\w.\- ()]/g, '_');
      nextSize = req.file.size;
    }

    const subjectId = parsed.data.subjectId ? Number(parsed.data.subjectId) : null;
    const sharedStudentIds = parsed.data.visibility === 'private'
      ? (req.body.sharedStudentIds !== undefined
          ? parseSharedIds(req.body.sharedStudentIds)
          : (ctx.db.prepare('SELECT student_id FROM note_shares WHERE note_id = ?').all(id) as { student_id: number }[]).map((x) => x.student_id))
      : [];
    const nowIso = new Date(ctx.now()).toISOString();

    const updateTx = ctx.db.transaction(() => {
      ctx.db.prepare(`
        UPDATE notes
        SET title = ?, description = ?, subject_id = ?, visibility = ?,
            pdf_filename = ?, pdf_original_name = ?, pdf_size_bytes = ?, updated_at = ?
        WHERE id = ?
      `).run(
        parsed.data.title,
        parsed.data.description,
        subjectId,
        parsed.data.visibility,
        nextFilename,
        nextOriginal,
        nextSize,
        nowIso,
        id
      );

      ctx.db.prepare('DELETE FROM note_shares WHERE note_id = ?').run(id);
      if (parsed.data.visibility === 'private' && sharedStudentIds.length > 0) {
        const insertShare = ctx.db.prepare(
          'INSERT OR IGNORE INTO note_shares (note_id, student_id) VALUES (?, ?)'
        );
        for (const sid of sharedStudentIds) {
          const validStudent = ctx.db.prepare("SELECT id FROM users WHERE id = ? AND role = 'student'").get(sid);
          if (validStudent) {
            insertShare.run(id, sid);
          }
        }
      }
    });

    updateTx();
    logAudit(ctx.db, {
      actorId: req.user!.id,
      actorRole: req.user!.role,
      actorName: req.user!.fullName,
      action: 'note_updated',
      entityType: 'note',
      entityId: id,
      metadata: { visibility: parsed.data.visibility, sharedCount: sharedStudentIds.length },
      nowIso,
    });

    res.json({ ok: true, id });
  });

  // Owner deletes note
  router.delete('/:id', requireAuth, (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid note id.' });
      return;
    }

    const existing = ctx.db.prepare('SELECT * FROM notes WHERE id = ?').get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Note not found.' });
      return;
    }
    if (existing.owner_id !== req.user!.id) {
      res.status(403).json({ error: 'Only the note owner can delete this note.' });
      return;
    }

    ctx.db.prepare('DELETE FROM notes WHERE id = ?').run(id);
    if (existing.pdf_filename) {
      const target = safeResolveUploadPath(ctx.config.uploadsDir, existing.pdf_filename);
      if (target && fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    }

    logAudit(ctx.db, {
      actorId: req.user!.id,
      actorRole: req.user!.role,
      actorName: req.user!.fullName,
      action: 'note_deleted',
      entityType: 'note',
      entityId: id,
      nowIso: new Date(ctx.now()).toISOString(),
    });

    res.json({ ok: true });
  });

  // Authenticated PDF streaming endpoint enforcing private note isolation on server
  router.get('/:id/pdf', requireAuth, (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid note id.' });
      return;
    }

    const note = ctx.db.prepare('SELECT * FROM notes WHERE id = ?').get(id) as any;
    if (!note) {
      res.status(404).json({ error: 'Note not found.' });
      return;
    }
    if (!canReadNote(note, req.user!)) {
      res.status(403).json({ error: 'You do not have permission to view this private PDF.' });
      return;
    }
    if (!note.pdf_filename) {
      res.status(404).json({ error: 'No PDF attached to this note.' });
      return;
    }

    const fullPath = safeResolveUploadPath(ctx.config.uploadsDir, note.pdf_filename);
    if (!fullPath || !fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'PDF file is missing on server.' });
      return;
    }

    const activityType = String(req.query.download || '') === '1' ? 'download' : 'view';
    recordNoteActivity(ctx.db, {
      noteId: note.id,
      userId: req.user!.id,
      userRole: req.user!.role,
      ownerId: note.owner_id,
      activityType,
      nowMs: ctx.now(),
    });

    const safeDownloadName = path.basename(note.pdf_original_name || 'note.pdf').replace(/["\r\n]/g, '');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `inline; filename="${safeDownloadName}"`);
    fs.createReadStream(fullPath).pipe(res);
  });

  return router;
}
