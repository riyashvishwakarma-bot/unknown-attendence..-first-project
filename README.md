# Unknown Attendance

A full-stack college attendance management system for a single college, built with **React**, **Node.js + Express**, and **SQLite**. It includes rotating 4-digit class codes, NFC check-in (classroom and teacher tags), anti-proxy verification (head count & random spot-checks), division leaderboards, self-entered baseline history, private PDF notes with an in-page viewer, and role-based access control.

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
npm install
```

### 3. Configure Environment (optional)
Copy the example environment file:
```bash
cp .env.example .env
```
In development, the app automatically uses a local SQLite database at `database/unknown_attendance.sqlite` and generates a secure in-memory JWT signing key. For production deployment, set a strong random `JWT_SECRET` in `.env`.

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

## How NFC Attendance Works

Write a standard **URL record** onto an inexpensive NFC sticker (e.g. NTAG213 / NTAG215) using the free **NFC Tools** app:

- **Method A — Classroom Tag** (mounted at the classroom door):
  ```
  https://<your-domain>/?nfc=ROOM-DS-201
  ```
- **Method B — Teacher Tag** (on the teacher's ID card or desk):
  ```
  https://<your-domain>/?nfc=TCH-TAG-RAJESH
  ```

### Device Support & Manual Fallback
- **iPhones (iPhone XS and newer)**: Read URL NFC tags **natively** from the Lock Screen/Home Screen without opening any app and launch the link directly in Safari.
- **Android Chrome**: Reads NFC tags natively and opens the URL directly in Chrome.
- **Phones without NFC**: Students can simply log in normally and use the **manual-code fallback** — select the active session and enter the 4-digit rotating code shown on the classroom projector.

### Why a Static NFC Tag Alone Is Not Enough
A static NFC sticker URL can easily be copied, photographed, or shared in a group chat. Unknown Attendance never treats an NFC tap as proof of presence by itself. Every check-in combines:
1. Active, time-limited teacher session check on the server
2. Rotating 4-digit class code (rotates every **30 seconds**; previous slot tagged **Late code**; max **3 wrong tries** before lockout + proxy flag)
3. Teacher approval before attendance counts
4. Physical **head-count check** before closing the class (mismatches are logged)
5. **Random spot-check** picking 5 approved students (previously flagged students first)
6. Complete immutable **audit log** for every manual mark, approval, and correction

---

## Key Privacy & Security Rules
- Passwords hashed with `bcrypt`.
- Every protected `/api/*` endpoint verifies JWT authentication and role-based permissions server-side.
- Teachers cannot inspect, approve, mark, or close another teacher's session.
- **Private PDF notes** are enforced strictly on the server: only the owner and explicitly selected students can list, inspect, or download them. Teachers and admins cannot read private notes.
- PDF uploads enforce an **8 MB maximum** and validate the real `%PDF-` file header bytes before storing outside the public web root.
- Attendance uses a single record per `(session_id, student_id)` so approvals, manual marks, and corrections can never double-count.
