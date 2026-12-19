import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { createApiApp } from '../backend/app.ts';
import { computeAttendanceSummary, generateRotatingCode, getCodeSlot } from '../backend/services/attendanceMath.ts';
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
  let student1Token: string; // Aarav Patel (DS-01)
  let student2Token: string; // Ananya Iyer (DS-02)
  let student3Token: string; // Rohan Verma (DS-03)
  let student1Id: number;
  let student2Id: number;
  let student3Id: number;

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
    student1Token = s1.token;
    student2Token = s2.token;
    student3Token = s3.token;
    student1Id = s1.user.id;
    student2Id = s2.user.id;
    student3Id = s3.user.id;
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
    // Student cannot call teacher or admin endpoints
    assert.equal((await env.req('/api/teacher/dashboard', {}, student1Token)).status, 403);
    assert.equal((await env.req('/api/admin/dashboard', {}, student1Token)).status, 403);

    // Teacher cannot call admin endpoints
    assert.equal((await env.req('/api/admin/dashboard', {}, teacher1Token)).status, 403);

    // Unauthenticated rejected
    assert.equal((await env.req('/api/student/dashboard')).status, 401);
  });

  it('handles student registration with unique roll number per division', async () => {
    const opts = (await env.req('/api/auth/options')).body as any;
    const dsDiv = opts.divisions.find((d: any) => d.code === 'DS');

    // Duplicate roll in DS should fail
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

    // Unique roll succeeds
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

  it('handles full live session lifecycle, rotating code with faked clock, lockout, duplicates, approvals, spot-check, head count mismatch, and corrections without double counting', async () => {
    // Teacher 1 gets DS-DSA assignment
    const dash = (await env.req('/api/teacher/dashboard', {}, teacher1Token)).body as any;
    const dsDsa = dash.assignments.find((a: any) => a.subjectCode === 'DS-DSA');
    assert.ok(dsDsa);

    // Start session
    const startRes = await env.req('/api/teacher/sessions', {
      method: 'POST',
      body: JSON.stringify({ subjectId: dsDsa.subjectId, divisionId: dsDsa.divisionId, durationMinutes: 15 }),
    }, teacher1Token);
    assert.equal(startRes.status, 201);
    const sessionId = (startRes.body as any).id;

    // Teacher 2 CANNOT access or touch Teacher 1's session
    assert.equal((await env.req(`/api/teacher/sessions/${sessionId}/live`, {}, teacher2Token)).status, 403);
    assert.equal((await env.req(`/api/teacher/sessions/${sessionId}/close`, {
      method: 'POST',
      body: JSON.stringify({ headCount: 0 }),
    }, teacher2Token)).status, 403);

    // Read current rotating code
    const live1 = (await env.req(`/api/teacher/sessions/${sessionId}/live`, {}, teacher1Token)).body as any;
    const currentCode: string = live1.liveCode.code;

    // Check NFC classroom tag resolution
    const nfcRes = await env.req('/api/nfc/resolve?tag=ROOM-DS-201');
    assert.equal(nfcRes.status, 200);
    assert.equal((nfcRes.body as any).activeSession.id, sessionId);

    // Student 1 submits valid current code via classroom NFC tag -> pending (NOT directly present)
    const req1 = await env.req('/api/student/attendance-request', {
      method: 'POST',
      body: JSON.stringify({ code: currentCode, nfcTagUid: 'ROOM-DS-201', nfcMethod: 'classroom_tag' }),
    }, student1Token);
    assert.equal(req1.status, 201);
    assert.equal((req1.body as any).status, 'pending');
    assert.equal((req1.body as any).isLateCode, false);

    // Duplicate request rejected
    const dupReq = await env.req('/api/student/attendance-request', {
      method: 'POST',
      body: JSON.stringify({ sessionId, code: currentCode }),
    }, student1Token);
    assert.equal(dupReq.status, 409);

    // Advance faked clock by 30s so previous code slot is now "Late code"
    env.advanceMs(30_000);
    const req2 = await env.req('/api/student/attendance-request', {
      method: 'POST',
      body: JSON.stringify({ sessionId, code: currentCode, nfcMethod: 'manual_code' }),
    }, student2Token);
    assert.equal(req2.status, 201);
    assert.equal((req2.body as any).isLateCode, true);

    // Advance faked clock by another 60s -> original code is now expired (2+ slots old)
    env.advanceMs(60_000);
    const wrong1 = await env.req('/api/student/attendance-request', {
      method: 'POST',
      body: JSON.stringify({ sessionId, code: currentCode }),
    }, student3Token);
    assert.equal(wrong1.status, 400);

    // Lockout after 3 wrong tries for student3
    const badCode = currentCode === '0000' ? '1111' : '0000';
    const wrong2 = await env.req('/api/student/attendance-request', {
      method: 'POST',
      body: JSON.stringify({ sessionId, code: badCode }),
    }, student3Token);
    assert.equal(wrong2.status, 400);

    const wrong3 = await env.req('/api/student/attendance-request', {
      method: 'POST',
      body: JSON.stringify({ sessionId, code: badCode }),
    }, student3Token);
    assert.equal(wrong3.status, 423);
    assert.equal((wrong3.body as any).locked, true);

    // Even valid code is blocked once locked out
    const secretRow = env.ctx.db.prepare('SELECT session_secret FROM attendance_sessions WHERE id = ?').get(sessionId) as { session_secret: string };
    const freshValidCode = generateRotatingCode(secretRow.session_secret, getCodeSlot(env.getNowMs(), 30));
    const afterLock = await env.req('/api/student/attendance-request', {
      method: 'POST',
      body: JSON.stringify({ sessionId, code: freshValidCode }),
    }, student3Token);
    assert.equal(afterLock.status, 423);

    // Approve all waiting (approves student1 and student2)
    const appAll = await env.req(`/api/teacher/sessions/${sessionId}/approve-all`, { method: 'POST' }, teacher1Token);
    assert.equal(appAll.status, 200);
    assert.equal((appAll.body as any).approvedCount, 2);

    // Manual extra mark student1 present AGAIN must not double-count
    await env.req(`/api/teacher/sessions/${sessionId}/manual-mark`, {
      method: 'POST',
      body: JSON.stringify({ studentId: student1Id, status: 'present' }),
    }, teacher1Token);

    const recCount = env.ctx.db.prepare(
      'SELECT COUNT(*) AS cnt FROM attendance_records WHERE session_id = ? AND student_id = ?'
    ).get(sessionId, student1Id) as { cnt: number };
    assert.equal(recCount.cnt, 1);

    // Random spot-check prioritizes previously flagged students & Not here removes attendance + adds proxy flag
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

    // Verify student2 now sees the proxy flag
    const stu2Dash = (await env.req('/api/student/dashboard', {}, student2Token)).body as any;
    assert.ok(stu2Dash.flags.some((f: any) => f.flagType === 'spot_check_absent'));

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

    const auditLogs = (await env.req('/api/admin/audit-logs?limit=50', {}, adminToken)).body as any;
    assert.ok(auditLogs.logs.some((l: any) => l.action === 'admin_attendance_corrected'));
    assert.ok(auditLogs.logs.some((l: any) => l.action === 'head_count_mismatch'));
    assert.ok(auditLogs.logs.some((l: any) => l.action === 'spot_check_not_here'));
    assert.ok(auditLogs.logs.some((l: any) => l.action === 'code_attempt_lockout'));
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

    // Undo same day succeeds
    const undoOk = await env.req(`/api/student/past-lectures/${id}`, { method: 'DELETE' }, student1Token);
    assert.equal(undoOk.status, 200);

    // Add again, advance clock by 2 days -> undo must fail (403)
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
    // Reject spoofed non-PDF upload
    const badForm = new FormData();
    badForm.append('title', 'Fake PDF');
    badForm.append('visibility', 'public');
    badForm.append('pdf', new Blob(['NOT_A_PDF_FILE'], { type: 'application/pdf' }), 'fake.pdf');
    const badUpload = await env.req('/api/notes', { method: 'POST', body: badForm }, student1Token);
    assert.equal(badUpload.status, 400);

    // Upload valid private PDF shared ONLY with student2 (Ananya)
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

    // Owner (student1) and selected student (student2) CAN read metadata and PDF
    assert.equal((await env.req(`/api/notes/${noteId}`, {}, student1Token)).status, 200);
    assert.equal((await env.req(`/api/notes/${noteId}/pdf`, {}, student1Token)).status, 200);
    assert.equal((await env.req(`/api/notes/${noteId}`, {}, student2Token)).status, 200);
    const pdfRes = await env.req(`/api/notes/${noteId}/pdf`, {}, student2Token);
    assert.equal(pdfRes.status, 200);
    const pdfBytes = Buffer.from(pdfRes.body as ArrayBuffer);
    assert.equal(pdfBytes.subarray(0, 5).toString('ascii'), '%PDF-');

    // Unselected student3 CANNOT read or download
    assert.equal((await env.req(`/api/notes/${noteId}`, {}, student3Token)).status, 403);
    assert.equal((await env.req(`/api/notes/${noteId}/pdf`, {}, student3Token)).status, 403);

    // Teacher CANNOT read or download private note
    assert.equal((await env.req(`/api/notes/${noteId}`, {}, teacher1Token)).status, 403);
    assert.equal((await env.req(`/api/notes/${noteId}/pdf`, {}, teacher1Token)).status, 403);
    const teacherNotes = (await env.req('/api/notes?filter=all', {}, teacher1Token)).body as any;
    assert.equal(teacherNotes.notes.some((n: any) => n.id === noteId), false);

    // Admin CANNOT read or download private note
    assert.equal((await env.req(`/api/notes/${noteId}`, {}, adminToken)).status, 403);
    assert.equal((await env.req(`/api/notes/${noteId}/pdf`, {}, adminToken)).status, 403);
    const adminNotes = (await env.req('/api/notes?filter=all', {}, adminToken)).body as any;
    assert.equal(adminNotes.notes.some((n: any) => n.id === noteId), false);
  });
});
