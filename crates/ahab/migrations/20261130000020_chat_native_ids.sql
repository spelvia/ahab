-- Finding the chats that continue an agent's own sessions, so importing
-- them leaves out those already in Ahab.
CREATE INDEX IF NOT EXISTS chats_by_machine_id_and_agent_and_native_id ON chats (machine_id, agent, native_id);
