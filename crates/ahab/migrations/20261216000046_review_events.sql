-- What happened to a review besides its comments and replies, in order:
-- for its activity. `kind` is `summary`, `renamed`, `base`, `part`,
-- `archived`, `unarchived` or `sent`; `data` its details (JSON, format 1).
-- Who did it: `person`, `agent` (`session_id` its session) or `ahab` (by
-- itself). Unknown kinds are skipped when read.
CREATE TABLE IF NOT EXISTS review_events (
    id TEXT NOT NULL PRIMARY KEY,
    review_id TEXT NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    actor TEXT NOT NULL,
    session_id TEXT,
    data TEXT NOT NULL DEFAULT '{}',
    data_format INTEGER NOT NULL DEFAULT 1,
    created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS review_events_by_review ON review_events (review_id, created_at);
