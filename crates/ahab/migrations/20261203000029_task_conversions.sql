-- One-off conversions of stored data that SQL can't do portably, run by the
-- server at startup (RFC 017 §12 A: "Done when" items become sub-tasks).
-- A row marks a conversion as finished; each conversion is idempotent, so
-- one that stopped half-way runs again safely.
CREATE TABLE IF NOT EXISTS task_conversions (
    name TEXT NOT NULL PRIMARY KEY,
    done_at BIGINT NOT NULL
);
