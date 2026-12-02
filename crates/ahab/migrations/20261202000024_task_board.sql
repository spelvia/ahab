-- Existing tasks appeared on the board before membership could be changed.
-- Absence here retains that behaviour for existing tasks and older clients.
CREATE TABLE IF NOT EXISTS tasks_off_board (
    task_id TEXT NOT NULL PRIMARY KEY REFERENCES tasks (id) ON DELETE CASCADE
);
