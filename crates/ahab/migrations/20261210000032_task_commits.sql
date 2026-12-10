-- Commits linked to a task, by whoever worked on it (mostly a sub-task's
-- share of a branch others work on too). `repository` is the checkout's
-- path within the project ('' for the project's own); `position` keeps the
-- order they were linked in (oldest commit first).
CREATE TABLE IF NOT EXISTS task_commits (
    task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    sha TEXT NOT NULL,
    summary TEXT NOT NULL,
    repository TEXT NOT NULL DEFAULT '',
    position BIGINT NOT NULL,
    linked_by_kind TEXT NOT NULL,
    linked_by_id TEXT,
    linked_at BIGINT NOT NULL,
    PRIMARY KEY (task_id, sha)
);

-- "Which tasks link this commit?"
CREATE INDEX IF NOT EXISTS task_commits_by_sha ON task_commits (sha);
