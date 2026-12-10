-- A review: a comparison of a project's checkout (a base and a head, or the
-- files as they are), kept with its comments. The head is a branch, so the
-- review follows it as it moves; each comment notes the commit it was
-- written on. `repository` is the checkout's path within the project ('' for
-- the project's own), `head` '' for the files as they are.
CREATE TABLE IF NOT EXISTS reviews (
    id TEXT NOT NULL PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    repository TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    base TEXT NOT NULL,
    head TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL,
    -- The chat its comments go to: the session it was started from.
    session_id TEXT,
    session_title TEXT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

-- One review per comparison.
CREATE UNIQUE INDEX IF NOT EXISTS reviews_by_comparison
    ON reviews (project_id, repository, base, head, mode);

CREATE TABLE IF NOT EXISTS review_comments (
    id TEXT NOT NULL PRIMARY KEY,
    review_id TEXT NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
    -- Relative to the checkout.
    path TEXT NOT NULL,
    side TEXT NOT NULL,
    start_line BIGINT NOT NULL,
    end_line BIGINT NOT NULL,
    -- The lines commented on, as unified diff text.
    diff TEXT NOT NULL,
    body TEXT NOT NULL,
    -- The head's commit as it was written, when known.
    head_commit TEXT,
    -- The chat it was sent to, once it was.
    sent_to TEXT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS review_comments_by_review ON review_comments (review_id);

-- Reviews of a task's work.
CREATE TABLE IF NOT EXISTS task_reviews (
    task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    review_id TEXT NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (task_id, review_id)
);

CREATE INDEX IF NOT EXISTS task_reviews_by_review ON task_reviews (review_id);
