import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { createApiApp } from '../backend/app.ts';
import { computeAttendanceSummary } from '../backend/services/attendanceMath.ts';
import { buildMultiPagePdf } from '../backend/services/pdfSample.ts';

async function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ua-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const uploadsDir = path.join(tmpDir, 'uploads');

  let fakeNowMs = new Date('2026-12-18T09:00:00.000Z').getTime();
  const clock = () => fakeNowMs;
  const advanceMs = (ms: number) => {
    fakeNowMs += ms;
  };
  const getNowMs = () => fakeNowMs;

  const { app, ctx } = createApiApp({
    config: { dbPath, uploadsDir, jwtSecret: 'test-secret-key-for-automated-suite' },
    autoSeed: true,
    clock,
  });

  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  async function req(urlPath: string, opts: RequestInit = {}, token?: string) {
    const headers = new Headers(opts.headers || {});
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const isForm = opts.body instanceof FormData;
    if (!isForm && opts.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const res = await fetch(`${baseUrl}${urlPath}`, { ...opts, headers });
    const ct = res.headers.get('content-type') || '';
    const body = ct.includes('application/json') ? await res.json() : await res.arrayBuffer();
    return { status: res.status, headers: res.headers, body };
  }

  async function login(email: string, password: string) {
    const r = await req('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    assert.equal(r.status, 200, `Login failed for ${email}`);
    return r.body as { token: string; user: any };
  }

  return {
    ctx,
    tmpDir,
    server,
    req,
    login,
    advanceMs,
    getNowMs,
    cleanup: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      ctx.db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

describe('Unknown Attendance full-stack verification', () => {
  let env: Awaited<ReturnType<typeof startTestServer>>;
  let adminToken: string;
  let teacher1Token: string; // Rajesh Kulkarni (DS-DSA)
  let teacher2Token: string; // Sunita Deshmukh (CS-OS)
  let teacher1Id: number;
  let student1Token: string; // Aarav Patel (DS-01)
  let student2Token: string; // Ananya Iyer (DS-02)
  let student3Token: string; // Rohan Verma (DS-03)
  let student1Id: number;
  let student2Id: number;
  let student3Id: number;
  let dsDsaAssignment: any;

  before(async () => {
    env = await startTestServer();
    const admin = await env.login('admin@college.edu', 'Admin@123');
    const t1 = await env.login('rajesh.kulkarni@college.edu', 'Teacher@123');
    const t2 = await env.login('sunita.deshmukh@college.edu', 'Teacher@123');
    const s1 = await env.login('aarav.patel@college.edu', 'Student@123');
    const s2 = await env.login('ananya.iyer@college.edu', 'Student@123');
    const s3 = await env.login('rohan.verma@college.edu', 'Student@123');

    adminToken = admin.token;
    teacher1Token = t1.token;
    teacher2Token = t2.token;
    teacher1Id = t1.user.id;
    student1Token = s1.token;
    student2Token = s2.token;
    student3Token = s3.token;
    student1Id = s1.user.id;
    student2Id = s2.user.id;
    student3Id = s3.user.id;

    const dash = (await env.req('/api/teacher/dashboard', {}, teacher1Token)).body as any;
    dsDsaAssignment = dash.assignments.find((a: any) => a.subjectCode === 'DS-DSA');
    assert.ok(dsDsaAssignment);
  });

  after(async () => {
    await env.cleanup();
  });

  it('computes exact integer skip and attend-in-a-row math for 75%', () => {
    const safe = computeAttendanceSummary(18, 15, 75);
    assert.equal(safe.belowThreshold, false);
    assert.equal(safe.canSkip, 2);
    assert.equal(safe.mustAttend, 0);

    const exact = computeAttendanceSummary(20, 15, 75);
    assert.equal(exact.belowThreshold, false);
    assert.equal(exact.canSkip, 0);

    const low = computeAttendanceSummary(10, 6, 75);
    assert.equal(low.belowThreshold, true);
    assert.equal(low.mustAttend, 6);
    assert.equal(low.canSkip, 0);
  });

  it('enforces role-based access control across student, teacher, and admin endpoints', async () => {
    assert.equal((await env.req('/api/teacher/dashboard', {}, student1Token)).status, 403);
    assert.equal((await env.req('/api/admin/dashboard', {}, student1Token)).status, 403);
    assert.equal((await env.req('/api/admin/dashboard', {}, teacher1Token)).status, 403);
    assert.equal((await env.req('/api/student/dashboard')).status, 401);
  });

  it('handles student registration with unique roll number per division', async () => {
    const opts = (await env.req('/api/auth/options')).body as any;
    const dsDiv = opts.divisions.find((d: any) => d.code === 'DS');

    const dup = await env.req('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Duplicate Roll',
        email: 'dup@college.edu',
        password: 'Password@123',
        rollNumber: 'DS-01',
        courseId: dsDiv.courseId,
        classId: dsDiv.classId,
        divisionId: dsDiv.id,
      }),
    });
    assert.equal(dup.status, 409);

    const ok = await env.req('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Tanmay Deshpande',
        email: 'tanmay.d@college.edu',
        password: 'Password@123',
        rollNumber: 'DS-99',
        courseId: dsDiv.courseId,
        classId: dsDiv.classId,
        divisionId: dsDiv.id,
      }),
    });
    assert.equal(ok.status, 201);
  });

  it('retires 4-digit code flow and enforces code-free Tap Pass, Tap Machine scan/undo, anti-proxy device lock, spot-check, head count mismatch, and corrections', async () => {
    // Legacy 4-digit code endpoint MUST return 410 Gone
    const legacy = await env.req('/api/student/attendance-request', {
      method: 'POST',
      body: JSON.stringify({ code: '1234' }),
    }, student1Token);
    assert.equal(legacy.status, 410);

    // Start tap session
    const startRes = await env.req('/api/teacher/sessions', {
      method: 'POST',
      body: JSON.stringify({ subjectId: dsDsaAssignment.subjectId, divisionId: dsDsaAssignment.divisionId, durationMinutes: 15 }),
    }, teacher1Token);
    assert.equal(startRes.status, 201);
    const sessionId = (startRes.body as any).id;

    // Teacher 2 CANNOT access or close Teacher 1's session
    assert.equal((await env.req(`/api/teacher/sessions/${sessionId}/live`, {}, teacher2Token)).status, 403);
    assert.equal((await env.req(`/api/teacher/sessions/${sessionId}/close`, {
      method: 'POST',
      body: JSON.stringify({ headCount: 0 }),
    }, teacher2Token)).status, 403);

    // Check NFC classroom tag resolution
    const nfcRes = await env.req('/api/nfc/resolve?tag=ROOM-DS-201');
    assert.equal(nfcRes.status, 200);
    assert.equal((nfcRes.body as any).activeSession.id, sessionId);

    // Student 1 fetches rotating signed Tap Pass (UA1.<id>.<slot>.<hmac>)
    const passRes = await env.req('/api/student/tap-pass', {}, student1Token);
    assert.equal(passRes.status, 200);
    const s1TokenStr: string = (passRes.body as any).pass.token;
    assert.ok(s1TokenStr.startsWith('UA1.'));

    // Teacher Tap Machine scans student 1's live pass -> marked present immediately
    const scan1 = await env.req(`/api/teacher/sessions/${sessionId}/tap-scan`, {
      method: 'POST',
      body: JSON.stringify({ passToken: s1TokenStr, method: 'nfc_tap' }),
    }, teacher1Token);
    assert.equal(scan1.status, 201);
    assert.equal((scan1.body as any).student.id, student1Id);

    // Duplicate tap scan rejected
    const dupScan = await env.req(`/api/teacher/sessions/${sessionId}/tap-scan`, {
      method: 'POST',
      body: JSON.stringify({ passToken: s1TokenStr, method: 'nfc_tap' }),
    }, teacher1Token);
    assert.equal(dupScan.status, 409);

    // Undo student 1's tap cleanly
    const undoTap = await env.req(`/api/teacher/sessions/${sessionId}/tap-checkins/${student1Id}`, {
      method: 'DELETE',
    }, teacher1Token);
    assert.equal(undoTap.status, 200);

    // Advance faked clock by 60s -> original rotating pass token is expired
    env.advanceMs(60_000);
    const expiredScan = await env.req(`/api/teacher/sessions/${sessionId}/tap-scan`, {
      method: 'POST',
      body: JSON.stringify({ passToken: s1TokenStr, method: 'nfc_tap' }),
    }, teacher1Token);
    assert.equal(expiredScan.status, 400);

    // Re-fetch fresh pass token for student 1 & scan cleanly
    const freshPass = (await env.req('/api/student/tap-pass', {}, student1Token)).body as any;
    const scanFresh = await env.req(`/api/teacher/sessions/${sessionId}/tap-scan`, {
      method: 'POST',
      body: JSON.stringify({ passToken: freshPass.pass.token, method: 'teacher_pass_scan' }),
    }, teacher1Token);
    assert.equal(scanFresh.status, 201);

    // Student 2 taps in via Bluetooth with device fingerprint
    const stu2Tap = await env.req('/api/student/tap-checkin', {
      method: 'POST',
      body: JSON.stringify({ sessionId, method: 'bluetooth_tap', deviceFingerprint: 'dev-phone-alpha-01' }),
    }, student2Token);
    assert.equal(stu2Tap.status, 201);
    assert.equal((stu2Tap.body as any).status, 'present');

    // Anti-proxy: Student 3 tries to use the SAME device fingerprint in the same session -> blocked (403) + proxy flag
    const proxyAttempt = await env.req('/api/student/tap-checkin', {
      method: 'POST',
      body: JSON.stringify({ sessionId, method: 'bluetooth_tap', deviceFingerprint: 'dev-phone-alpha-01' }),
    }, student3Token);
    assert.equal(proxyAttempt.status, 403);

    const stu3Dash = (await env.req('/api/student/dashboard', {}, student3Token)).body as any;
    assert.ok(stu3Dash.flags.length >= 1);

    // Manual extra mark student1 present AGAIN must not double-count
    await env.req(`/api/teacher/sessions/${sessionId}/manual-mark`, {
      method: 'POST',
      body: JSON.stringify({ studentId: student1Id, status: 'present' }),
    }, teacher1Token);
    const recCount = env.ctx.db.prepare(
      'SELECT COUNT(*) AS cnt FROM attendance_records WHERE session_id = ? AND student_id = ?'
    ).get(sessionId, student1Id) as { cnt: number };
    assert.equal(recCount.cnt, 1);

    // Random spot-check & mark student2 not_here -> removes attendance + adds proxy flag
    const spotRes = await env.req(`/api/teacher/sessions/${sessionId}/spot-check`, { method: 'POST' }, teacher1Token);
    assert.equal(spotRes.status, 201);
    const spotData = spotRes.body as any;
    const pickedStudent2 = spotData.items.find((i: any) => i.studentId === student2Id);
    assert.ok(pickedStudent2);

    const markNotHere = await env.req(`/api/teacher/sessions/${sessionId}/spot-check/${spotData.id}/mark`, {
      method: 'POST',
      body: JSON.stringify({ studentId: student2Id, result: 'not_here' }),
    }, teacher1Token);
    assert.equal(markNotHere.status, 200);

    const stu2Rec = env.ctx.db.prepare(
      'SELECT status, source FROM attendance_records WHERE session_id = ? AND student_id = ?'
    ).get(sessionId, student2Id) as { status: string; source: string };
    assert.equal(stu2Rec.status, 'absent');
    assert.equal(stu2Rec.source, 'spot_check_removed');

    // Close class with head count = 5 (approved count is 1 -> mismatch recorded!)
    const closeRes = await env.req(`/api/teacher/sessions/${sessionId}/close`, {
      method: 'POST',
      body: JSON.stringify({ headCount: 5, note: 'Testing mismatch recording' }),
    }, teacher1Token);
    assert.equal(closeRes.status, 200);
    assert.equal((closeRes.body as any).countMismatch, true);
    assert.equal((closeRes.body as any).approvedCount, 1);
    assert.equal((closeRes.body as any).mismatchDelta, 4);

    // Admin correction without mandatory reason MUST fail
    const badAdminCorr = await env.req(`/api/admin/attendance/sessions/${sessionId}/correct`, {
      method: 'POST',
      body: JSON.stringify({ studentId: student2Id, status: 'present', reason: '' }),
    }, adminToken);
    assert.equal(badAdminCorr.status, 400);

    // Admin correction with mandatory reason succeeds and writes audit log
    const okAdminCorr = await env.req(`/api/admin/attendance/sessions/${sessionId}/correct`, {
      method: 'POST',
      body: JSON.stringify({ studentId: student2Id, status: 'present', reason: 'Verified lab duty slip' }),
    }, adminToken);
    assert.equal(okAdminCorr.status, 200);

    const auditLogs = (await env.req('/api/admin/audit-logs?limit=80', {}, adminToken)).body as any;
    assert.ok(auditLogs.logs.some((l: any) => l.action === 'admin_attendance_corrected'));
    assert.ok(auditLogs.logs.some((l: any) => l.action === 'head_count_mismatch'));
    assert.ok(auditLogs.logs.some((l: any) => l.action === 'spot_check_not_here'));
    assert.ok(auditLogs.logs.some((l: any) => l.action === 'tap_proxy_device_blocked'));
    assert.ok(auditLogs.logs.some((l: any) => l.action === 'tap_checkin_undone'));
  });

  it('supports teacher-student meetings: schedule division meeting, RSVP, 1-on-1 request, and accept', async () => {
    // Teacher schedules division meeting
    const createRes = await env.req('/api/meetings', {
      method: 'POST',
      body: JSON.stringify({
        title: 'DSA Viva Prep',
        agenda: 'Bring graph traversal notes.',
        meetingType: 'division',
        mode: 'online',
        locationOrLink: 'https://meet.example.com/dsa-viva',
        scheduledDate: '2026-12-22',
        startTime: '15:00',
        durationMinutes: 45,
        divisionId: dsDsaAssignment.divisionId,
        subjectId: dsDsaAssignment.subjectId,
      }),
    }, teacher1Token);
    assert.equal(createRes.status, 201);
    const meetingId = (createRes.body as any).id;

    // Student sees it and RSVPs going
    const stuList = (await env.req('/api/meetings', {}, student1Token)).body as any;
    assert.ok(stuList.meetings.some((m: any) => m.id === meetingId));

    const rsvp = await env.req(`/api/meetings/${meetingId}/respond`, {
      method: 'POST',
      body: JSON.stringify({ action: 'rsvp_going' }),
    }, student1Token);
    assert.equal(rsvp.status, 200);
    assert.equal((rsvp.body as any).rsvpStatus, 'going');

    // Student requests 1-on-1 with teacher 1
    const req1on1 = await env.req('/api/meetings', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Project Doubt Sync',
        agenda: 'Help with heap priority queue bug.',
        mode: 'in_person',
        locationOrLink: 'Cabin 204',
        scheduledDate: '2026-12-23',
        startTime: '11:30',
        durationMinutes: 20,
        teacherId: teacher1Id,
      }),
    }, student1Token);
    assert.equal(req1on1.status, 201);
    assert.equal((req1on1.body as any).status, 'requested');
    const oneOnOneId = (req1on1.body as any).id;

    // Teacher accepts the request
    const accept = await env.req(`/api/meetings/${oneOnOneId}/respond`, {
      method: 'POST',
      body: JSON.stringify({ action: 'accept', note: 'See you at 11:30 AM.' }),
    }, teacher1Token);
    assert.equal(accept.status, 200);
    assert.equal((accept.body as any).status, 'scheduled');
  });

  it('tracks Notes Score leaderboard points with daily deduplication for views and downloads', async () => {
    const beforeBoard = (await env.req('/api/notes/leaderboard?scope=division', {}, student1Token)).body as any;
    const beforeS1 = beforeBoard.entries.find((e: any) => e.studentId === student1Id)?.totalScore || 0;
    const beforeS2 = beforeBoard.entries.find((e: any) => e.studentId === student2Id)?.totalScore || 0;

    // Student 1 uploads a public PDF (+10 points)
    const pdfBuf = buildMultiPagePdf('Heaps Study Sheet', 'Notes score test', [['# Heaps', 'Min-heap insert O(log n).']]);
    const form = new FormData();
    form.append('title', 'Heaps Quick Revision');
    form.append('description', 'Public revision notes for scoring test');
    form.append('visibility', 'public');
    form.append('pdf', new Blob([new Uint8Array(pdfBuf)], { type: 'application/pdf' }), 'heaps.pdf');
    const up = await env.req('/api/notes', { method: 'POST', body: form }, student1Token);
    assert.equal(up.status, 201);
    const noteId = (up.body as any).id;

    // Student 2 views it (+3 to student 2, +4 helpful bonus to student 1)
    assert.equal((await env.req(`/api/notes/${noteId}/pdf`, {}, student2Token)).status, 200);
    // Viewing a second time same day should NOT award duplicate points
    assert.equal((await env.req(`/api/notes/${noteId}/pdf`, {}, student2Token)).status, 200);
    // Student 2 downloads it (+2 to student 2)
    assert.equal((await env.req(`/api/notes/${noteId}/pdf?download=1`, {}, student2Token)).status, 200);

    const afterBoard = (await env.req('/api/notes/leaderboard?scope=division', {}, student1Token)).body as any;
    const afterS1 = afterBoard.entries.find((e: any) => e.studentId === student1Id)?.totalScore || 0;
    const afterS2 = afterBoard.entries.find((e: any) => e.studentId === student2Id)?.totalScore || 0;

    assert.equal(afterS1 - beforeS1, 14); // +10 upload + 4 owner bonus
    assert.equal(afterS2 - beforeS2, 5);  // +3 view + 2 download
  });

  it('supports online tests (MCQ single & MSQ multiple) with hidden answers before submit, exact grading, duplicate block, and CSV export', async () => {
    // Teacher creates a published test with 1 single-choice MCQ (2 marks) and 1 multiple-select MSQ (4 marks)
    const created = await env.req('/api/quizzes', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Unit Test: Trees & Graphs',
        description: 'Automated test quiz',
        subjectId: dsDsaAssignment.subjectId,
        divisionId: dsDsaAssignment.divisionId,
        durationMinutes: 10,
        publishNow: true,
        showAnswersAfterSubmit: true,
        questions: [
          {
            questionType: 'single',
            prompt: 'Worst-case search time in a balanced BST?',
            options: ['O(1)', 'O(log n)', 'O(n^2)'],
            correctIndices: [1],
            marks: 2,
            explanation: 'Height is O(log n).',
          },
          {
            questionType: 'multiple',
            prompt: 'Select ALL graph traversal algorithms.',
            options: ['BFS', 'DFS', 'Bubble Sort', 'Kruskal MST'],
            correctIndices: [0, 1],
            marks: 4,
            explanation: 'BFS and DFS traverse all reachable vertices.',
          },
        ],
      }),
    }, teacher1Token);
    assert.equal(created.status, 201);
    const quizId = (created.body as any).id;

    // Student fetches test before submitting -> correctIndices and explanation MUST NOT be leaked
    const preView = (await env.req(`/api/quizzes/${quizId}`, {}, student1Token)).body as any;
    assert.equal(preView.questions.length, 2);
    for (const q of preView.questions) {
      assert.equal(q.correctIndices, undefined);
      assert.equal(q.explanation, undefined);
    }

    const q1 = preView.questions[0];
    const q2 = preView.questions[1];

    // Student submits Q1 right (2 marks) and Q2 exact match (4 marks) -> 6/6 (100%)
    const submitRes = await env.req(`/api/quizzes/${quizId}/submit`, {
      method: 'POST',
      body: JSON.stringify({
        answers: {
          [String(q1.id)]: [1],
          [String(q2.id)]: [1, 0], // order-independent check
        },
        durationSeconds: 95,
      }),
    }, student1Token);
    assert.equal(submitRes.status, 201);
    assert.equal((submitRes.body as any).score, 6);
    assert.equal((submitRes.body as any).maxScore, 6);
    assert.equal((submitRes.body as any).percentage, 100);

    // Duplicate submission blocked (409)
    const dupSub = await env.req(`/api/quizzes/${quizId}/submit`, {
      method: 'POST',
      body: JSON.stringify({ answers: { [String(q1.id)]: [1] } }),
    }, student1Token);
    assert.equal(dupSub.status, 409);

    // After submission, student CAN view answers and explanations
    const postView = (await env.req(`/api/quizzes/${quizId}`, {}, student1Token)).body as any;
    assert.deepEqual(postView.questions[0].correctIndices, [1]);
    assert.equal(postView.questions[0].explanation, 'Height is O(log n).');

    // Student 2 gets partial MSQ answer wrong (exact match required) -> only Q1 marks (2/6)
    const sub2 = await env.req(`/api/quizzes/${quizId}/submit`, {
      method: 'POST',
      body: JSON.stringify({
        answers: {
          [String(q1.id)]: [1],
          [String(q2.id)]: [0],
        },
        durationSeconds: 120,
      }),
    }, student2Token);
    assert.equal(sub2.status, 201);
    assert.equal((sub2.body as any).score, 2);
    assert.equal((sub2.body as any).correctCount, 1);

    // Teacher exports results CSV
    const csvRes = await env.req(`/api/quizzes/${quizId}/results/csv`, {}, teacher1Token);
    assert.equal(csvRes.status, 200);
    const csvText = Buffer.from(csvRes.body as ArrayBuffer).toString('utf-8');
    assert.ok(csvText.includes('Roll Number,Student Name,Score'));
    assert.ok(csvText.includes('Aarav Patel'));
  });

  it('enforces self-entered past lectures same-day undo rule', async () => {
    const dash = (await env.req('/api/student/dashboard', {}, student1Token)).body as any;
    const subjId = dash.stats.subjects[0].subjectId;

    const addRes = await env.req('/api/student/past-lectures', {
      method: 'POST',
      body: JSON.stringify({ subjectId: subjId, heldCount: 10, attendedCount: 6, note: 'July lectures' }),
    }, student1Token);
    assert.equal(addRes.status, 201);
    const id = (addRes.body as any).id;

    const undoOk = await env.req(`/api/student/past-lectures/${id}`, { method: 'DELETE' }, student1Token);
    assert.equal(undoOk.status, 200);

    const addRes2 = await env.req('/api/student/past-lectures', {
      method: 'POST',
      body: JSON.stringify({ subjectId: subjId, heldCount: 5, attendedCount: 4 }),
    }, student1Token);
    const id2 = (addRes2.body as any).id;
    env.advanceMs(2 * 86400_000);
    const undoLate = await env.req(`/api/student/past-lectures/${id2}`, { method: 'DELETE' }, student1Token);
    assert.equal(undoLate.status, 403);
  });

  it('enforces private-note isolation (blocked for teachers, admin, and unselected students) and validates real PDF header', async () => {
    const badForm = new FormData();
    badForm.append('title', 'Fake PDF');
    badForm.append('visibility', 'public');
    badForm.append('pdf', new Blob(['NOT_A_PDF_FILE'], { type: 'application/pdf' }), 'fake.pdf');
    const badUpload = await env.req('/api/notes', { method: 'POST', body: badForm }, student1Token);
    assert.equal(badUpload.status, 400);

    const pdfBuf = buildMultiPagePdf('Secret Group Notes', 'Owner only + selected student', [
      ['# Page 1', 'Confidential study notes for unit test.'],
      ['# Page 2', 'Second page verification.'],
    ]);
    const okForm = new FormData();
    okForm.append('title', 'Private Unit Test PDF');
    okForm.append('description', 'Should stay hidden from teachers, admin, and student3');
    okForm.append('visibility', 'private');
    okForm.append('sharedStudentIds', JSON.stringify([student2Id]));
    okForm.append('pdf', new Blob([new Uint8Array(pdfBuf)], { type: 'application/pdf' }), 'secret.pdf');

    const okUpload = await env.req('/api/notes', { method: 'POST', body: okForm }, student1Token);
    assert.equal(okUpload.status, 201);
    const noteId = (okUpload.body as any).id;

    assert.equal((await env.req(`/api/notes/${noteId}`, {}, student1Token)).status, 200);
    assert.equal((await env.req(`/api/notes/${noteId}/pdf`, {}, student1Token)).status, 200);
    assert.equal((await env.req(`/api/notes/${noteId}`, {}, student2Token)).status, 200);
    const pdfRes = await env.req(`/api/notes/${noteId}/pdf`, {}, student2Token);
    assert.equal(pdfRes.status, 200);
    const pdfBytes = Buffer.from(pdfRes.body as ArrayBuffer);
    assert.equal(pdfBytes.subarray(0, 5).toString('ascii'), '%PDF-');

    assert.equal((await env.req(`/api/notes/${noteId}`, {}, student3Token)).status, 403);
    assert.equal((await env.req(`/api/notes/${noteId}/pdf`, {}, student3Token)).status, 403);

    assert.equal((await env.req(`/api/notes/${noteId}`, {}, teacher1Token)).status, 403);
    assert.equal((await env.req(`/api/notes/${noteId}/pdf`, {}, teacher1Token)).status, 403);
    const teacherNotes = (await env.req('/api/notes?filter=all', {}, teacher1Token)).body as any;
    assert.equal(teacherNotes.notes.some((n: any) => n.id === noteId), false);

    assert.equal((await env.req(`/api/notes/${noteId}`, {}, adminToken)).status, 403);
    assert.equal((await env.req(`/api/notes/${noteId}/pdf`, {}, adminToken)).status, 403);
    const adminNotes = (await env.req('/api/notes?filter=all', {}, adminToken)).body as any;
    assert.equal(adminNotes.notes.some((n: any) => n.id === noteId), false);
  });
});
