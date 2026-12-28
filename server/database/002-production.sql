CREATE TABLE IF NOT EXISTS production_assets (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
  kind TEXT NOT NULL CHECK (kind IN ('take','dialogue','reference','ambience','foley','music')),
  target TEXT NOT NULL, dependency_hash TEXT NOT NULL, checksum TEXT NOT NULL,
  filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL CHECK (size > 0),
  duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0), width INTEGER, height INTEGER,
  provenance TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE(project_id,kind,target,dependency_hash,checksum)
);
CREATE INDEX IF NOT EXISTS production_assets_project ON production_assets(project_id, kind, target);
CREATE TABLE IF NOT EXISTS production_selections (
  project_id TEXT NOT NULL REFERENCES projects(id), kind TEXT NOT NULL, target TEXT NOT NULL,
  asset_id TEXT NOT NULL REFERENCES production_assets(id), selected_at TEXT NOT NULL,
  PRIMARY KEY (project_id,kind,target)
);
CREATE TABLE IF NOT EXISTS film_reviews (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
  job_id TEXT NOT NULL REFERENCES jobs(id), checksum TEXT NOT NULL, evidence TEXT NOT NULL,
  decided_at TEXT NOT NULL, UNIQUE(job_id, checksum)
);
CREATE TABLE IF NOT EXISTS production_defects (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), target TEXT NOT NULL,
  asset_id TEXT REFERENCES production_assets(id), detail TEXT NOT NULL, opened_at TEXT NOT NULL, closed_at TEXT, resolution TEXT
);
CREATE TABLE IF NOT EXISTS provider_quotes (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
  body TEXT NOT NULL, checksum TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS provider_jobs (
  id TEXT PRIMARY KEY, quote_id TEXT NOT NULL UNIQUE REFERENCES provider_quotes(id),
  project_id TEXT NOT NULL REFERENCES projects(id), provider TEXT NOT NULL,
  input_hash TEXT NOT NULL UNIQUE, state TEXT NOT NULL, state_at INTEGER NOT NULL, next_check INTEGER NOT NULL,
  remote_id TEXT, result TEXT, error TEXT, reserved_minor INTEGER NOT NULL CHECK (reserved_minor >= 0),
  settled_minor INTEGER CHECK (settled_minor >= 0), invoice TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS provider_job_queue ON provider_jobs(state, next_check);
CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash TEXT PRIMARY KEY, browser_hash TEXT NOT NULL, owner_session TEXT NOT NULL,
  verifier TEXT NOT NULL, lane TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS youtube_connections (
  lane TEXT PRIMARY KEY, token_box TEXT NOT NULL, connection_id TEXT NOT NULL, channel_id TEXT, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS publishing_jobs (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), film_id TEXT NOT NULL REFERENCES jobs(id),
  action TEXT NOT NULL, connection_id TEXT NOT NULL, channel_id TEXT NOT NULL, checksum TEXT NOT NULL UNIQUE,
  payload TEXT NOT NULL, state TEXT NOT NULL, state_at INTEGER NOT NULL, next_check INTEGER NOT NULL DEFAULT 0,
  session_box TEXT, remote_id TEXT, result TEXT, error TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS publishing_job_queue ON publishing_jobs(state, next_check);
CREATE TABLE IF NOT EXISTS intelligence_records (
  id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id), kind TEXT NOT NULL, payload TEXT NOT NULL,
  version INTEGER NOT NULL, updated_at TEXT NOT NULL
);
