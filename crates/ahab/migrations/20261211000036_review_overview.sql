-- What a review's Overview shows beside its comparison: a summary of the
-- changes, the chat about them, what each comment asks, and the replies to
-- comments. Each is a table of its own, so earlier releases read reviews as
-- they did.

-- A review's summary, in Markdown: written by a person or by the agent of
-- its chat. None until one is written.
CREATE TABLE IF NOT EXISTS review_summaries (
    review_id TEXT NOT NULL PRIMARY KEY REFERENCES reviews (id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    updated_at BIGINT NOT NULL
);

-- The chat about a review: where its agent summarises the changes and
-- answers questions about them.
CREATE TABLE IF NOT EXISTS review_chats (
    review_id TEXT NOT NULL PRIMARY KEY REFERENCES reviews (id) ON DELETE CASCADE,
    session_id TEXT NOT NULL,
    chat_id TEXT NOT NULL
);

-- What a comment asks: `review` (feedback or a change; a comment without a
-- row here is one) or `question` (about how the code works, for the agent).
CREATE TABLE IF NOT EXISTS review_comment_kinds (
    comment_id TEXT NOT NULL PRIMARY KEY REFERENCES review_comments (id) ON DELETE CASCADE,
    kind TEXT NOT NULL
);

-- Replies to a comment, in the order written: by a person (`person`) or the
-- agent of a session (`agent`, with the session).
CREATE TABLE IF NOT EXISTS review_replies (
    id TEXT NOT NULL PRIMARY KEY,
    comment_id TEXT NOT NULL REFERENCES review_comments (id) ON DELETE CASCADE,
    author TEXT NOT NULL,
    session_id TEXT,
    body TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS review_replies_by_comment ON review_replies (comment_id);
