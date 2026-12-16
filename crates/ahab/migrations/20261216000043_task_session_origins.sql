-- When each task-session link was made, and whether it is the session's
-- origin: the task it was started from. Links made before this have no row.
CREATE TABLE IF NOT EXISTS task_sessions_linked (
    task_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    linked_at BIGINT NOT NULL,
    origin INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (task_id, session_id),
    FOREIGN KEY (task_id, session_id) REFERENCES task_sessions(task_id, session_id) ON DELETE CASCADE
);
