import type Database from 'better-sqlite3';
import { getNumericSetting } from '../../database/db.ts';
import { computeAttendanceSummary, type AttendanceSummary } from './attendanceMath.ts';

export interface SubjectBreakdown extends AttendanceSummary {
  subjectId: number;
  subjectCode: string;
  subjectName: string;
  sessionHeld: number;
  sessionAttended: number;
  pastHeld: number;
  pastAttended: number;
}

export interface StudentStats {
  studentId: number;
  fullName: string;
  email: string;
  rollNumber: string;
  divisionId: number;
  divisionCode: string;
  divisionName: string;
  className: string;
  courseName: string;
  nfcTagId: string | null;
  overall: AttendanceSummary;
  sessionHeld: number;
  sessionAttended: number;
  pastHeld: number;
  pastAttended: number;
  flagCount: number;
  subjects: SubjectBreakdown[];
}

export function getThreshold(db: Database.Database): number {
  return getNumericSetting(db, 'attendance_threshold', 75);
}

export function getStudentStats(db: Database.Database, studentId: number): StudentStats | null {
  const student = db.prepare(`
    SELECT u.id, u.full_name, u.email, u.roll_number, u.division_id, u.nfc_tag_id,
           d.code AS division_code, d.name AS division_name,
           c.name AS class_name, cr.name AS course_name
    FROM users u
    LEFT JOIN divisions d ON d.id = u.division_id
    LEFT JOIN academic_classes c ON c.id = u.class_id
    LEFT JOIN courses cr ON cr.id = u.course_id
    WHERE u.id = ? AND u.role = 'student'
  `).get(studentId) as any;

  if (!student || !student.division_id) {
    return null;
  }

  const threshold = getThreshold(db);

  const subjects = db.prepare(`
    SELECT id, code, name FROM subjects
    WHERE division_id = ?
    ORDER BY code ASC
  `).all(student.division_id) as { id: number; code: string; name: string }[];

  const sessionHeldRows = db.prepare(`
    SELECT subject_id, COUNT(*) AS cnt
    FROM attendance_sessions
    WHERE division_id = ? AND status = 'closed'
    GROUP BY subject_id
  `).all(student.division_id) as { subject_id: number; cnt: number }[];
  const sessionHeldMap = new Map(sessionHeldRows.map((r) => [r.subject_id, r.cnt]));

  const sessionAttendedRows = db.prepare(`
    SELECT ar.subject_id, COUNT(*) AS cnt
    FROM attendance_records ar
    INNER JOIN attendance_sessions s ON s.id = ar.session_id
    WHERE ar.student_id = ? AND ar.status = 'present' AND s.status = 'closed'
    GROUP BY ar.subject_id
  `).all(studentId) as { subject_id: number; cnt: number }[];
  const sessionAttendedMap = new Map(sessionAttendedRows.map((r) => [r.subject_id, r.cnt]));

  const pastRows = db.prepare(`
    SELECT subject_id, SUM(held_count) AS held, SUM(attended_count) AS attended
    FROM past_lectures
    WHERE student_id = ? AND is_undone = 0
    GROUP BY subject_id
  `).all(studentId) as { subject_id: number; held: number; attended: number }[];
  const pastMap = new Map(pastRows.map((r) => [r.subject_id, { held: r.held || 0, attended: r.attended || 0 }]));

  let totalSessionHeld = 0;
  let totalSessionAttended = 0;
  let totalPastHeld = 0;
  let totalPastAttended = 0;

  const subjectBreakdowns: SubjectBreakdown[] = subjects.map((subj) => {
    const sHeld = sessionHeldMap.get(subj.id) || 0;
    const sAtt = Math.min(sHeld, sessionAttendedMap.get(subj.id) || 0);
    const past = pastMap.get(subj.id) || { held: 0, attended: 0 };
    const pHeld = past.held;
    const pAtt = Math.min(pHeld, past.attended);

    totalSessionHeld += sHeld;
    totalSessionAttended += sAtt;
    totalPastHeld += pHeld;
    totalPastAttended += pAtt;

    const summary = computeAttendanceSummary(sHeld + pHeld, sAtt + pAtt, threshold);
    return {
      subjectId: subj.id,
      subjectCode: subj.code,
      subjectName: subj.name,
      sessionHeld: sHeld,
      sessionAttended: sAtt,
      pastHeld: pHeld,
      pastAttended: pAtt,
      ...summary,
    };
  });

  const flagRow = db.prepare(`
    SELECT COUNT(*) AS cnt FROM proxy_flags WHERE student_id = ?
  `).get(studentId) as { cnt: number };

  const overall = computeAttendanceSummary(
    totalSessionHeld + totalPastHeld,
    totalSessionAttended + totalPastAttended,
    threshold
  );

  return {
    studentId: student.id,
    fullName: student.full_name,
    email: student.email,
    rollNumber: student.roll_number || '',
    divisionId: student.division_id,
    divisionCode: student.division_code || '',
    divisionName: student.division_name || '',
    className: student.class_name || '',
    courseName: student.course_name || '',
    nfcTagId: student.nfc_tag_id || null,
    overall,
    sessionHeld: totalSessionHeld,
    sessionAttended: totalSessionAttended,
    pastHeld: totalPastHeld,
    pastAttended: totalPastAttended,
    flagCount: flagRow.cnt,
    subjects: subjectBreakdowns,
  };
}

export interface LeaderboardEntry {
  rank: number;
  studentId: number;
  fullName: string;
  rollNumber: string;
  divisionCode: string;
  divisionName: string;
  held: number;
  attended: number;
  percentage: number;
  belowThreshold: boolean;
  flagCount: number;
}

export function getDivisionLeaderboard(
  db: Database.Database,
  divisionId?: number | null
): LeaderboardEntry[] {
  const params: unknown[] = [];
  let where = `WHERE u.role = 'student' AND u.active = 1 AND u.division_id IS NOT NULL`;
  if (divisionId) {
    where += ` AND u.division_id = ?`;
    params.push(divisionId);
  }

  const students = db.prepare(`
    SELECT u.id FROM users u ${where} ORDER BY u.full_name ASC
  `).all(...params) as { id: number }[];

  const rows: LeaderboardEntry[] = [];
  for (const s of students) {
    const stats = getStudentStats(db, s.id);
    if (!stats) continue;
    rows.push({
      rank: 0,
      studentId: stats.studentId,
      fullName: stats.fullName,
      rollNumber: stats.rollNumber,
      divisionCode: stats.divisionCode,
      divisionName: stats.divisionName,
      held: stats.overall.held,
      attended: stats.overall.attended,
      percentage: stats.overall.percentage,
      belowThreshold: stats.overall.belowThreshold,
      flagCount: stats.flagCount,
    });
  }

  // Sort by percentage desc, ties broken by lectures attended desc, then roll number asc.
  rows.sort((a, b) => {
    if (b.percentage !== a.percentage) return b.percentage - a.percentage;
    if (b.attended !== a.attended) return b.attended - a.attended;
    return a.rollNumber.localeCompare(b.rollNumber);
  });

  rows.forEach((row, idx) => {
    if (idx > 0 && row.percentage === rows[idx - 1].percentage && row.attended === rows[idx - 1].attended) {
      row.rank = rows[idx - 1].rank;
    } else {
      row.rank = idx + 1;
    }
  });

  return rows;
}
