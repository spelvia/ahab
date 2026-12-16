-- Reviews archived: listed apart, by hand or by Ahab after a while without
-- activity (the reviews setting `autoArchiveDays`). A review across several
-- repositories is archived with its parts. The row goes when the review is
-- brought back, by hand or by new activity on it. A table of its own, so
-- earlier releases list every review as before.
CREATE TABLE IF NOT EXISTS review_archives (
    review_id TEXT NOT NULL PRIMARY KEY REFERENCES reviews (id) ON DELETE CASCADE,
    archived_at BIGINT NOT NULL,
    automatic BOOLEAN NOT NULL
);
