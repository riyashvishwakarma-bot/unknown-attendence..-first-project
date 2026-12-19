PRAGMA foreign_keys = ON;

-- 1. Student Tap Pass tokens (short-lived server-signed passes replacing 4-digit codes)
-- Anti-proxy: tracks device_id per session so one phone cannot tap for two different students.
CREATE TABLE IF NOT EXISTS tap_checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK(method IN ('nfc_tap', 'bluetooth_tap', 'teacher_pass_scan', 'manual_teacher')),
  device_fingerprint TEXT,
  tag_uid TEXT,
  pass_slot INTEGER,
  checked_in_at TEXT NOT NULL,
  UNIQUE(session_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_tap_checkins_session ON tap_checkins(session_id);
CREATE INDEX IF NOT EXISTS idx_tap_checkins_device ON tap_checkins(session_id, device_fingerprint);

-- 2. Teacher-Student Meetings (group/division meetings & 1-on-1 student requests)
CREATE TABLE IF NOT EXISTS meetings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  division_id INTEGER REFERENCES divisions(id) ON DELETE SET NULL,
  subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
  requested_by_student_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  agenda TEXT NOT NULL DEFAULT '',
  meeting_type TEXT NOT NULL CHECK(meeting_type IN ('division', 'selected', 'one_on_one')) DEFAULT 'division',
  mode TEXT NOT NULL CHECK(mode IN ('in_person', 'online')) DEFAULT 'in_person',
  location_or_link TEXT NOT NULL DEFAULT '',
  scheduled_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 30,
  status TEXT NOT NULL CHECK(status IN ('requested', 'scheduled', 'live', 'completed', 'cancelled', 'declined')) DEFAULT 'scheduled',
  teacher_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_meetings_teacher ON meetings(teacher_id, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_meetings_division ON meetings(division_id, scheduled_date);

CREATE TABLE IF NOT EXISTS meeting_participants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rsvp_status TEXT NOT NULL CHECK(rsvp_status IN ('pending', 'going', 'maybe', 'declined')) DEFAULT 'pending',
  attended INTEGER NOT NULL DEFAULT 0,
  responded_at TEXT,
  UNIQUE(meeting_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_meeting_participants_student ON meeting_participants(student_id);

-- 3. Notes Engagement & Usage Score Ledger
CREATE TABLE IF NOT EXISTS note_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER REFERENCES notes(id) ON DELETE SET NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  activity_type TEXT NOT NULL CHECK(activity_type IN ('upload', 'view', 'download', 'share_setup')),
  points INTEGER NOT NULL,
  owner_bonus_points INTEGER NOT NULL DEFAULT 0,
  activity_date TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_note_activity_user ON note_activity(user_id, activity_date);
CREATE INDEX IF NOT EXISTS idx_note_activity_owner ON note_activity(owner_id);

-- 4. Online Tests / Quizzes (MCQ Single Choice + Multi-Select MSQ)
CREATE TABLE IF NOT EXISTS quizzes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  division_id INTEGER NOT NULL REFERENCES divisions(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  duration_minutes INTEGER NOT NULL DEFAULT 15,
  status TEXT NOT NULL CHECK(status IN ('draft', 'published', 'closed')) DEFAULT 'draft',
  shuffle_questions INTEGER NOT NULL DEFAULT 0,
  show_answers_after_submit INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_quizzes_division_status ON quizzes(division_id, status);
CREATE INDEX IF NOT EXISTS idx_quizzes_teacher ON quizzes(teacher_id);

CREATE TABLE IF NOT EXISTS quiz_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quiz_id INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  question_type TEXT NOT NULL CHECK(question_type IN ('single', 'multiple')) DEFAULT 'single',
  prompt TEXT NOT NULL,
  options_json TEXT NOT NULL,
  correct_indices_json TEXT NOT NULL,
  marks INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  explanation TEXT DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_quiz_questions_quiz ON quiz_questions(quiz_id, sort_order);

CREATE TABLE IF NOT EXISTS quiz_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quiz_id INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  answers_json TEXT NOT NULL,
  score REAL NOT NULL DEFAULT 0,
  max_score REAL NOT NULL DEFAULT 0,
  percentage REAL NOT NULL DEFAULT 0,
  correct_count INTEGER NOT NULL DEFAULT 0,
  total_questions INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  UNIQUE(quiz_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_quiz_attempts_student ON quiz_attempts(student_id);
