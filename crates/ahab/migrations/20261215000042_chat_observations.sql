-- Each chat's latest picture of its subagents and background tasks
-- (Stubb's observation), kept so it still shows once the chat stopped or
-- the server restarted. Work still marked running when the chat stopped is
-- kept as interrupted.
CREATE TABLE IF NOT EXISTS chat_observations (
    chat_id TEXT NOT NULL PRIMARY KEY REFERENCES chats (id) ON DELETE CASCADE,
    observation TEXT NOT NULL,
    observation_format INTEGER NOT NULL DEFAULT 1,
    updated_at BIGINT NOT NULL
);
