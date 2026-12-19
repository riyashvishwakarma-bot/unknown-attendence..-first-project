PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  filename TEXT NOT NULL UNIQUE,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS courses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS academic_classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS divisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  class_id INTEGER NOT NULL REFERENCES academic_classes(id) ON DELETE CASCADE,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  room_code TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL CHECK(role IN ('student', 'teacher', 'admin')),
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  employee_id TEXT,
  roll_number TEXT,
  course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL,
  class_id INTEGER REFERENCES academic_classes(id) ON DELETE SET NULL,
  division_id INTEGER REFERENCES divisions(id) ON DELETE SET NULL,
  phone TEXT,
  nfc_tag_id TEXT UNIQUE,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_students_division_roll
  ON users(division_id, roll_number)
  WHERE role = 'student' AND roll_number IS NOT NULL AND division_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS subjects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  division_id INTEGER NOT NULL REFERENCES divisions(id) ON DELETE CASCADE,
  class_id INTEGER NOT NULL REFERENCES academic_classes(id) ON DELETE CASCADE,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  UNIQUE(code, division_id)
);

CREATE TABLE IF NOT EXISTS teacher_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  class_id INTEGER NOT NULL REFERENCES academic_classes(id) ON DELETE CASCADE,
  division_id INTEGER NOT NULL REFERENCES divisions(id) ON DELETE CASCADE,
  room_code TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(teacher_id, subject_id, division_id)
);

CREATE TABLE IF NOT EXISTS nfc_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tag_uid TEXT NOT NULL UNIQUE,
  tag_type TEXT NOT NULL CHECK(tag_type IN ('classroom', 'teacher')),
  label TEXT NOT NULL,
  room_code TEXT,
  division_id INTEGER REFERENCES divisions(id) ON DELETE SET NULL,
  teacher_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attendance_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  class_id INTEGER NOT NULL REFERENCES academic_classes(id) ON DELETE CASCADE,
  division_id INTEGER NOT NULL REFERENCES divisions(id) ON DELETE CASCADE,
  room_code TEXT NOT NULL,
  session_secret TEXT NOT NULL,
  session_date TEXT NOT NULL,
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ended_at TEXT,
  status TEXT NOT NULL CHECK(status IN ('active', 'closed', 'cancelled')) DEFAULT 'active',
  head_count_entered INTEGER,
  approved_count INTEGER NOT NULL DEFAULT 0,
  count_mismatch INTEGER NOT NULL DEFAULT 0,
  mismatch_delta INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_division_status ON attendance_sessions(division_id, status);
CREATE INDEX IF NOT EXISTS idx_sessions_teacher_status ON attendance_sessions(teacher_id, status);
CREATE INDEX IF NOT EXISTS idx_sessions_room_status ON attendance_sessions(room_code, status);

CREATE TABLE IF NOT EXISTS attendance_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  submitted_code TEXT NOT NULL,
  code_slot INTEGER NOT NULL,
  is_late_code INTEGER NOT NULL DEFAULT 0,
  nfc_method TEXT NOT NULL CHECK(nfc_method IN ('classroom_tag', 'teacher_tag', 'manual_code')),
  nfc_tag_uid TEXT,
  status TEXT NOT NULL CHECK(status IN ('pending', 'approved', 'rejected')) DEFAULT 'pending',
  requested_at TEXT NOT NULL,
  reviewed_at TEXT,
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  review_note TEXT,
  UNIQUE(session_id, student_id)
);

CREATE TABLE IF NOT EXISTS code_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wrong_attempts INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TEXT NOT NULL,
  UNIQUE(session_id, student_id)
);

CREATE TABLE IF NOT EXISTS attendance_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  division_id INTEGER NOT NULL REFERENCES divisions(id) ON DELETE CASCADE,
  record_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('present', 'absent')),
  source TEXT NOT NULL CHECK(source IN ('request_approved', 'manual_extra', 'correction', 'spot_check_removed', 'session_close_absent')),
  is_late_code INTEGER NOT NULL DEFAULT 0,
  marked_at TEXT NOT NULL,
  marked_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE(session_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_records_student ON attendance_records(student_id, status);
CREATE INDEX IF NOT EXISTS idx_records_subject ON attendance_records(subject_id, student_id);

CREATE TABLE IF NOT EXISTS past_lectures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  held_count INTEGER NOT NULL CHECK(held_count > 0),
  attended_count INTEGER NOT NULL CHECK(attended_count >= 0 AND attended_count <= held_count),
  entry_date TEXT NOT NULL,
  note TEXT,
  is_undone INTEGER NOT NULL DEFAULT 0,
  undone_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS spot_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS spot_check_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  spot_check_id INTEGER NOT NULL REFERENCES spot_checks(id) ON DELETE CASCADE,
  session_id INTEGER NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  was_previously_flagged INTEGER NOT NULL DEFAULT 0,
  result TEXT NOT NULL CHECK(result IN ('pending', 'here', 'not_here')) DEFAULT 'pending',
  checked_at TEXT,
  UNIQUE(spot_check_id, student_id)
);

CREATE TABLE IF NOT EXISTS proxy_flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id INTEGER REFERENCES attendance_sessions(id) ON DELETE SET NULL,
  raised_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  flag_type TEXT NOT NULL CHECK(flag_type IN ('spot_check_absent', 'code_lockout', 'repeated_late_code', 'manual')),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_flags_student ON proxy_flags(student_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id INTEGER,
  session_id INTEGER,
  student_id INTEGER,
  reason TEXT,
  metadata_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_session ON audit_logs(session_id);

CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
  visibility TEXT NOT NULL CHECK(visibility IN ('public', 'private')) DEFAULT 'public',
  pdf_filename TEXT,
  pdf_original_name TEXT,
  pdf_size_bytes INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS note_shares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE(note_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_note_shares_student ON note_shares(student_id);
