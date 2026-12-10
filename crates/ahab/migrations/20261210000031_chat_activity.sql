-- When each chat last did something: a turn started or ended, a request was
-- asked or answered. Unlike `chats.updated_at`, its agent stopping (a
-- machine restart closes every chat at once), resuming or switching mode
-- leaves it, so sessions keep the order they were worked in. A chat without
-- a row did nothing since this was recorded.
CREATE TABLE IF NOT EXISTS chat_activity (
    chat_id TEXT NOT NULL PRIMARY KEY REFERENCES chats (id) ON DELETE CASCADE,
    active_at BIGINT NOT NULL
);
