CREATE TABLE IF NOT EXISTS task_modules (
    id TEXT NOT NULL PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    UNIQUE (id, project_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS task_modules_by_name ON task_modules (project_id, LOWER(name));
CREATE UNIQUE INDEX IF NOT EXISTS tasks_by_id_and_project ON tasks (id, project_id);

CREATE TABLE IF NOT EXISTS task_module_assignments (
    task_id TEXT NOT NULL PRIMARY KEY,
    module_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    FOREIGN KEY (task_id, project_id) REFERENCES tasks(id, project_id) ON DELETE CASCADE,
    FOREIGN KEY (module_id, project_id) REFERENCES task_modules(id, project_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS task_label_groups (
    id TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS task_label_groups_by_name ON task_label_groups (LOWER(name));

INSERT INTO task_label_groups (id, name) VALUES ('018f0000-0000-7000-8000-000000000001', 'Type')
ON CONFLICT (id) DO NOTHING;

-- Existing labels keep their assignments and have no group until explicitly replaced.
CREATE TABLE IF NOT EXISTS task_label_details (
    label_id TEXT NOT NULL PRIMARY KEY REFERENCES task_labels(id) ON DELETE CASCADE,
    group_id TEXT REFERENCES task_label_groups(id) ON DELETE SET NULL,
    icon TEXT NOT NULL
);
