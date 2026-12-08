CREATE TABLE IF NOT EXISTS attendance_codes (
  rollcall_id TEXT PRIMARY KEY,
  course_name TEXT NOT NULL,
  code TEXT NOT NULL,
  attendance_start_at TEXT NOT NULL
);
