-- Cycles (RFC 017 §10): named groups of a project's tasks for "when we'll
-- do it", replacing the board. A task is in at most one cycle; a task in
-- none is in the Backlog, which is not stored.
CREATE TABLE IF NOT EXISTS task_cycles (
    id TEXT NOT NULL PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    -- `open` or `completed`; unknown states read as open.
    state TEXT NOT NULL,
    -- Its place among the project's cycles: a fractional key, compared as text.
    sort_key TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    completed_at BIGINT,
    -- When a task last went into it: `onBoard: true` picks the open cycle
    -- used most recently.
    used_at BIGINT NOT NULL,
    UNIQUE (id, project_id)
);

CREATE INDEX IF NOT EXISTS task_cycles_by_project_id ON task_cycles (project_id);

-- A task's cycle. No row: the Backlog. Deleting a cycle sends its tasks
-- to the Backlog.
CREATE TABLE IF NOT EXISTS task_cycle_assignments (
    task_id TEXT NOT NULL PRIMARY KEY,
    cycle_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    FOREIGN KEY (task_id, project_id) REFERENCES tasks (id, project_id) ON DELETE CASCADE,
    FOREIGN KEY (cycle_id, project_id) REFERENCES task_cycles (id, project_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS task_cycle_assignments_by_cycle_id ON task_cycle_assignments (cycle_id);

-- The order of a project's Modules. Modules without a row come after, by name.
CREATE TABLE IF NOT EXISTS task_module_positions (
    module_id TEXT NOT NULL PRIMARY KEY REFERENCES task_modules (id) ON DELETE CASCADE,
    sort_key TEXT NOT NULL
);

-- The board's tasks move into a cycle named "Current", one per project
-- that has a task on the board (a task with no `tasks_off_board` row).
-- Its ID is the project's (a UUID v7, so this one is too) with the last
-- hex digit's lowest bit flipped: different from the project's, one per
-- project, written by plain SQL both databases run, and the same each run,
-- so running this again changes nothing.
INSERT INTO task_cycles (id, project_id, name, description, state, sort_key, created_at, updated_at, completed_at, used_at)
SELECT
    substr(t.project_id, 1, 35) || CASE substr(t.project_id, 36, 1)
        WHEN '0' THEN '1' WHEN '1' THEN '0' WHEN '2' THEN '3' WHEN '3' THEN '2'
        WHEN '4' THEN '5' WHEN '5' THEN '4' WHEN '6' THEN '7' WHEN '7' THEN '6'
        WHEN '8' THEN '9' WHEN '9' THEN '8' WHEN 'a' THEN 'b' WHEN 'b' THEN 'a'
        WHEN 'c' THEN 'd' WHEN 'd' THEN 'c' WHEN 'e' THEN 'f' WHEN 'f' THEN 'e'
        ELSE substr(t.project_id, 36, 1) END,
    t.project_id, 'Current', '', 'open', 'V',
    MAX(t.updated_at), MAX(t.updated_at), NULL, MAX(t.updated_at)
FROM tasks t
WHERE t.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM tasks_off_board b WHERE b.task_id = t.id)
GROUP BY t.project_id
ON CONFLICT (id) DO NOTHING;

INSERT INTO task_cycle_assignments (task_id, cycle_id, project_id)
SELECT t.id, c.id, t.project_id
FROM tasks t
JOIN task_cycles c ON c.project_id = t.project_id
WHERE c.id = substr(t.project_id, 1, 35) || CASE substr(t.project_id, 36, 1)
        WHEN '0' THEN '1' WHEN '1' THEN '0' WHEN '2' THEN '3' WHEN '3' THEN '2'
        WHEN '4' THEN '5' WHEN '5' THEN '4' WHEN '6' THEN '7' WHEN '7' THEN '6'
        WHEN '8' THEN '9' WHEN '9' THEN '8' WHEN 'a' THEN 'b' WHEN 'b' THEN 'a'
        WHEN 'c' THEN 'd' WHEN 'd' THEN 'c' WHEN 'e' THEN 'f' WHEN 'f' THEN 'e'
        ELSE substr(t.project_id, 36, 1) END
    AND NOT EXISTS (SELECT 1 FROM tasks_off_board b WHERE b.task_id = t.id)
ON CONFLICT (task_id) DO NOTHING;
