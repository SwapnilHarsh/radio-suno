-- Radio DhunWave backend schema (SQLite). Applied on every backend start; keep it idempotent.

CREATE TABLE IF NOT EXISTS songs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  song_key   TEXT    NOT NULL UNIQUE,          -- normalized "artist\ntitle" used for matching
  artist     TEXT    NOT NULL,
  title      TEXT    NOT NULL,
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ratings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  song_id     INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  listener_id TEXT    NOT NULL,                -- anonymous ID from the rc_listener cookie
  rating      INTEGER NOT NULL CHECK (rating IN (1, -1)),   -- 1 = thumbs up, -1 = thumbs down
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (song_id, listener_id)                -- one rating per listener per song
);
