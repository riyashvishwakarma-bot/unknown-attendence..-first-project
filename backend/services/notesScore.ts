import type Database from 'better-sqlite3';
import { toLocalDateString } from './attendanceMath.ts';

export const NOTE_POINTS = {
  upload: 10,
  view: 3,
  download: 2,
  share_setup: 2,
  helpfulOwnerBonus: 4,
} as const;

export function recordNoteActivity(
  db: Database.Database,
  params: {
    noteId: number;
    userId: number;
    userRole: string;
    ownerId: number;
    activityType: 'upload' | 'view' | 'download' | 'share_setup';
    nowMs: number;
  }
): { recorded: boolean; pointsAwarded: number } {
  const activityDate = toLocalDateString(params.nowMs);
  const nowIso = new Date(params.nowMs).toISOString();

  // Deduplicate view/download per student per note per day so refreshing never inflates scores.
  if (params.activityType === 'view' || params.activityType === 'download') {
    const existing = db.prepare(`
      SELECT id FROM note_activity
      WHERE note_id = ? AND user_id = ? AND activity_type = ? AND activity_date = ?
      LIMIT 1
    `).get(params.noteId, params.userId, params.activityType, activityDate);
    if (existing) {
      return { recorded: false, pointsAwarded: 0 };
    }
  }

  const points = NOTE_POINTS[params.activityType];
  // Award owner a helpfulness bonus when another student views their note.
  const ownerBonus =
    params.activityType === 'view' && params.ownerId !== params.userId && params.userRole === 'student'
      ? NOTE_POINTS.helpfulOwnerBonus
      : 0;

  db.prepare(`
    INSERT INTO note_activity (
      note_id, user_id, owner_id, activity_type, points, owner_bonus_points, activity_date, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.noteId,
    params.userId,
    params.ownerId,
    params.activityType,
    points,
    ownerBonus,
    activityDate,
    nowIso
  );

  return { recorded: true, pointsAwarded: points };
}

export interface NotesLeaderboardEntry {
  rank: number;
  studentId: number;
  fullName: string;
  rollNumber: string;
  divisionCode: string;
  divisionName: string;
  uploads: number;
  views: number;
  downloads: number;
  helpfulBonus: number;
  totalScore: number;
}

export function getNotesLeaderboard(
  db: Database.Database,
  divisionId?: number | null
): NotesLeaderboardEntry[] {
  const params: unknown[] = [];
  let where = `WHERE u.role = 'student' AND u.active = 1 AND u.division_id IS NOT NULL`;
  if (divisionId) {
    where += ` AND u.division_id = ?`;
    params.push(divisionId);
  }

  const students = db.prepare(`
    SELECT u.id, u.full_name, u.roll_number, d.code AS division_code, d.name AS division_name
    FROM users u
    JOIN divisions d ON d.id = u.division_id
    ${where}
    ORDER BY u.full_name ASC
  `).all(...params) as any[];

  const actRows = db.prepare(`
    SELECT user_id,
           SUM(CASE WHEN activity_type = 'upload' THEN 1 ELSE 0 END) AS uploads,
           SUM(CASE WHEN activity_type = 'view' THEN 1 ELSE 0 END) AS views,
           SUM(CASE WHEN activity_type = 'download' THEN 1 ELSE 0 END) AS downloads,
           SUM(points) AS direct_points
    FROM note_activity
    GROUP BY user_id
  `).all() as any[];
  const actMap = new Map(actRows.map((r) => [r.user_id, r]));

  const bonusRows = db.prepare(`
    SELECT owner_id, SUM(owner_bonus_points) AS bonus
    FROM note_activity
    WHERE owner_id IS NOT NULL
    GROUP BY owner_id
  `).all() as any[];
  const bonusMap = new Map(bonusRows.map((r) => [r.owner_id, r.bonus || 0]));

  const entries: NotesLeaderboardEntry[] = students.map((st) => {
    const act = actMap.get(st.id);
    const uploads = Number(act?.uploads || 0);
    const views = Number(act?.views || 0);
    const downloads = Number(act?.downloads || 0);
    const directPoints = Number(act?.direct_points || 0);
    const helpfulBonus = Number(bonusMap.get(st.id) || 0);
    return {
      rank: 0,
      studentId: st.id,
      fullName: st.full_name,
      rollNumber: st.roll_number || '',
      divisionCode: st.division_code || '',
      divisionName: st.division_name || '',
      uploads,
      views,
      downloads,
      helpfulBonus,
      totalScore: directPoints + helpfulBonus,
    };
  });

  entries.sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    if (b.uploads !== a.uploads) return b.uploads - a.uploads;
    if (b.views !== a.views) return b.views - a.views;
    return a.rollNumber.localeCompare(b.rollNumber);
  });

  entries.forEach((row, idx) => {
    if (idx > 0 && row.totalScore === entries[idx - 1].totalScore) {
      row.rank = entries[idx - 1].rank;
    } else {
      row.rank = idx + 1;
    }
  });

  return entries;
}
