ALTER TABLE conversations ADD COLUMN history_purged boolean NOT NULL DEFAULT false;
CREATE INDEX communication_history_pending ON conversations(ended,id)
    WHERE ended IS NOT NULL AND NOT history_purged;

CREATE FUNCTION communication_history_cutoff() RETURNS timestamptz LANGUAGE sql STABLE AS $$
    SELECT now()-make_interval(days=>history_days) FROM communication_policy
$$;
CREATE VIEW communication_visible_messages AS
    SELECT m.* FROM communication_messages m JOIN conversations c ON c.id=m.room
    WHERE c.ended IS NULL OR c.ended >= (SELECT communication_history_cutoff());
CREATE VIEW communication_visible_agreements AS
    SELECT a.* FROM communication_agreements a JOIN conversations c ON c.id=a.room
    WHERE c.ended IS NULL OR c.ended >= (SELECT communication_history_cutoff());
