import { Router } from 'express';
import type { AppContext } from '../middleware/auth.ts';

export function createNfcRouter(ctx: AppContext): Router {
  const router = Router();

  // Resolve classroom tag (Method A) or teacher tag (Method B).
  // Does not return rotating codes or student PII — only active session metadata.
  router.get('/resolve', (req, res) => {
    const rawTag = String(req.query.tag || '').trim();
    if (!rawTag) {
      res.status(400).json({ error: 'NFC tag id is required.' });
      return;
    }

    const tag = ctx.db.prepare(`
      SELECT t.id, t.tag_uid, t.tag_type, t.label, t.room_code, t.division_id, t.teacher_id, t.active,
             d.code AS division_code, d.name AS division_name,
             u.full_name AS teacher_name
      FROM nfc_tags t
      LEFT JOIN divisions d ON d.id = t.division_id
      LEFT JOIN users u ON u.id = t.teacher_id
      WHERE t.tag_uid = ? AND t.active = 1
    `).get(rawTag) as any;

    if (!tag) {
      res.status(404).json({ error: 'NFC tag not recognized or inactive.' });
      return;
    }

    const nowIso = new Date(ctx.now()).toISOString();
    let activeSession: any = null;

    if (tag.tag_type === 'classroom') {
      activeSession = ctx.db.prepare(`
        SELECT s.id, s.subject_id, s.division_id, s.room_code, s.started_at, s.expires_at,
               sub.code AS subject_code, sub.name AS subject_name,
               d.code AS division_code, d.name AS division_name,
               u.full_name AS teacher_name
        FROM attendance_sessions s
        JOIN subjects sub ON sub.id = s.subject_id
        JOIN divisions d ON d.id = s.division_id
        JOIN users u ON u.id = s.teacher_id
        WHERE s.status = 'active'
          AND s.expires_at > ?
          AND (s.room_code = ? OR s.division_id = ?)
        ORDER BY s.started_at DESC
        LIMIT 1
      `).get(nowIso, tag.room_code, tag.division_id);
    } else if (tag.tag_type === 'teacher') {
      activeSession = ctx.db.prepare(`
        SELECT s.id, s.subject_id, s.division_id, s.room_code, s.started_at, s.expires_at,
               sub.code AS subject_code, sub.name AS subject_name,
               d.code AS division_code, d.name AS division_name,
               u.full_name AS teacher_name
        FROM attendance_sessions s
        JOIN subjects sub ON sub.id = s.subject_id
        JOIN divisions d ON d.id = s.division_id
        JOIN users u ON u.id = s.teacher_id
        WHERE s.status = 'active'
          AND s.expires_at > ?
          AND s.teacher_id = ?
        ORDER BY s.started_at DESC
        LIMIT 1
      `).get(nowIso, tag.teacher_id);
    }

    res.json({
      tag: {
        tagUid: tag.tag_uid,
        tagType: tag.tag_type,
        method: tag.tag_type === 'classroom' ? 'classroom_tag' : 'teacher_tag',
        label: tag.label,
        roomCode: tag.room_code,
        divisionCode: tag.division_code,
        divisionName: tag.division_name,
        teacherName: tag.teacher_name,
      },
      activeSession: activeSession
        ? {
            id: activeSession.id,
            subjectId: activeSession.subject_id,
            subjectCode: activeSession.subject_code,
            subjectName: activeSession.subject_name,
            divisionId: activeSession.division_id,
            divisionCode: activeSession.division_code,
            divisionName: activeSession.division_name,
            roomCode: activeSession.room_code,
            teacherName: activeSession.teacher_name,
            startedAt: activeSession.started_at,
            expiresAt: activeSession.expires_at,
          }
        : null,
    });
  });

  return router;
}
