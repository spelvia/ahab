-- Files attached to a task (images, documents) and shown in its
-- description. The bytes are kept on the server's disk, under its data
-- folder; `path` is where, relative to the task attachments folder.
CREATE TABLE IF NOT EXISTS task_attachments (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size BIGINT NOT NULL,
    path TEXT NOT NULL,
    added_by_kind TEXT NOT NULL,
    added_by_id TEXT,
    created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS task_attachments_by_task ON task_attachments (task_id, created_at);
