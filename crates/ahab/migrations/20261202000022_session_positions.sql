-- Sessions in an order chosen by hand: each one's place among the others
-- of its project (lowest first). No row: never placed, listed before the
-- placed ones, newest first.
CREATE TABLE IF NOT EXISTS session_positions (
    session_id TEXT NOT NULL PRIMARY KEY REFERENCES sessions (id) ON DELETE CASCADE,
    position BIGINT NOT NULL
);
