-- A review across several repositories: the reviews of the other
-- repositories' comparisons, each a part of the first, in the order added.
-- A part is a review of its own (its comments, its fork); the review it is
-- part of holds the summary and the chat about them all. A table of its own,
-- so earlier releases read every review as one of its own.
CREATE TABLE IF NOT EXISTS review_parts (
    part_id TEXT NOT NULL PRIMARY KEY REFERENCES reviews (id) ON DELETE CASCADE,
    review_id TEXT NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
    position BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS review_parts_by_review ON review_parts (review_id);
