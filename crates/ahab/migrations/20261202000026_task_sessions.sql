CREATE TABLE IF NOT EXISTS chat_task_credentials (
    chat_id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
    digest TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS task_sessions (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    start_pending INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (task_id, session_id)
);
CREATE INDEX IF NOT EXISTS task_sessions_by_session ON task_sessions(session_id);
