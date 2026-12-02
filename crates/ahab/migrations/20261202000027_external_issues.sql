CREATE TABLE IF NOT EXISTS task_issue_sources (
    project_id TEXT NOT NULL,
    url TEXT NOT NULL,
    provider TEXT NOT NULL,
    task_id TEXT NOT NULL UNIQUE,
    PRIMARY KEY (project_id, url),
    FOREIGN KEY (task_id, project_id) REFERENCES tasks(id, project_id) ON DELETE CASCADE
);

-- For branch links, target names the branch and data identifies its checkout.
CREATE UNIQUE INDEX IF NOT EXISTS task_external_links_unique
    ON task_links(task_id, kind, target, data)
    WHERE kind IN ('branch','pullRequest');
