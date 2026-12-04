CREATE TABLE IF NOT EXISTS snapshots (
  id TEXT PRIMARY KEY,
  captured_at TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  model_count INTEGER NOT NULL,
  raw_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS model_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_id TEXT NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
  captured_at TEXT NOT NULL,
  model_id TEXT NOT NULL,
  name TEXT NOT NULL,
  family TEXT,
  type TEXT NOT NULL,
  canonical_id TEXT,
  open_weights INTEGER NOT NULL,
  input_price REAL NOT NULL,
  output_price REAL NOT NULL,
  cache_read_price REAL,
  context_limit INTEGER NOT NULL,
  output_limit INTEGER,
  go_quota REAL,
  go_plus_quota REAL,
  go_teams_quota REAL,
  zdr INTEGER NOT NULL,
  training INTEGER NOT NULL,
  limited_regions INTEGER NOT NULL,
  featured INTEGER NOT NULL,
  has_multipliers INTEGER NOT NULL,
  model_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS change_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_id TEXT NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
  occurred_at TEXT NOT NULL,
  model_id TEXT NOT NULL,
  model_name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_snapshots_captured_at ON snapshots(captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_model_history_model_time ON model_history(model_id, captured_at ASC);
CREATE INDEX IF NOT EXISTS idx_model_history_snapshot ON model_history(snapshot_id);
CREATE INDEX IF NOT EXISTS idx_change_events_occurred ON change_events(occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_change_events_model ON change_events(model_id, occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_change_events_type ON change_events(event_type, occurred_at DESC, id DESC);
