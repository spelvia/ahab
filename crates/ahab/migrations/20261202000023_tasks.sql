-- Tasks (RFC 017): work written down in a project, shown as a board or a
-- list, handed to agents in sessions.
--
-- A task belongs to a project and goes with it (ON DELETE CASCADE).
-- Deleting a task in the app only marks it (`deleted_at`); a sub-task goes
-- with its parent when the parent's row is removed. Types and labels are
-- server-wide, shared by every project.
--
-- Who did something is an actor: `person` (a paired client; `*_id` its ID)
-- or `session` (an agent in a session; `*_id` the session's ID). Unknown
-- kinds are read as people.

CREATE TABLE IF NOT EXISTS tasks (
    id TEXT NOT NULL PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    -- Per project, never reused: `#42`.
    number BIGINT NOT NULL,
    parent_id TEXT REFERENCES tasks (id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    -- Markdown.
    description TEXT NOT NULL DEFAULT '',
    -- "Done when": a JSON array of `{ id, text, done }`.
    criteria TEXT NOT NULL DEFAULT '[]',
    criteria_format INTEGER NOT NULL DEFAULT 1,
    -- `todo`, `inProgress`, `inReview` or `done`.
    status TEXT NOT NULL,
    -- A built-in type's key (`task`, `bug`…) or a custom type's ID.
    type_id TEXT NOT NULL DEFAULT 'task',
    -- `none`, `low`, `medium`, `high` or `urgent`.
    priority TEXT NOT NULL DEFAULT 'none',
    -- Its place within its status: a fractional key, compared as text.
    sort_key TEXT NOT NULL,
    -- Raised on every change, so writers can tell when they are behind.
    revision BIGINT NOT NULL DEFAULT 1,
    created_by_kind TEXT NOT NULL,
    created_by_id TEXT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    deleted_at BIGINT
);

CREATE UNIQUE INDEX IF NOT EXISTS tasks_unique_project_id_and_number ON tasks (project_id, number);
CREATE INDEX IF NOT EXISTS tasks_by_project_id_and_status_and_sort_key ON tasks (project_id, status, sort_key);
CREATE INDEX IF NOT EXISTS tasks_by_parent_id ON tasks (parent_id);

-- The next task number per project, raised with each new task.
CREATE TABLE IF NOT EXISTS task_counters (
    project_id TEXT NOT NULL PRIMARY KEY REFERENCES projects (id) ON DELETE CASCADE,
    next_number BIGINT NOT NULL
);

-- Task types people added; the built-in ones are in the code.
CREATE TABLE IF NOT EXISTS task_types (
    id TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL,
    -- A lucide icon's name, such as `bug`.
    icon TEXT NOT NULL,
    color TEXT,
    sort_key TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

-- Built-in task types switched off: not offered for new tasks.
CREATE TABLE IF NOT EXISTS hidden_task_types (
    type_id TEXT NOT NULL PRIMARY KEY,
    hidden_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_labels (
    id TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS task_labels_unique_lower_name ON task_labels (LOWER(name));

CREATE TABLE IF NOT EXISTS task_label_assignments (
    task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    label_id TEXT NOT NULL REFERENCES task_labels (id) ON DELETE CASCADE,
    PRIMARY KEY (task_id, label_id)
);

CREATE INDEX IF NOT EXISTS task_label_assignments_by_label_id ON task_label_assignments (label_id);

-- What a task links to: sessions, other tasks, branches, pull requests,
-- web pages. `target` is the session's or task's ID, the branch's name or
-- the URL; `data` what else the kind needs.
CREATE TABLE IF NOT EXISTS task_links (
    id TEXT NOT NULL PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    target TEXT NOT NULL,
    data TEXT NOT NULL DEFAULT '{}',
    data_format INTEGER NOT NULL DEFAULT 1,
    created_by_kind TEXT NOT NULL,
    created_by_id TEXT,
    created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS task_links_by_task_id ON task_links (task_id);
-- "Which tasks link this session?"
CREATE INDEX IF NOT EXISTS task_links_by_kind_and_target ON task_links (kind, target);

-- What happened to a task, in order: created, edited (with the old
-- value, for undo), moved, linked, deleted, restored.
CREATE TABLE IF NOT EXISTS task_events (
    task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    seq BIGINT NOT NULL,
    kind TEXT NOT NULL,
    actor_kind TEXT NOT NULL,
    actor_id TEXT,
    data TEXT NOT NULL DEFAULT '{}',
    data_format INTEGER NOT NULL DEFAULT 1,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (task_id, seq)
);
