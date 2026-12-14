-- Sessions Ahab archived by itself, after a while without activity (the
-- sessions setting `autoArchiveDays`), rather than someone by hand. The row
-- goes when the session is brought back or archived again by hand.
CREATE TABLE IF NOT EXISTS auto_archived_sessions (
    session_id TEXT NOT NULL PRIMARY KEY REFERENCES sessions (id) ON DELETE CASCADE
);
