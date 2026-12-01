CREATE TABLE communication_policy (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 min_slots integer NOT NULL DEFAULT 1, max_slots integer NOT NULL DEFAULT 50,
 default_slots integer NOT NULL DEFAULT 10, review_days integer NOT NULL DEFAULT 3,
 timezone text NOT NULL DEFAULT 'Europe/Moscow', max_extension_days integer NOT NULL DEFAULT 14,
 outbound_pending integer NOT NULL DEFAULT 10, outbound_hourly integer NOT NULL DEFAULT 12,
 reminder_hours integer NOT NULL DEFAULT 12, review_period_days integer NOT NULL DEFAULT 30,
 history_days integer NOT NULL DEFAULT 180 CHECK(history_days>0),
 report_threshold integer NOT NULL DEFAULT 10, repeat_days integer NOT NULL DEFAULT 30,
 CHECK (min_slots>0 AND default_slots BETWEEN min_slots AND max_slots AND review_days>0
 AND max_extension_days>0 AND outbound_pending>0 AND outbound_hourly>0 AND reminder_hours>0
 AND review_period_days>0 AND repeat_days>0 AND report_threshold>0)
);
INSERT INTO communication_policy DEFAULT VALUES;
CREATE FUNCTION communication_due(started timestamptz) RETURNS timestamptz LANGUAGE plpgsql STABLE AS $$
DECLARE local_time timestamp; zone text; remaining integer;
BEGIN
 SELECT timezone,review_days INTO zone,remaining FROM communication_policy;
 local_time := started AT TIME ZONE zone;
 WHILE remaining>0 LOOP
  local_time := local_time + interval '1 day';
  IF extract(isodow FROM local_time)<=5 THEN remaining := remaining-1; END IF;
 END LOOP;
 RETURN local_time AT TIME ZONE zone;
END $$;
CREATE TABLE communication_capacity (
 scope text PRIMARY KEY, slots integer NOT NULL CHECK(slots>0), paused boolean NOT NULL DEFAULT false
);
CREATE TABLE professional_work (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), recipient_scope text NOT NULL,
 safety_closed boolean NOT NULL DEFAULT false,
 m7_id uuid UNIQUE REFERENCES interactions ON DELETE SET NULL,
 m7_due timestamptz, m7_extended boolean NOT NULL DEFAULT false,
 m7_decision timestamptz, m7_missed timestamptz, m7_reminded timestamptz,
 m7_resume_offer boolean NOT NULL DEFAULT false, m7_resume_allowed boolean NOT NULL DEFAULT false
);
CREATE INDEX professional_work_scope ON professional_work(recipient_scope);
CREATE TABLE conversations (
 id uuid PRIMARY KEY REFERENCES professional_work ON DELETE CASCADE,
 sender bigint NOT NULL REFERENCES participant_accounts(telegram_id),
 recipient bigint NOT NULL REFERENCES participant_accounts(telegram_id),
 sender_team uuid REFERENCES teams, recipient_team uuid REFERENCES teams,
 kind text NOT NULL CHECK(kind IN ('offer','team','resume','case')), target uuid NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','reconfirm','active','answered','declined','withdrawn','closed','blocked','reported')),
 request_key uuid NOT NULL, signature text NOT NULL, opened timestamptz NOT NULL DEFAULT now(),
 updated timestamptz NOT NULL DEFAULT now(), due timestamptz NOT NULL DEFAULT communication_due(now()),
 first_answer timestamptz, ended timestamptz, missed timestamptz, reminded timestamptz,
 extended boolean NOT NULL DEFAULT false, CHECK(sender<>recipient), UNIQUE(sender,request_key)
);
CREATE TABLE communication_starts (
 sender bigint NOT NULL REFERENCES participant_accounts(telegram_id), request_key uuid NOT NULL,
 room uuid NOT NULL REFERENCES conversations ON DELETE CASCADE, signature text NOT NULL,
 new_request boolean NOT NULL DEFAULT true,
 created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(sender,request_key)
);
CREATE INDEX communication_starts_recent ON communication_starts(sender,created);
CREATE INDEX communication_parties ON conversations(sender,recipient,opened DESC);
CREATE INDEX communication_recipient ON conversations(recipient,updated DESC);
CREATE INDEX communication_deadlines ON conversations(due) WHERE state='pending';
CREATE TABLE communication_messages (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, room uuid NOT NULL REFERENCES conversations ON DELETE CASCADE,
 author bigint REFERENCES participant_accounts(telegram_id), kind text NOT NULL, body text NOT NULL DEFAULT '',
 request_key uuid, created timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(length(body)<=4000), UNIQUE(room,author,request_key)
);
CREATE INDEX communication_timeline ON communication_messages(room,id);
CREATE TABLE communication_reads (
 room uuid REFERENCES conversations ON DELETE CASCADE, owner_id bigint REFERENCES participant_accounts(telegram_id),
 last_read bigint NOT NULL DEFAULT 0, muted boolean NOT NULL DEFAULT false, PRIMARY KEY(room,owner_id)
);
CREATE TABLE communication_blocks (
 owner_id bigint REFERENCES participant_accounts(telegram_id), other_id bigint REFERENCES participant_accounts(telegram_id),
 created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(owner_id,other_id), CHECK(owner_id<>other_id)
);
CREATE TABLE communication_agreements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), room uuid NOT NULL REFERENCES conversations ON DELETE CASCADE,
 title text NOT NULL, description text NOT NULL, responsible bigint NOT NULL REFERENCES participant_accounts(telegram_id),
 proposed_by bigint NOT NULL REFERENCES participant_accounts(telegram_id), due timestamptz NOT NULL,
 state text NOT NULL CHECK(state IN ('proposed','confirmed','done','cancelled')), revision integer NOT NULL DEFAULT 1,
 confirmed timestamptz, completed timestamptz, reminded timestamptz,
 change_due timestamptz, change_by bigint REFERENCES participant_accounts(telegram_id)
);
CREATE INDEX communication_agreement_room ON communication_agreements(room);
CREATE FUNCTION communication_m7_work() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO professional_work(id,recipient_scope,m7_id,m7_due)
 VALUES(NEW.id,CASE WHEN NEW.direction='application' THEN 't:'||NEW.team_id ELSE 'p:'||NEW.candidate_id END,NEW.id,communication_due(NEW.created_at));
 RETURN NEW;
END $$;
INSERT INTO professional_work(id,recipient_scope,m7_id,m7_due,m7_decision,m7_missed)
SELECT i.id,CASE WHEN i.direction='application' THEN 't:'||i.team_id ELSE 'p:'||i.candidate_id END,
 i.id,communication_due(i.created_at),d.at,CASE WHEN communication_due(i.created_at)<coalesce(d.at,least(now(),coalesce(i.ended_at,now()))) THEN communication_due(i.created_at) END
FROM interactions i LEFT JOIN LATERAL (
 SELECT min(created_at) AS at FROM interaction_events e WHERE e.interaction_id=i.id
 AND e.actor=CASE WHEN i.direction='application' THEN 'employer' ELSE 'candidate' END AND e.kind IN ('accept','decline','close','complete')
) d ON true;
CREATE TRIGGER communication_m7_created AFTER INSERT ON interactions FOR EACH ROW EXECUTE FUNCTION communication_m7_work();
CREATE VIEW communication_occupied AS SELECT w.id,w.recipient_scope FROM professional_work w
 LEFT JOIN conversations c ON c.id=w.id LEFT JOIN interactions i ON i.id=w.m7_id
 WHERE NOT w.safety_closed AND ((i.id IS NOT NULL AND i.ended_at IS NULL) OR c.state IN ('pending','reconfirm','active'));
CREATE VIEW communication_unavailable AS
 SELECT scope FROM communication_capacity WHERE paused
 UNION SELECT recipient_scope FROM communication_occupied o LEFT JOIN communication_capacity c ON c.scope=o.recipient_scope
 GROUP BY recipient_scope,c.slots HAVING count(*)>=coalesce(c.slots,(SELECT default_slots FROM communication_policy));
CREATE TABLE communication_notices (
 key text PRIMARY KEY, created timestamptz NOT NULL DEFAULT now()
);


CREATE TABLE favorite_undo (
 id uuid PRIMARY KEY, owner_id bigint NOT NULL REFERENCES participant_accounts(telegram_id) ON DELETE CASCADE,
 mode text NOT NULL, kind text NOT NULL, target uuid NOT NULL,saved_at timestamptz NOT NULL,
 until_at timestamptz NOT NULL DEFAULT now()+interval '30 seconds'
);
CREATE INDEX favorite_undo_expiry ON favorite_undo(until_at);

-- Publish a fresh M12 discovery change only when a previously hidden recipient reopens.
CREATE TABLE communication_hidden_scopes(scope text PRIMARY KEY);
INSERT INTO communication_hidden_scopes SELECT scope FROM communication_unavailable;
CREATE FUNCTION communication_sync_scope(key text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF key IS NULL THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(1402,hashtext(key));
 IF EXISTS(SELECT 1 FROM communication_unavailable u WHERE u.scope=key) THEN
   INSERT INTO communication_hidden_scopes VALUES(key) ON CONFLICT DO NOTHING;
 ELSE
   DELETE FROM communication_hidden_scopes h WHERE h.scope=key;
   IF FOUND THEN
     IF left(key,2)='t:' THEN
       INSERT INTO discovery_changes(kind,target) SELECT 'offer',id FROM active_offers
       WHERE team_id=substring(key from 3)::uuid;
     ELSE
       INSERT INTO discovery_changes(kind,target) SELECT 'resume',r.id FROM resumes r
       JOIN published_resumes p ON p.id=r.id WHERE r.telegram_id=substring(key from 3)::bigint;
     END IF;
   END IF;
 END IF;
END $$;
CREATE FUNCTION communication_capacity_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE key text;
BEGIN
 IF TG_TABLE_NAME='communication_capacity' THEN key:=NEW.scope;
 ELSIF TG_TABLE_NAME='professional_work' THEN key:=NEW.recipient_scope;
 ELSIF TG_TABLE_NAME='interactions' THEN SELECT recipient_scope INTO key FROM professional_work WHERE m7_id=NEW.id;
 ELSE SELECT recipient_scope INTO key FROM professional_work WHERE id=NEW.id;
 END IF;
 PERFORM communication_sync_scope(key);
 RETURN NEW;
END $$;
CREATE TRIGGER comm_capacity_change AFTER INSERT OR UPDATE ON communication_capacity
 FOR EACH ROW EXECUTE FUNCTION communication_capacity_changed();
CREATE TRIGGER comm_work_change AFTER INSERT OR UPDATE OF m7_id,safety_closed ON professional_work
 FOR EACH ROW EXECUTE FUNCTION communication_capacity_changed();
CREATE TRIGGER comm_room_change AFTER INSERT OR UPDATE OF state ON conversations
 FOR EACH ROW EXECUTE FUNCTION communication_capacity_changed();
CREATE TRIGGER comm_formal_change AFTER UPDATE OF ended_at ON interactions
 FOR EACH ROW WHEN(NEW.ended_at IS DISTINCT FROM OLD.ended_at) EXECUTE FUNCTION communication_capacity_changed();
