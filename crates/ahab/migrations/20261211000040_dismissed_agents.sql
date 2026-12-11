-- Registry agents removed from a machine by hand. Ahab adds a registry
-- agent it finds installed on a machine by itself, except these: a removed
-- agent stays removed until it is added again.
CREATE TABLE IF NOT EXISTS machine_dismissed_agents (
    machine_id TEXT NOT NULL REFERENCES machines (id) ON DELETE CASCADE,
    agent TEXT NOT NULL,
    dismissed_at BIGINT NOT NULL,
    PRIMARY KEY (machine_id, agent)
);
