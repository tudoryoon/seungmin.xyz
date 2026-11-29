CREATE TABLE IF NOT EXISTS meeting_notes (
  day TEXT PRIMARY KEY,
  route TEXT NOT NULL,
  memo TEXT NOT NULL,
  revision TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meeting_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS meeting_attempts (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  until_at INTEGER NOT NULL,
  count INTEGER NOT NULL
);
