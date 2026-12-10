-- Where a review's head left its base, as last seen while the head had
-- changes of its own: what the review shows once the head is merged into
-- the base and they would show nothing. A commit's hash.
CREATE TABLE IF NOT EXISTS review_forks (
    review_id TEXT NOT NULL PRIMARY KEY REFERENCES reviews (id) ON DELETE CASCADE,
    fork TEXT NOT NULL
);
