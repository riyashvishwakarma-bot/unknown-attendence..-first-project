# Unknown Attendance

A full-stack college attendance and learning platform built with **React**, **Node.js + Express**, and **SQLite**. It includes BEST-bus style **NFC & Bluetooth Tap Pass / Tap Machine** attendance (with anti-proxy device locking, head count & random spot-checks), **Teacher–Student Meetings**, a **Notes Usage Score Leaderboard**, timed **Online Tests (single-choice MCQ & multi-select MSQ)**, private PDF notes with an in-page viewer, and role-based access control.

---

## Project Structure

```
config/       Environment configuration, security defaults, and upload limits
database/     SQLite connection, schema reference, migrations, and seed script
backend/      Express REST API, auth/RBAC middleware, attendance math, CSV & PDF services
frontend/     Responsive React UI (Student, Teacher, Admin portals, PDF viewer, charts)
src/          Vite entry shim mounting frontend/App.tsx and Tailwind v4 styles
tests/        Automated API & security tests (with isolated SQLite DB and faked clock)
uploads/      Server-side storage for uploaded PDF notes (never served publicly)
server.ts     Express + Vite full-stack server entrypoint (port 3000)
```

---

## MacBook Setup Instructions

### 1. Install Prerequisites (one-time)
Open **Terminal** (`Cmd + Space`, type `Terminal`) and install **Node.js LTS (v20 or v22)**:

- Option A (Official installer): Download the macOS `.pkg` installer from https://nodejs.org and run it.
- Option B (Homebrew):
  ```bash
  brew install node
  ```

Verify the installation:
```bash
node -v
npm -v
```

### 2. Install Project Dependencies
From the project folder:
```bash
npm install --legacy-peer-deps
```

### 3. if directory no found (first find location)
Copy the example environment file:
```bash
cd ~/Downloads/unknown-attendence..-first-project-main
```
If terminal showing error , Then first locate file location into terminal with given code line and . Again continue from Install Project Dependencies.

### 4. Seed Sample College Data
Populate divisions **DS**, **CS**, and **IT** (10 students each, 4 subjects per division, 4 teachers, 1 admin, historical attendance sessions, NFC tags, sample proxy flags, and PDF notes):
```bash
npm run seed
```
To wipe and re-seed fresh sample data at any time:
```bash
npx tsx database/seed.ts --force
```

### 5. Run the Website
```bash
npm run dev
```
Open **http://localhost:3000** in your browser.

For a production build:
```bash
npm run build
NODE_ENV=production node server.ts
```

### 6. Run Automated Tests
```bash
npm test
```

## Deployment

GitHub Pages hosts static files only; it cannot run the Express API needed for login.
Deploy the full application as a Node.js service using the included `render.yaml`:

1. In Render, create a **Blueprint** from this repository and deploy it. The service
   uses persistent storage for the SQLite database and uploaded notes.
2. In the repository's **Settings → Secrets and variables → Actions → Variables**,
   add `VITE_API_URL` with the service's Render origin (for example,
   `https://unknown-attendance.onrender.com`, with no trailing slash).
3. Approve the pending GitHub Pages workflow in **Actions**, then rerun it. The
   rebuilt Pages frontend will send API requests to the service.

Until the API is deployed and `VITE_API_URL` is set, Pages login will not work.
Alternatively, use the Render service URL directly; it serves both the frontend
and API on the same origin.

To run the full application on another Node.js host:

```bash
npm run build
NODE_ENV=production node server.ts
```

---

## Demo Login Accounts

| Role | Email | Password | Notes |
| --- | --- | --- | --- |
| **Admin** | `admin@college.edu` | `Admin@123` | Dr. Arvind Sharma |
| **Teacher** | `rajesh.kulkarni@college.edu` | `Teacher@123` | Prof. Rajesh Kulkarni (DS & CS DBMS) |
| **Teacher** | `sunita.deshmukh@college.edu` | `Teacher@123` | Dr. Sunita Deshmukh (CS & DS STAT) |
| **Teacher** | `vikram.nair@college.edu` | `Teacher@123` | Prof. Vikram Nair (IT & CS CN) |
| **Teacher** | `meera.joshi@college.edu` | `Teacher@123` | Prof. Meera Joshi (DS PY, IT SE/SEC) |
| **Student** | `aarav.patel@college.edu` | `Student@123` | Aarav Patel (`DS-01`) |
| **Student** | `ananya.iyer@college.edu` | `Student@123` | Ananya Iyer (`DS-02`) |
| **Student** | `vivaan.sharma@college.edu` | `Student@123` | Vivaan Sharma (`CS-01`) |
| **Student** | `atharva.patil@college.edu` | `Student@123` | Atharva Patil (`IT-01`) |

*(All 30 seeded students use password `Student@123`, and all 4 teachers use `Teacher@123`.)*

---

## How BEST-Style NFC & Bluetooth Tap Attendance Works

The legacy 4-digit code check-in has been completely retired. Students log in once to get a live, rotating **Tap ID Pass** (`UA1.<id>.<slot>.<hmac>`, rotating every **20 seconds**) and tap straight to the teacher's **Tap Machine** phone or tablet — just like a Mumbai BEST bus ticket machine.

- **Teacher Tap Machine**: Supports Web NFC scanning (`NDEFReader` on Android Chrome), Bluetooth reader mode, instant token/tag scanning, green/red flash + beep confirmation, live tap feed with 1-tap undo, conductor-style roster tap, random spot-check, and physical head-count reconciliation before closing.
- **Anti-Proxy Guards**:
  1. Active, time-limited teacher session check on the server
  2. Matching student division enrollment check
  3. Rotating signed Tap Pass expiry (accepts current ±1 slot only)
  4. Duplicate tap blocking
  5. **Device fingerprint lock** — one phone cannot check in two different students in the same session (automatically blocked + proxy flag raised)
  6. Physical **head-count check** and **random spot-check**
  7. Immutable **audit log** for taps, undos, blocks, and corrections

## Meetings, Notes Score & Online Tests
- **Teacher–Student Meetings**: Teachers schedule division, selected-student, or 1-on-1 meetings (in-person room or online link) and manage accept/decline/start/complete/cancel actions. Students RSVP (`Going`, `Maybe`, `Can't`) and request 1-on-1 meetings.
- **Notes Score Leaderboard**: Ranks students based on real notes usage — **Upload (+10)**, **View (+3/day/note + +4 helpful bonus to owner when a classmate views)**, **Download (+2/day/note)**, and **Share setup (+2)**.
- **Online Tests (MCQ & MSQ)**: Teachers build and publish timed tests combining **single-choice MCQ** and **multiple-select MSQ** questions, view submissions, and export CSV results. Students take tests with a live countdown and question palette, exact server-side grading, and post-submit answer review (answers and explanations are never sent before submit).

---

## Key Privacy & Security Rules
- Passwords hashed with `bcrypt`.
- Every protected `/api/*` endpoint verifies JWT authentication and role-based permissions server-side.
- Teachers cannot inspect, approve, mark, or close another teacher's session.
- **Private PDF notes** are enforced strictly on the server: only the owner and explicitly selected students can list, inspect, or download them. Teachers and admins cannot read private notes.
- PDF uploads enforce an **8 MB maximum** and validate the real `%PDF-` file header bytes before storing outside the public web root.
- Attendance uses a single record per `(session_id, student_id)` so approvals, manual marks, and corrections can never double-count.
