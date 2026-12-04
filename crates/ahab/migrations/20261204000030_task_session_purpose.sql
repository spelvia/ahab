-- The sessions refining a task rather than working on it: a link without a
-- row here is work (every link made before this was).
CREATE TABLE IF NOT EXISTS task_sessions_refining (
    task_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    PRIMARY KEY (task_id, session_id),
    FOREIGN KEY (task_id, session_id) REFERENCES task_sessions(task_id, session_id) ON DELETE CASCADE
);
