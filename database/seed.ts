import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import type Database from 'better-sqlite3';
import { defaultConfig } from '../config/config.ts';
import { openDatabase, setSetting } from './db.ts';
import { buildMultiPagePdf } from '../backend/services/pdfSample.ts';

export interface SeedResult {
  seeded: boolean;
  adminEmail: string;
  teacherEmail: string;
  studentEmail: string;
  divisionsCount: number;
  studentsCount: number;
  teachersCount: number;
}

export function seedDatabase(
  db: Database.Database,
  uploadsDir: string,
  options: { force?: boolean; nowMs?: number } = {}
): SeedResult {
  const existingUsers = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  if (existingUsers.cnt > 0 && !options.force) {
    const divCnt = (db.prepare('SELECT COUNT(*) AS cnt FROM divisions').get() as { cnt: number }).cnt;
    const stuCnt = (db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'student'").get() as { cnt: number }).cnt;
    const tchCnt = (db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'teacher'").get() as { cnt: number }).cnt;
    return {
      seeded: false,
      adminEmail: 'admin@college.edu',
      teacherEmail: 'rajesh.kulkarni@college.edu',
      studentEmail: 'aarav.patel@college.edu',
      divisionsCount: divCnt,
      studentsCount: stuCnt,
      teachersCount: tchCnt,
    };
  }

  fs.mkdirSync(uploadsDir, { recursive: true });
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const adminHash = bcrypt.hashSync('Admin@123', defaultConfig.bcryptRounds);
  const teacherHash = bcrypt.hashSync('Teacher@123', defaultConfig.bcryptRounds);
  const studentHash = bcrypt.hashSync('Student@123', defaultConfig.bcryptRounds);

  const runSeed = db.transaction(() => {
    if (options.force) {
      db.exec(`
        DELETE FROM quiz_attempts;
        DELETE FROM quiz_questions;
        DELETE FROM quizzes;
        DELETE FROM note_activity;
        DELETE FROM meeting_participants;
        DELETE FROM meetings;
        DELETE FROM tap_checkins;
        DELETE FROM note_shares;
        DELETE FROM notes;
        DELETE FROM audit_logs;
        DELETE FROM proxy_flags;
        DELETE FROM spot_check_items;
        DELETE FROM spot_checks;
        DELETE FROM past_lectures;
        DELETE FROM attendance_records;
        DELETE FROM code_attempts;
        DELETE FROM attendance_requests;
        DELETE FROM attendance_sessions;
        DELETE FROM nfc_tags;
        DELETE FROM teacher_assignments;
        DELETE FROM subjects;
        DELETE FROM users;
        DELETE FROM divisions;
        DELETE FROM academic_classes;
        DELETE FROM courses;
        DELETE FROM system_settings;
      `);
    }

    // System settings
    setSetting(db, 'college_name', 'Vidya Institute of Engineering', nowIso);
    setSetting(db, 'attendance_threshold', '75', nowIso);
    setSetting(db, 'code_rotation_seconds', '30', nowIso);
    setSetting(db, 'default_session_minutes', '15', nowIso);
    setSetting(db, 'max_code_attempts', '3', nowIso);
    setSetting(db, 'spot_check_size', '5', nowIso);

    // Course & Class
    const courseInfo = db.prepare(
      'INSERT INTO courses (code, name, created_at) VALUES (?, ?, ?)'
    ).run('BTECH', 'B.Tech Engineering', nowIso);
    const courseId = Number(courseInfo.lastInsertRowid);

    const classInfo = db.prepare(
      'INSERT INTO academic_classes (code, name, course_id, created_at) VALUES (?, ?, ?, ?)'
    ).run('SY', 'Second Year (SY)', courseId, nowIso);
    const classId = Number(classInfo.lastInsertRowid);

    // Divisions: DS, CS, IT
    const divDefs = [
      { code: 'DS', name: 'Data Science', room: 'B-201', tagUid: 'ROOM-DS-201' },
      { code: 'CS', name: 'Computer Science', room: 'B-204', tagUid: 'ROOM-CS-204' },
      { code: 'IT', name: 'Information Technology', room: 'B-207', tagUid: 'ROOM-IT-207' },
    ];
    const divisionIds: Record<string, number> = {};
    for (const d of divDefs) {
      const info = db.prepare(
        'INSERT INTO divisions (code, name, class_id, course_id, room_code, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(d.code, d.name, classId, courseId, d.room, nowIso);
      divisionIds[d.code] = Number(info.lastInsertRowid);
    }

    // Subjects (4 per division = 12 subjects)
    const subjectDefs: Record<string, { code: string; name: string }[]> = {
      DS: [
        { code: 'DS-DSA', name: 'Data Structures' },
        { code: 'DS-STAT', name: 'Probability & Statistics' },
        { code: 'DS-PY', name: 'Python for Data Science' },
        { code: 'DS-DBMS', name: 'Database Systems' },
      ],
      CS: [
        { code: 'CS-OS', name: 'Operating Systems' },
        { code: 'CS-ADA', name: 'Algorithms & Design' },
        { code: 'CS-CN', name: 'Computer Networks' },
        { code: 'CS-DBMS', name: 'Database Management' },
      ],
      IT: [
        { code: 'IT-WEB', name: 'Web Engineering' },
        { code: 'IT-SE', name: 'Software Architecture' },
        { code: 'IT-CLD', name: 'Cloud Fundamentals' },
        { code: 'IT-SEC', name: 'Cybersecurity Basics' },
      ],
    };

    const subjectIds: Record<string, number> = {};
    for (const [divCode, list] of Object.entries(subjectDefs)) {
      for (const s of list) {
        const info = db.prepare(
          'INSERT INTO subjects (code, name, division_id, class_id, course_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(s.code, s.name, divisionIds[divCode], classId, courseId, nowIso);
        subjectIds[s.code] = Number(info.lastInsertRowid);
      }
    }

    // Admin
    const adminInfo = db.prepare(`
      INSERT INTO users (role, full_name, email, password_hash, employee_id, phone, created_at)
      VALUES ('admin', ?, ?, ?, ?, ?, ?)
    `).run('Dr. Arvind Sharma', 'admin@college.edu', adminHash, 'ADM-001', '9820011001', nowIso);
    const adminId = Number(adminInfo.lastInsertRowid);

    // 4 Teachers
    const teacherDefs = [
      { name: 'Prof. Rajesh Kulkarni', email: 'rajesh.kulkarni@college.edu', empId: 'TCH-101', tagUid: 'TCH-TAG-RAJESH', subjects: ['DS-DSA', 'DS-DBMS', 'CS-DBMS'] },
      { name: 'Dr. Sunita Deshmukh', email: 'sunita.deshmukh@college.edu', empId: 'TCH-102', tagUid: 'TCH-TAG-SUNITA', subjects: ['DS-STAT', 'CS-OS', 'CS-ADA'] },
      { name: 'Prof. Vikram Nair', email: 'vikram.nair@college.edu', empId: 'TCH-103', tagUid: 'TCH-TAG-VIKRAM', subjects: ['CS-CN', 'IT-WEB', 'IT-CLD'] },
      { name: 'Prof. Meera Joshi', email: 'meera.joshi@college.edu', empId: 'TCH-104', tagUid: 'TCH-TAG-MEERA', subjects: ['DS-PY', 'IT-SE', 'IT-SEC'] },
    ];
    const teacherIds: Record<string, number> = {};
    const subjectTeacherMap: Record<string, number> = {};

    for (const t of teacherDefs) {
      const info = db.prepare(`
        INSERT INTO users (role, full_name, email, password_hash, employee_id, nfc_tag_id, phone, created_at)
        VALUES ('teacher', ?, ?, ?, ?, ?, ?, ?)
      `).run(t.name, t.email, teacherHash, t.empId, t.tagUid, '9820022' + t.empId.slice(-3), nowIso);
      const tId = Number(info.lastInsertRowid);
      teacherIds[t.empId] = tId;

      db.prepare(`
        INSERT INTO nfc_tags (tag_uid, tag_type, label, teacher_id, active, created_at)
        VALUES (?, 'teacher', ?, ?, 1, ?)
      `).run(t.tagUid, `${t.name} Tag`, tId, nowIso);

      for (const sCode of t.subjects) {
        const divCode = sCode.split('-')[0];
        const divRoom = divDefs.find((d) => d.code === divCode)!.room;
        db.prepare(`
          INSERT INTO teacher_assignments (teacher_id, subject_id, class_id, division_id, room_code, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(tId, subjectIds[sCode], classId, divisionIds[divCode], divRoom, nowIso);
        subjectTeacherMap[sCode] = tId;
      }
    }

    // Classroom NFC tags
    for (const d of divDefs) {
      db.prepare(`
        INSERT INTO nfc_tags (tag_uid, tag_type, label, room_code, division_id, active, created_at)
        VALUES (?, 'classroom', ?, ?, ?, 1, ?)
      `).run(d.tagUid, `Room ${d.room} (${d.code})`, d.room, divisionIds[d.code], nowIso);
    }

    // 30 Students (10 per division) with realistic Indian names
    const studentRoster: Record<string, { name: string; email: string; rate: number }[]> = {
      DS: [
        { name: 'Aarav Patel', email: 'aarav.patel@college.edu', rate: 0.94 },
        { name: 'Ananya Iyer', email: 'ananya.iyer@college.edu', rate: 0.92 },
        { name: 'Rohan Verma', email: 'rohan.verma@college.edu', rate: 0.88 },
        { name: 'Priya Singh', email: 'priya.singh@college.edu', rate: 0.84 },
        { name: 'Kabir Mehta', email: 'kabir.mehta@college.edu', rate: 0.80 },
        { name: 'Diya Reddy', email: 'diya.reddy@college.edu', rate: 0.78 },
        { name: 'Siddharth Rao', email: 'siddharth.rao@college.edu', rate: 0.72 },
        { name: 'Ishita Gupta', email: 'ishita.gupta@college.edu', rate: 0.68 },
        { name: 'Arjun Malhotra', email: 'arjun.malhotra@college.edu', rate: 0.62 },
        { name: 'Sneha Chatterjee', email: 'sneha.chatterjee@college.edu', rate: 0.86 },
      ],
      CS: [
        { name: 'Vivaan Sharma', email: 'vivaan.sharma@college.edu', rate: 0.96 },
        { name: 'Kavya Nair', email: 'kavya.nair@college.edu', rate: 0.90 },
        { name: 'Aditya Kulkarni', email: 'aditya.kulkarni@college.edu', rate: 0.85 },
        { name: 'Riya Bansal', email: 'riya.bansal@college.edu', rate: 0.82 },
        { name: 'Devansh Joshi', email: 'devansh.joshi@college.edu', rate: 0.76 },
        { name: 'Meghna Kapoor', email: 'meghna.kapoor@college.edu', rate: 0.70 },
        { name: 'Harshil Desai', email: 'harshil.desai@college.edu', rate: 0.64 },
        { name: 'Tanvi Saxena', email: 'tanvi.saxena@college.edu', rate: 0.88 },
        { name: 'Nikhil Menon', email: 'nikhil.menon@college.edu', rate: 0.80 },
        { name: 'Pooja Bhat', email: 'pooja.bhat@college.edu', rate: 0.92 },
      ],
      IT: [
        { name: 'Atharva Patil', email: 'atharva.patil@college.edu', rate: 0.95 },
        { name: 'Sanya Mirza', email: 'sanya.mirza@college.edu', rate: 0.89 },
        { name: 'Karan Thakur', email: 'karan.thakur@college.edu', rate: 0.83 },
        { name: 'Neha Agarwal', email: 'neha.agarwal@college.edu', rate: 0.79 },
        { name: 'Pranav Gokhale', email: 'pranav.gokhale@college.edu', rate: 0.74 },
        { name: 'Shruti Tiwari', email: 'shruti.tiwari@college.edu', rate: 0.66 },
        { name: 'Yashwant Rao', email: 'yashwant.rao@college.edu', rate: 0.60 },
        { name: 'Mitali Shah', email: 'mitali.shah@college.edu', rate: 0.87 },
        { name: 'Omkar Jadhav', email: 'omkar.jadhav@college.edu', rate: 0.81 },
        { name: 'Aishwarya Pillai', email: 'aishwarya.pillai@college.edu', rate: 0.91 },
      ],
    };

    const studentIdsByDiv: Record<string, { id: number; name: string; roll: string; rate: number }[]> = {
      DS: [],
      CS: [],
      IT: [],
    };
    const allStudentIds: number[] = [];

    for (const divCode of ['DS', 'CS', 'IT']) {
      const roster = studentRoster[divCode];
      roster.forEach((s, idx) => {
        const roll = `${divCode}-${String(idx + 1).padStart(2, '0')}`;
        const tagId = `STU-${roll}`;
        const info = db.prepare(`
          INSERT INTO users (role, full_name, email, password_hash, roll_number, course_id, class_id, division_id, nfc_tag_id, phone, created_at)
          VALUES ('student', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          s.name,
          s.email,
          studentHash,
          roll,
          courseId,
          classId,
          divisionIds[divCode],
          tagId,
          `98300${divCode === 'DS' ? '1' : divCode === 'CS' ? '2' : '3'}${String(idx + 10)}`,
          nowIso
        );
        const stuId = Number(info.lastInsertRowid);
        studentIdsByDiv[divCode].push({ id: stuId, name: s.name, roll, rate: s.rate });
        allStudentIds.push(stuId);
      });
    }

    // Create deterministic historical closed sessions (12 per division: 3 per subject)
    const fmtDate = (daysAgo: number) => {
      const d = new Date(nowMs - daysAgo * 86400_000);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };

    let seededFlagSessionId: number | null = null;

    for (const divCode of ['DS', 'CS', 'IT']) {
      const divId = divisionIds[divCode];
      const divRoom = divDefs.find((d) => d.code === divCode)!.room;
      const divSubjects = subjectDefs[divCode];
      const divStudents = studentIdsByDiv[divCode];

      for (let sIdx = 0; sIdx < 12; sIdx++) {
        const subj = divSubjects[sIdx % divSubjects.length];
        const subjId = subjectIds[subj.code];
        const teacherId = subjectTeacherMap[subj.code];
        const daysAgo = sIdx === 11 ? 0 : 14 - sIdx;
        const sessionDate = fmtDate(daysAgo);
        const startedMs = nowMs - daysAgo * 86400_000 - 3600_000 * 2;
        const endedMs = startedMs + 900_000;
        const secret = crypto.randomBytes(16).toString('hex');

        // Make one DS session have a head-count mismatch for realistic demo visibility
        const isMismatchDemo = divCode === 'DS' && sIdx === 10;

        let approvedCount = 0;
        const recordRows: { studentId: number; status: 'present' | 'absent'; isLate: number }[] = [];

        divStudents.forEach((stu, stuIdx) => {
          // Deterministic attendance pattern closely tracking stu.rate
          const hashVal = ((sIdx * 17 + stuIdx * 31 + divCode.charCodeAt(0) * 7) % 100) / 100;
          const isPresent = hashVal < stu.rate;
          const isLate = isPresent && (sIdx + stuIdx) % 9 === 0 ? 1 : 0;
          if (isPresent) approvedCount++;
          recordRows.push({ studentId: stu.id, status: isPresent ? 'present' : 'absent', isLate });
        });

        const headCountEntered = isMismatchDemo ? Math.max(0, approvedCount - 2) : approvedCount;
        const mismatch = headCountEntered !== approvedCount ? 1 : 0;
        const mismatchDelta = headCountEntered - approvedCount;

        const sessInfo = db.prepare(`
          INSERT INTO attendance_sessions (
            teacher_id, subject_id, class_id, division_id, room_code, session_secret,
            session_date, started_at, expires_at, ended_at, status,
            head_count_entered, approved_count, count_mismatch, mismatch_delta, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'closed', ?, ?, ?, ?, ?)
        `).run(
          teacherId, subjId, classId, divId, divRoom, secret,
          sessionDate,
          new Date(startedMs).toISOString(),
          new Date(startedMs + 900_000).toISOString(),
          new Date(endedMs).toISOString(),
          headCountEntered,
          approvedCount,
          mismatch,
          mismatchDelta,
          new Date(startedMs).toISOString()
        );
        const sessionId = Number(sessInfo.lastInsertRowid);
        if (isMismatchDemo) {
          seededFlagSessionId = sessionId;
        }

        const insertRec = db.prepare(`
          INSERT INTO attendance_records (
            session_id, student_id, subject_id, division_id, record_date, status,
            source, is_late_code, marked_at, marked_by, reason, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const r of recordRows) {
          insertRec.run(
            sessionId,
            r.studentId,
            subjId,
            divId,
            sessionDate,
            r.status,
            r.status === 'present' ? 'request_approved' : 'session_close_absent',
            r.isLate,
            new Date(startedMs + 300_000).toISOString(),
            teacherId,
            null,
            new Date(endedMs).toISOString()
          );
        }

        if (mismatch) {
          db.prepare(`
            INSERT INTO audit_logs (
              actor_id, actor_role, actor_name, action, entity_type, entity_id,
              session_id, student_id, reason, metadata_json, created_at
            ) VALUES (?, 'teacher', 'Prof. Rajesh Kulkarni', 'head_count_mismatch', 'session', ?, ?, NULL, ?, ?, ?)
          `).run(
            teacherId,
            sessionId,
            sessionId,
            'Physical head count lower than approved check-ins',
            JSON.stringify({ headCountEntered, approvedCount, delta: mismatchDelta }),
            new Date(endedMs).toISOString()
          );
        }
      }
    }

    // Add realistic self-entered past lectures for a couple of students (older day so visible as self-entered)
    const threeDaysAgo = fmtDate(3);
    db.prepare(`
      INSERT INTO past_lectures (student_id, subject_id, held_count, attended_count, entry_date, note, is_undone, created_at)
      VALUES (?, ?, 10, 6, ?, 'Pre-app lectures from July', 0, ?)
    `).run(studentIdsByDiv.DS[6].id, subjectIds['DS-DSA'], threeDaysAgo, new Date(nowMs - 3 * 86400_000).toISOString());

    db.prepare(`
      INSERT INTO past_lectures (student_id, subject_id, held_count, attended_count, entry_date, note, is_undone, created_at)
      VALUES (?, ?, 8, 7, ?, 'Earlier semester baseline', 0, ?)
    `).run(studentIdsByDiv.DS[0].id, subjectIds['DS-STAT'], threeDaysAgo, new Date(nowMs - 3 * 86400_000).toISOString());

    // Add 2 proxy flags & a spot-check example so anti-proxy tools show real records
    const flaggedStudent = studentIdsByDiv.DS[8]; // Arjun Malhotra
    const flaggedStudent2 = studentIdsByDiv.IT[6]; // Yashwant Rao
    db.prepare(`
      INSERT INTO proxy_flags (student_id, session_id, raised_by, flag_type, reason, created_at)
      VALUES (?, ?, ?, 'spot_check_absent', 'Marked not present during random spot-check in Room B-201', ?)
    `).run(flaggedStudent.id, seededFlagSessionId, teacherIds['TCH-101'], new Date(nowMs - 86400_000).toISOString());

    db.prepare(`
      INSERT INTO proxy_flags (student_id, session_id, raised_by, flag_type, reason, created_at)
      VALUES (?, NULL, ?, 'code_lockout', 'Exceeded 3 invalid class code attempts in a single session', ?)
    `).run(flaggedStudent2.id, teacherIds['TCH-103'], new Date(nowMs - 2 * 86400_000).toISOString());

    if (seededFlagSessionId) {
      const scInfo = db.prepare(`
        INSERT INTO spot_checks (session_id, teacher_id, created_at) VALUES (?, ?, ?)
      `).run(seededFlagSessionId, teacherIds['TCH-101'], new Date(nowMs - 86400_000).toISOString());
      const scId = Number(scInfo.lastInsertRowid);
      const insertScItem = db.prepare(`
        INSERT INTO spot_check_items (spot_check_id, session_id, student_id, was_previously_flagged, result, checked_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      insertScItem.run(scId, seededFlagSessionId, studentIdsByDiv.DS[0].id, 0, 'here', new Date(nowMs - 86400_000).toISOString());
      insertScItem.run(scId, seededFlagSessionId, studentIdsByDiv.DS[1].id, 0, 'here', new Date(nowMs - 86400_000).toISOString());
      insertScItem.run(scId, seededFlagSessionId, studentIdsByDiv.DS[2].id, 0, 'here', new Date(nowMs - 86400_000).toISOString());
      insertScItem.run(scId, seededFlagSessionId, studentIdsByDiv.DS[4].id, 0, 'here', new Date(nowMs - 86400_000).toISOString());
      insertScItem.run(scId, seededFlagSessionId, flaggedStudent.id, 0, 'not_here', new Date(nowMs - 86400_000).toISOString());
    }

    // Seed initial audit logs
    db.prepare(`
      INSERT INTO audit_logs (
        actor_id, actor_role, actor_name, action, entity_type, entity_id,
        session_id, student_id, reason, metadata_json, created_at
      ) VALUES (?, 'teacher', 'Prof. Rajesh Kulkarni', 'spot_check_not_here', 'student', ?, ?, ?, ?, ?, ?)
    `).run(
      teacherIds['TCH-101'],
      flaggedStudent.id,
      seededFlagSessionId,
      flaggedStudent.id,
      'Student not physically present during room spot-check',
      JSON.stringify({ attendanceRemoved: true }),
      new Date(nowMs - 86400_000).toISOString()
    );

    db.prepare(`
      INSERT INTO audit_logs (
        actor_id, actor_role, actor_name, action, entity_type, entity_id,
        session_id, student_id, reason, metadata_json, created_at
      ) VALUES (?, 'admin', 'Dr. Arvind Sharma', 'system_initialized', 'settings', NULL, NULL, NULL, 'College term initialized with DS, CS, and IT divisions', ?, ?)
    `).run(
      adminId,
      JSON.stringify({ divisions: ['DS', 'CS', 'IT'], threshold: 75 }),
      nowIso
    );

    // Seed Notes (2 public, 2 private) with genuine multi-page PDFs
    const writeSamplePdf = (filename: string, title: string, subtitle: string, pages: string[][]) => {
      const buf = buildMultiPagePdf(title, subtitle, pages);
      const fullPath = path.join(uploadsDir, filename);
      fs.writeFileSync(fullPath, buf);
      return buf.length;
    };

    const pub1File = 'seed_dsa_trees_guide.pdf';
    const pub1Size = writeSamplePdf(
      pub1File,
      'Data Structures: Binary Trees & Heaps',
      'Public Study Notes  |  DS-DSA  |  Shared by Aarav Patel',
      [
        [
          '# 1. Core Tree Terminology',
          'A binary tree is a hierarchical structure where every node has at most two children.',
          'The root sits at depth 0. Leaf nodes have zero children.',
          'Height of a tree equals the length of the longest path from root to leaf.',
          'Complete binary trees fill every level left-to-right before advancing.',
          '',
          '# 2. Traversal Orders',
          'Inorder (Left, Root, Right) yields sorted order for Binary Search Trees.',
          'Preorder (Root, Left, Right) preserves structure for serialization.',
          'Postorder (Left, Right, Root) is ideal for safe deletion and expression evaluation.',
          'Level-order traversal uses a FIFO queue to visit nodes breadth-first.',
        ],
        [
          '# 3. Binary Heaps & Priority Queues',
          'In a Min-Heap, each parent key is less than or equal to its children.',
          'Array representation maps children of index i to 2i + 1 and 2i + 2.',
          'Parent index is floor((i - 1) / 2).',
          'Insertion and extract-min both run in O(log n) worst-case time.',
          'Building a heap bottom-up from an unsorted array takes O(n) linear time.',
          '',
          '# 4. Practice Questions',
          '1. Prove why building a binary heap runs in O(n) rather than O(n log n).',
          '2. Implement iterative inorder traversal using an explicit stack.',
          '3. Convert a sorted doubly linked list into a balanced BST.',
        ],
      ]
    );

    db.prepare(`
      INSERT INTO notes (owner_id, title, description, subject_id, visibility, pdf_filename, pdf_original_name, pdf_size_bytes, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'public', ?, 'DSA_Trees_and_Heaps.pdf', ?, ?, ?)
    `).run(
      studentIdsByDiv.DS[0].id,
      'Binary Trees & Heaps Revision Guide',
      'Concise exam prep covering traversals, array-based heaps, and practice problems.',
      subjectIds['DS-DSA'],
      pub1File,
      pub1Size,
      new Date(nowMs - 2 * 86400_000).toISOString(),
      new Date(nowMs - 2 * 86400_000).toISOString()
    );

    const pub2File = 'seed_os_deadlocks.pdf';
    const pub2Size = writeSamplePdf(
      pub2File,
      'Operating Systems: Deadlock Handling',
      'Public Study Notes  |  CS-OS  |  Shared by Vivaan Sharma',
      [
        [
          '# 1. Coffman Conditions',
          'Deadlock occurs if and only if four conditions hold simultaneously:',
          '- Mutual Exclusion: at least one resource is non-shareable.',
          '- Hold and Wait: a process holds a resource while waiting for another.',
          '- No Preemption: resources are released voluntarily by the holder.',
          '- Circular Wait: a closed chain of waiting processes exists.',
          '',
          '# 2. Handling Strategies',
          'Prevention breaks one of the four Coffman conditions structurally.',
          'Avoidance uses Banker Algorithm to stay in a safe resource allocation state.',
          'Detection inspects wait-for graphs periodically and recovers via rollback.',
        ],
        [
          '# 3. Banker Algorithm Quick Checklist',
          'Need[i] = Max[i] - Allocation[i].',
          'Find a process i with Need[i] <= Available.',
          'Simulate completion: Available = Available + Allocation[i].',
          'Repeat until all processes finish (safe state) or none can proceed (unsafe).',
        ],
      ]
    );

    db.prepare(`
      INSERT INTO notes (owner_id, title, description, subject_id, visibility, pdf_filename, pdf_original_name, pdf_size_bytes, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'public', ?, 'OS_Deadlock_Summary.pdf', ?, ?, ?)
    `).run(
      studentIdsByDiv.CS[0].id,
      'OS Deadlocks & Banker Algorithm',
      'Quick reference covering Coffman conditions and safe-state checks.',
      subjectIds['CS-OS'],
      pub2File,
      pub2Size,
      new Date(nowMs - 86400_000).toISOString(),
      new Date(nowMs - 86400_000).toISOString()
    );

    const priv1File = 'seed_private_ds_lab.pdf';
    const priv1Size = writeSamplePdf(
      priv1File,
      'DS Lab Study Group Solutions',
      'Private Note  |  Owner: Aarav Patel  |  Selected students only',
      [
        [
          '# Confidential Study Group Sheet',
          'This document is visible ONLY to the owner and explicitly shared classmates.',
          'Teachers and college admins cannot view or download this private PDF.',
          '',
          '# Hypothesis Testing Recap',
          'Null hypothesis H0 represents the baseline claim under test.',
          'Reject H0 when p-value is strictly less than significance level alpha.',
          'Type I error is rejecting a true H0 (probability alpha).',
          'Type II error is failing to reject a false H0 (probability beta).',
        ],
      ]
    );

    const priv1Info = db.prepare(`
      INSERT INTO notes (owner_id, title, description, subject_id, visibility, pdf_filename, pdf_original_name, pdf_size_bytes, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'private', ?, 'DS_Lab_Study_Group.pdf', ?, ?, ?)
    `).run(
      studentIdsByDiv.DS[0].id,
      'Probability Lab Group Formula Sheet',
      'Private formula sheet shared only with my DS project partners.',
      subjectIds['DS-STAT'],
      priv1File,
      priv1Size,
      nowIso,
      nowIso
    );
    const priv1Id = Number(priv1Info.lastInsertRowid);
    // Share private note with Ananya Iyer (DS-02) and Rohan Verma (DS-03)
    db.prepare('INSERT INTO note_shares (note_id, student_id) VALUES (?, ?)').run(priv1Id, studentIdsByDiv.DS[1].id);
    db.prepare('INSERT INTO note_shares (note_id, student_id) VALUES (?, ?)').run(priv1Id, studentIdsByDiv.DS[2].id);

    const priv2File = 'seed_private_it_notes.pdf';
    const priv2Size = writeSamplePdf(
      priv2File,
      'Web Security Checklist',
      'Private Note  |  Owner: Atharva Patil  |  Selected students only',
      [
        [
          '# Application Security Lab Checklist',
          '1. Parameterize every SQL query to prevent SQL injection.',
          '2. Hash passwords with bcrypt or scrypt and random per-user salt.',
          '3. Verify authorization on every API endpoint, never only in the UI.',
          '4. Validate uploaded PDFs by checking the real %PDF- magic header bytes.',
        ],
      ]
    );

    const priv2Info = db.prepare(`
      INSERT INTO notes (owner_id, title, description, subject_id, visibility, pdf_filename, pdf_original_name, pdf_size_bytes, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'private', ?, 'Web_Security_Checklist.pdf', ?, ?, ?)
    `).run(
      studentIdsByDiv.IT[0].id,
      'Personal Web Security Notes',
      'Private checklist for IT cybersecurity mini-project.',
      subjectIds['IT-SEC'],
      priv2File,
      priv2Size,
      nowIso,
      nowIso
    );
    const priv2Id = Number(priv2Info.lastInsertRowid);
    db.prepare('INSERT INTO note_shares (note_id, student_id) VALUES (?, ?)').run(priv2Id, studentIdsByDiv.DS[0].id);

    // Capture public note IDs for realistic notes-score leaderboard seed data
    const noteRows = db.prepare('SELECT id, owner_id, visibility FROM notes ORDER BY id ASC').all() as { id: number; owner_id: number; visibility: string }[];
    const pub1NoteId = noteRows[0]?.id ?? null;
    const pub2NoteId = noteRows[1]?.id ?? null;

    // Seed note_activity (uploads, share setups, daily-deduped views/downloads + helpful owner bonus)
    const insertActivity = db.prepare(`
      INSERT INTO note_activity (
        note_id, user_id, owner_id, activity_type, points, owner_bonus_points, activity_date, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const dayStr = (daysAgo: number) => fmtDate(daysAgo);

    if (pub1NoteId) {
      insertActivity.run(pub1NoteId, studentIdsByDiv.DS[0].id, studentIdsByDiv.DS[0].id, 'upload', 10, 0, dayStr(3), new Date(nowMs - 3 * 86400_000).toISOString());
      // Several DS & CS classmates view/download Aarav's DSA revision guide
      [studentIdsByDiv.DS[1], studentIdsByDiv.DS[2], studentIdsByDiv.DS[3], studentIdsByDiv.DS[4], studentIdsByDiv.DS[9], studentIdsByDiv.CS[0]].forEach((st, idx) => {
        insertActivity.run(pub1NoteId, st.id, studentIdsByDiv.DS[0].id, 'view', 3, 4, dayStr(idx % 3), new Date(nowMs - (idx % 3) * 86400_000).toISOString());
        if (idx % 2 === 0) {
          insertActivity.run(pub1NoteId, st.id, studentIdsByDiv.DS[0].id, 'download', 2, 0, dayStr(idx % 3), new Date(nowMs - (idx % 3) * 86400_000).toISOString());
        }
      });
    }
    if (pub2NoteId) {
      insertActivity.run(pub2NoteId, studentIdsByDiv.CS[0].id, studentIdsByDiv.CS[0].id, 'upload', 10, 0, dayStr(2), new Date(nowMs - 2 * 86400_000).toISOString());
      [studentIdsByDiv.CS[1], studentIdsByDiv.CS[2], studentIdsByDiv.CS[3], studentIdsByDiv.CS[7], studentIdsByDiv.DS[1]].forEach((st, idx) => {
        insertActivity.run(pub2NoteId, st.id, studentIdsByDiv.CS[0].id, 'view', 3, 4, dayStr(idx % 2), new Date(nowMs - (idx % 2) * 86400_000).toISOString());
        if (idx < 3) {
          insertActivity.run(pub2NoteId, st.id, studentIdsByDiv.CS[0].id, 'download', 2, 0, dayStr(idx % 2), new Date(nowMs - (idx % 2) * 86400_000).toISOString());
        }
      });
    }
    insertActivity.run(priv1Id, studentIdsByDiv.DS[0].id, studentIdsByDiv.DS[0].id, 'upload', 10, 0, dayStr(1), nowIso);
    insertActivity.run(priv1Id, studentIdsByDiv.DS[0].id, studentIdsByDiv.DS[0].id, 'share_setup', 2, 0, dayStr(1), nowIso);
    insertActivity.run(priv1Id, studentIdsByDiv.DS[1].id, studentIdsByDiv.DS[0].id, 'view', 3, 4, dayStr(1), nowIso);
    insertActivity.run(priv1Id, studentIdsByDiv.DS[2].id, studentIdsByDiv.DS[0].id, 'view', 3, 4, dayStr(1), nowIso);

    insertActivity.run(priv2Id, studentIdsByDiv.IT[0].id, studentIdsByDiv.IT[0].id, 'upload', 10, 0, dayStr(1), nowIso);
    insertActivity.run(priv2Id, studentIdsByDiv.IT[0].id, studentIdsByDiv.IT[0].id, 'share_setup', 2, 0, dayStr(1), nowIso);
    insertActivity.run(priv2Id, studentIdsByDiv.IT[1].id, studentIdsByDiv.IT[0].id, 'view', 3, 4, dayStr(1), nowIso);
    insertActivity.run(priv2Id, studentIdsByDiv.IT[1].id, studentIdsByDiv.IT[0].id, 'download', 2, 0, dayStr(1), nowIso);
    insertActivity.run(priv2Id, studentIdsByDiv.IT[2].id, studentIdsByDiv.IT[0].id, 'view', 3, 4, dayStr(0), nowIso);

    // Extra reading activity so multiple students rank on the Notes Score podium
    if (pub1NoteId && pub2NoteId) {
      [
        { stu: studentIdsByDiv.DS[1], note: pub2NoteId, owner: studentIdsByDiv.CS[0].id },
        { stu: studentIdsByDiv.DS[1], note: pub1NoteId, owner: studentIdsByDiv.DS[0].id },
        { stu: studentIdsByDiv.IT[1], note: pub1NoteId, owner: studentIdsByDiv.DS[0].id },
        { stu: studentIdsByDiv.IT[1], note: pub2NoteId, owner: studentIdsByDiv.CS[0].id },
        { stu: studentIdsByDiv.CS[1], note: pub1NoteId, owner: studentIdsByDiv.DS[0].id },
      ].forEach((x, idx) => {
        insertActivity.run(x.note, x.stu.id, x.owner, 'view', 3, 4, dayStr(4 + idx), new Date(nowMs - (4 + idx) * 86400_000).toISOString());
        insertActivity.run(x.note, x.stu.id, x.owner, 'download', 2, 0, dayStr(4 + idx), new Date(nowMs - (4 + idx) * 86400_000).toISOString());
      });
    }

    // Seed Meetings (Division meetings + Online meeting + Pending Student 1-on-1 request)
    const futureDate = (daysAhead: number) => {
      const d = new Date(nowMs + daysAhead * 86400_000);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };

    const m1 = db.prepare(`
      INSERT INTO meetings (
        teacher_id, division_id, subject_id, requested_by_student_id,
        title, agenda, meeting_type, mode, location_or_link,
        scheduled_date, start_time, duration_minutes, status, created_at, updated_at
      ) VALUES (?, ?, ?, NULL, ?, ?, 'division', 'in_person', ?, ?, '11:00', 45, 'scheduled', ?, ?)
    `).run(
      teacherIds['TCH-101'],
      divisionIds.DS,
      subjectIds['DS-DSA'],
      'DS Mid-Sem Project Review & Doubt Clearing',
      'Bring your mini-project ER diagram and binary tree implementation notes for quick feedback.',
      'Room B-201',
      futureDate(1),
      nowIso,
      nowIso
    );
    const m1Id = Number(m1.lastInsertRowid);
    studentIdsByDiv.DS.forEach((st, idx) => {
      db.prepare('INSERT INTO meeting_participants (meeting_id, student_id, rsvp_status, responded_at) VALUES (?, ?, ?, ?)').run(
        m1Id,
        st.id,
        idx < 5 ? 'going' : idx < 7 ? 'maybe' : 'pending',
        idx < 7 ? nowIso : null
      );
    });

    const m2 = db.prepare(`
      INSERT INTO meetings (
        teacher_id, division_id, subject_id, requested_by_student_id,
        title, agenda, meeting_type, mode, location_or_link,
        scheduled_date, start_time, duration_minutes, status, created_at, updated_at
      ) VALUES (?, ?, ?, NULL, ?, ?, 'division', 'online', ?, ?, '16:30', 30, 'scheduled', ?, ?)
    `).run(
      teacherIds['TCH-102'],
      divisionIds.CS,
      subjectIds['CS-OS'],
      'OS Deadlocks Online Revision Session',
      'Interactive walkthrough of Banker Algorithm safety checks and past exam questions.',
      'https://meet.google.com/vie-cs-os-review',
      futureDate(2),
      nowIso,
      nowIso
    );
    const m2Id = Number(m2.lastInsertRowid);
    studentIdsByDiv.CS.forEach((st, idx) => {
      db.prepare('INSERT INTO meeting_participants (meeting_id, student_id, rsvp_status, responded_at) VALUES (?, ?, ?, ?)').run(
        m2Id,
        st.id,
        idx < 4 ? 'going' : 'pending',
        idx < 4 ? nowIso : null
      );
    });

    const m3 = db.prepare(`
      INSERT INTO meetings (
        teacher_id, division_id, subject_id, requested_by_student_id,
        title, agenda, meeting_type, mode, location_or_link,
        scheduled_date, start_time, duration_minutes, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'one_on_one', 'in_person', ?, ?, '14:15', 20, 'requested', ?, ?)
    `).run(
      teacherIds['TCH-101'],
      divisionIds.DS,
      subjectIds['DS-DSA'],
      studentIdsByDiv.DS[0].id,
      '1-on-1 Graph Traversal Doubt Session',
      'Need guidance on Dijkstra vs Bellman-Ford complexity for the upcoming lab test.',
      'Faculty Cabin 3',
      futureDate(1),
      nowIso,
      nowIso
    );
    db.prepare("INSERT INTO meeting_participants (meeting_id, student_id, rsvp_status, responded_at) VALUES (?, ?, 'going', ?)").run(
      Number(m3.lastInsertRowid),
      studentIdsByDiv.DS[0].id,
      nowIso
    );

    const m4 = db.prepare(`
      INSERT INTO meetings (
        teacher_id, division_id, subject_id, requested_by_student_id,
        title, agenda, meeting_type, mode, location_or_link,
        scheduled_date, start_time, duration_minutes, status, created_at, updated_at
      ) VALUES (?, ?, ?, NULL, ?, ?, 'division', 'online', ?, ?, '10:00', 40, 'scheduled', ?, ?)
    `).run(
      teacherIds['TCH-103'],
      divisionIds.IT,
      subjectIds['IT-WEB'],
      'IT Web Engineering Capstone Sync',
      'Review REST API design checklist and deployment readiness.',
      'https://meet.google.com/vie-it-web-sync',
      futureDate(3),
      nowIso,
      nowIso
    );
    const m4Id = Number(m4.lastInsertRowid);
    studentIdsByDiv.IT.forEach((st, idx) => {
      db.prepare('INSERT INTO meeting_participants (meeting_id, student_id, rsvp_status, responded_at) VALUES (?, ?, ?, ?)').run(
        m4Id,
        st.id,
        idx < 3 ? 'going' : 'pending',
        idx < 3 ? nowIso : null
      );
    });

    // Seed Online Tests / Quizzes (both single-choice MCQ & multiple-select MSQ)
    const insQuiz = db.prepare(`
      INSERT INTO quizzes (
        teacher_id, subject_id, division_id, title, description,
        duration_minutes, status, show_answers_after_submit, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);
    const insQ = db.prepare(`
      INSERT INTO quiz_questions (
        quiz_id, question_type, prompt, options_json, correct_indices_json, marks, sort_order, explanation
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const q1Info = insQuiz.run(
      teacherIds['TCH-101'],
      subjectIds['DS-DSA'],
      divisionIds.DS,
      'Trees & Heaps Quick Test',
      'Includes single-choice MCQs and multiple-select questions covering traversals, heaps, and complexity.',
      10,
      'published',
      new Date(nowMs - 86400_000).toISOString(),
      new Date(nowMs - 86400_000).toISOString()
    );
    const q1Id = Number(q1Info.lastInsertRowid);
    const q1Q1 = Number(insQ.run(
      q1Id,
      'single',
      'Which traversal of a Binary Search Tree (BST) always produces keys in sorted ascending order?',
      JSON.stringify(['Preorder (Root, Left, Right)', 'Inorder (Left, Root, Right)', 'Postorder (Left, Right, Root)', 'Level-order (BFS)']),
      JSON.stringify([1]),
      2,
      0,
      'Inorder traversal visits left subtree, then root, then right subtree, yielding sorted keys in a BST.'
    ).lastInsertRowid);
    const q1Q2 = Number(insQ.run(
      q1Id,
      'multiple',
      'Select ALL statements that are TRUE about a Binary Min-Heap stored in a 0-indexed array.',
      JSON.stringify([
        'Parent of node i is at floor((i - 1) / 2)',
        'The minimum element is always at index 0',
        'Building a heap bottom-up takes O(n log n) worst-case time',
        'Extract-min runs in O(log n) worst-case time',
      ]),
      JSON.stringify([0, 1, 3]),
      3,
      1,
      'Bottom-up heap construction runs in O(n) linear time, not O(n log n). All other statements are true.'
    ).lastInsertRowid);
    const q1Q3 = Number(insQ.run(
      q1Id,
      'single',
      'Which data structure is primarily used for Level-Order Traversal of a binary tree?',
      JSON.stringify(['Stack (LIFO)', 'Queue (FIFO)', 'Hash Map', 'Disjoint Set Union']),
      JSON.stringify([1]),
      2,
      2,
      'A FIFO queue visits nodes level by level.'
    ).lastInsertRowid);
    const q1Q4 = Number(insQ.run(
      q1Id,
      'multiple',
      'Which operations on a balanced AVL tree have O(log n) worst-case time complexity? (Select all that apply)',
      JSON.stringify(['Search', 'Insertion', 'Deletion', 'Printing all n nodes']),
      JSON.stringify([0, 1, 2]),
      3,
      3,
      'Printing all n nodes requires O(n) time; search, insert, and delete are O(log n).'
    ).lastInsertRowid);

    // Pre-seed attempts for DS classmates (leaving Aarav DS-01 free to take the test right away!)
    [
      { stu: studentIdsByDiv.DS[1], ans: { [q1Q1]: [1], [q1Q2]: [0, 1, 3], [q1Q3]: [1], [q1Q4]: [0, 1, 2] }, score: 10, correct: 4, secs: 215 },
      { stu: studentIdsByDiv.DS[2], ans: { [q1Q1]: [1], [q1Q2]: [0, 1], [q1Q3]: [1], [q1Q4]: [0, 1, 2] }, score: 7, correct: 3, secs: 290 },
      { stu: studentIdsByDiv.DS[3], ans: { [q1Q1]: [1], [q1Q2]: [0, 1, 3], [q1Q3]: [0], [q1Q4]: [0, 1, 2] }, score: 8, correct: 3, secs: 340 },
      { stu: studentIdsByDiv.DS[4], ans: { [q1Q1]: [2], [q1Q2]: [0, 1], [q1Q3]: [1], [q1Q4]: [0, 1] }, score: 2, correct: 1, secs: 410 },
    ].forEach((a) => {
      db.prepare(`
        INSERT INTO quiz_attempts (
          quiz_id, student_id, answers_json, score, max_score, percentage,
          correct_count, total_questions, started_at, submitted_at, duration_seconds
        ) VALUES (?, ?, ?, ?, 10, ?, ?, 4, ?, ?, ?)
      `).run(
        q1Id,
        a.stu.id,
        JSON.stringify(a.ans),
        a.score,
        (a.score / 10) * 100,
        a.correct,
        new Date(nowMs - 3600_000).toISOString(),
        new Date(nowMs - 3200_000).toISOString(),
        a.secs
      );
    });

    const q2Info = insQuiz.run(
      teacherIds['TCH-102'],
      subjectIds['CS-OS'],
      divisionIds.CS,
      'Deadlocks & Scheduling Check',
      'Test your understanding of Coffman conditions, Banker Algorithm, and CPU scheduling.',
      12,
      'published',
      new Date(nowMs - 86400_000).toISOString(),
      new Date(nowMs - 86400_000).toISOString()
    );
    const q2Id = Number(q2Info.lastInsertRowid);
    insQ.run(
      q2Id,
      'multiple',
      'Select ALL four Coffman conditions required simultaneously for deadlock.',
      JSON.stringify(['Mutual Exclusion', 'Hold and Wait', 'Preemption', 'No Preemption', 'Circular Wait']),
      JSON.stringify([0, 1, 3, 4]),
      4,
      0,
      'Deadlock requires Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait.'
    );
    insQ.run(
      q2Id,
      'single',
      'In Banker’s Algorithm, how is Need[i] calculated?',
      JSON.stringify(['Max[i] + Allocation[i]', 'Max[i] - Allocation[i]', 'Available - Allocation[i]', 'Allocation[i] - Max[i]']),
      JSON.stringify([1]),
      2,
      1,
      'Need[i] equals Max[i] minus Allocation[i].'
    );

    const q3Info = insQuiz.run(
      teacherIds['TCH-101'],
      subjectIds['DS-DBMS'],
      divisionIds.DS,
      'SQL Joins & Normalization (Draft)',
      'Draft assessment covering 1NF, 2NF, 3NF, BCNF, and outer joins.',
      15,
      'draft',
      nowIso,
      nowIso
    );
    insQ.run(
      Number(q3Info.lastInsertRowid),
      'single',
      'Which normal form eliminates transitive functional dependencies?',
      JSON.stringify(['1NF', '2NF', '3NF', 'Unnormalized']),
      JSON.stringify([2]),
      2,
      0,
      '3NF removes transitive dependencies on non-prime attributes.'
    );
  });

  runSeed();

  return {
    seeded: true,
    adminEmail: 'admin@college.edu',
    teacherEmail: 'rajesh.kulkarni@college.edu',
    studentEmail: 'aarav.patel@college.edu',
    divisionsCount: 3,
    studentsCount: 30,
    teachersCount: 4,
  };
}

// Allow running directly via `npm run seed` / `tsx database/seed.ts`
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve('database/seed.ts');
if (isDirectRun) {
  const force = process.argv.includes('--force');
  const db = openDatabase(defaultConfig.dbPath);
  const result = seedDatabase(db, defaultConfig.uploadsDir, { force });
  console.log(
    result.seeded
      ? `Seeded Unknown Attendance database (${result.divisionsCount} divisions, ${result.teachersCount} teachers, ${result.studentsCount} students).`
      : `Database already seeded (${result.studentsCount} students found). Pass --force to reset.`
  );
  console.log(`Demo logins:\n  Admin:   ${result.adminEmail} / Admin@123\n  Teacher: ${result.teacherEmail} / Teacher@123\n  Student: ${result.studentEmail} / Student@123`);
  db.close();
}
