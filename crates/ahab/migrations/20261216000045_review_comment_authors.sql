-- Who wrote a review comment, when it was not the person: an agent, from
-- its session (its own review of the changes). A table of its own, so
-- earlier releases read every comment as before, the person's.
CREATE TABLE IF NOT EXISTS review_comment_authors (
    comment_id TEXT NOT NULL PRIMARY KEY REFERENCES review_comments (id) ON DELETE CASCADE,
    session_id TEXT NOT NULL
);
