-- Which releases each machine is updated to: `stable` (releases only) or
-- `preRelease` (release candidates too). No row: the server's
-- `[update] channel`.
CREATE TABLE IF NOT EXISTS machine_update_channels (
    machine_id TEXT NOT NULL PRIMARY KEY REFERENCES machines (id) ON DELETE CASCADE,
    channel TEXT NOT NULL,
    updated_at BIGINT NOT NULL
);
