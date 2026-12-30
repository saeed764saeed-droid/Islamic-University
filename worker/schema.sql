PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  uid TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  email_verified INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS documents (
  path TEXT PRIMARY KEY,
  collection_name TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  data TEXT NOT NULL CHECK(json_valid(data)),
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_documents_collection ON documents(collection_name);
CREATE INDEX IF NOT EXISTS idx_documents_updated ON documents(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_documents_doc_id ON documents(doc_id);

CREATE TABLE IF NOT EXISTS email_verifications (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  uid TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_sent_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS otp_ip_limits (
  ip TEXT PRIMARY KEY,
  last_sent_at INTEGER NOT NULL
);

-- Additive approval queue table. Existing user/content tables are preserved.
CREATE TABLE IF NOT EXISTS approval_requests (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  actor_uid TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by TEXT,
  decision_note TEXT
);
CREATE INDEX IF NOT EXISTS idx_approval_requests_status
  ON approval_requests(status, created_at);


-- Additive temporary staff accounts. Gmail users and existing roles are unchanged.
CREATE TABLE IF NOT EXISTS temporary_staff (
  uid TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_temporary_staff_active ON temporary_staff(active);
CREATE TABLE IF NOT EXISTS temporary_staff_login_limits (
  ip TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_started_at INTEGER NOT NULL,
  blocked_until INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS bootstrap_lock (
  id INTEGER PRIMARY KEY CHECK(id=1),
  completed_at TEXT NOT NULL
);

-- Tracks completed scholar-answer audio downloads per question, account and media file.
CREATE TABLE IF NOT EXISTS qa_answer_downloads (
  question_id TEXT NOT NULL,
  uid TEXT NOT NULL,
  media_id TEXT NOT NULL,
  downloaded_at TEXT NOT NULL,
  PRIMARY KEY(question_id, uid, media_id)
);
CREATE INDEX IF NOT EXISTS idx_qa_answer_downloads_question
  ON qa_answer_downloads(question_id, media_id);


-- Additive indexes for the most expensive D1 reads observed in production.
-- Existing tables and records are preserved.
CREATE INDEX IF NOT EXISTS idx_documents_collection_updated
  ON documents(collection_name, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_documents_collection_docid
  ON documents(collection_name, doc_id ASC);
CREATE INDEX IF NOT EXISTS idx_documents_collection_status_docid
  ON documents(collection_name, JSON_EXTRACT(data, '$.status'), doc_id ASC);
CREATE INDEX IF NOT EXISTS idx_documents_collection_scope_status_docid
  ON documents(collection_name, JSON_EXTRACT(data, '$.scopeKey'), JSON_EXTRACT(data, '$.status'), doc_id ASC);
CREATE INDEX IF NOT EXISTS idx_documents_sitta_lookup
  ON documents(collection_name, JSON_EXTRACT(data, '$.item.contentType'), JSON_EXTRACT(data, '$.item.sittaBookId'), JSON_EXTRACT(data, '$.item.sittaKitabName'), JSON_EXTRACT(data, '$.status'), doc_id ASC);


-- Append-only delta-sync history, including tombstones for physical deletes.
CREATE TABLE IF NOT EXISTS library_changes (
  change_id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL,
  collection_name TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK(operation IN ('insert','update','delete')),
  data TEXT,
  changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_library_changes_collection_id ON library_changes(collection_name, change_id);
CREATE TABLE IF NOT EXISTS push_tokens (
  token TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'unknown',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_tokens_active ON push_tokens(active, uid);
CREATE TRIGGER IF NOT EXISTS trg_documents_change_insert AFTER INSERT ON documents BEGIN
  INSERT INTO library_changes(path,collection_name,doc_id,operation,data) VALUES(NEW.path,NEW.collection_name,NEW.doc_id,'insert',NEW.data);
END;
CREATE TRIGGER IF NOT EXISTS trg_documents_change_update AFTER UPDATE ON documents WHEN OLD.data <> NEW.data BEGIN
  INSERT INTO library_changes(path,collection_name,doc_id,operation,data) VALUES(NEW.path,NEW.collection_name,NEW.doc_id,'update',NEW.data);
END;
CREATE TRIGGER IF NOT EXISTS trg_documents_change_delete AFTER DELETE ON documents BEGIN
  INSERT INTO library_changes(path,collection_name,doc_id,operation,data) VALUES(OLD.path,OLD.collection_name,OLD.doc_id,'delete',OLD.data);
END;


-- Indexed ownership/permission lookup for scholar QA media; avoids scanning all questions.
CREATE TABLE IF NOT EXISTS qa_media_links (
  media_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  media_role TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(media_id, question_id, media_role)
);
CREATE INDEX IF NOT EXISTS idx_qa_media_links_media ON qa_media_links(media_id, question_id);
