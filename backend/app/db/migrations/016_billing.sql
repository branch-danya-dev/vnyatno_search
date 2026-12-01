CREATE TABLE billing_config(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 realm text CHECK(realm IN ('production','telegram_test','emulator')),
 sales boolean NOT NULL DEFAULT false, enforce boolean NOT NULL DEFAULT false,
 transition_at timestamptz, last_reconciled timestamptz, balance bigint, next_offset integer NOT NULL DEFAULT 0
);
INSERT INTO billing_config DEFAULT VALUES;
CREATE TABLE billing_plans(code text PRIMARY KEY, title text NOT NULL, audience text NOT NULL, available boolean NOT NULL DEFAULT false);
INSERT INTO billing_plans VALUES('free','Бесплатный','participant',false),('plus','внятно плюс','participant',false);
CREATE TABLE billing_features(code text PRIMARY KEY, label text NOT NULL);
INSERT INTO billing_features VALUES('external_search_monitoring','Постоянный мониторинг внешних вакансий'),
 ('scheduled_external_digest','Ежедневные и еженедельные внешние подборки'),
 ('instant_external_match_notifications','Мгновенные оповещения о внешних вакансиях');
CREATE TABLE billing_versions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), plan text NOT NULL REFERENCES billing_plans,
 price integer NOT NULL CHECK(price BETWEEN 0 AND 10000), currency text NOT NULL DEFAULT 'XTR' CHECK(currency='XTR'),
 period integer NOT NULL DEFAULT 2592000 CHECK(period=2592000), terms text NOT NULL CHECK(length(terms)>0),
 description text NOT NULL, features text[] NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((plan='free' AND price=0) OR (plan<>'free' AND price>0))
);
CREATE INDEX billing_versions_recent ON billing_versions(plan,created_at DESC,id);
INSERT INTO billing_versions(plan,price,terms,description,features)
 VALUES('free',0,'Базовые возможности','Ручной поиск, профессиональные публикации и взаимодействия','{}');
CREATE TABLE billing_orders(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id bigint NOT NULL REFERENCES participant_accounts(telegram_id) ON DELETE RESTRICT,
 version_id uuid NOT NULL REFERENCES billing_versions, accepted_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '20 minutes', invoice text,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','checked','paid','expired')),
 checkout_id text, UNIQUE(id,owner_id)
);
CREATE UNIQUE INDEX billing_one_pending ON billing_orders(owner_id) WHERE state IN ('pending','checked');
CREATE INDEX billing_orders_owner ON billing_orders(owner_id,accepted_at DESC);
CREATE TABLE billing_subscriptions(
 id uuid PRIMARY KEY REFERENCES billing_orders, owner_id bigint NOT NULL, root_charge text, cancellation text NOT NULL DEFAULT 'unknown'
 CHECK(cancellation IN ('unknown','cancelled','requested','uncertain')), revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY(id,owner_id) REFERENCES billing_orders(id,owner_id)
);
CREATE INDEX billing_sub_owner ON billing_subscriptions(owner_id,created_at DESC);
CREATE TABLE billing_payments(
 charge text PRIMARY KEY, order_id uuid NOT NULL REFERENCES billing_subscriptions, amount integer NOT NULL CHECK(amount BETWEEN 1 AND 10000),
 currency text NOT NULL CHECK(currency='XTR'), paid_at timestamptz NOT NULL, until_at timestamptz NOT NULL,
 first_recurring boolean NOT NULL, recurring boolean NOT NULL CHECK(recurring), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX billing_coverage ON billing_payments(order_id,until_at DESC);
CREATE TABLE billing_refunds(
 charge text PRIMARY KEY REFERENCES billing_payments, state text NOT NULL CHECK(state IN ('requested','sending','confirmed','uncertain','declined')),
 reason text NOT NULL, actor bigint REFERENCES participant_accounts(telegram_id), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE billing_events(
 event_key text PRIMARY KEY, kind text NOT NULL, payer bigint, charge text, order_id text, amount integer,
 currency text, at_time timestamptz NOT NULL, until_at timestamptz, recurring boolean, first_recurring boolean,
 status text NOT NULL DEFAULT 'received', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX billing_event_charge ON billing_events(charge,kind);
CREATE TABLE billing_support(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id bigint NOT NULL REFERENCES participant_accounts(telegram_id),
 charge text REFERENCES billing_payments, topic text NOT NULL CHECK(topic IN ('question','refund')),
 body text NOT NULL, reply text, status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','answered')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE billing_audit(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor bigint, action text NOT NULL, reference text, reason text,
 at_time timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE billing_statement(charge text NOT NULL,direction text NOT NULL CHECK(direction IN ('in','out')), PRIMARY KEY(charge,direction));
CREATE TABLE billing_discrepancies(
 code text NOT NULL, reference text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(code,reference)
);
CREATE FUNCTION protect_billing_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Immutable billing history'; END $$;
CREATE TRIGGER billing_payments_immutable BEFORE UPDATE OR DELETE ON billing_payments FOR EACH ROW EXECUTE FUNCTION protect_billing_history();
CREATE TRIGGER billing_versions_immutable BEFORE UPDATE OR DELETE ON billing_versions FOR EACH ROW EXECUTE FUNCTION protect_billing_history();
CREATE TRIGGER billing_audit_immutable BEFORE UPDATE OR DELETE ON billing_audit FOR EACH ROW EXECUTE FUNCTION protect_billing_history();
CREATE FUNCTION protect_billing_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Immutable order'; END IF;
 IF (NEW.id,NEW.owner_id,NEW.version_id,NEW.accepted_at) IS DISTINCT FROM (OLD.id,OLD.owner_id,OLD.version_id,OLD.accepted_at)
 THEN RAISE EXCEPTION 'Immutable order terms'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER billing_order_identity BEFORE UPDATE OR DELETE ON billing_orders FOR EACH ROW EXECUTE FUNCTION protect_billing_order();
CREATE VIEW billing_periods AS SELECT s.id,s.owner_id,v.features,p.until_at,p.until_at-interval '720 hours' AS from_at
 FROM billing_subscriptions s JOIN billing_orders o ON o.id=s.id JOIN billing_versions v ON v.id=o.version_id
 JOIN billing_payments p ON p.order_id=s.id LEFT JOIN billing_refunds r ON r.charge=p.charge AND r.state='confirmed'
 WHERE s.revoked_at IS NULL AND r.charge IS NULL;
CREATE VIEW billing_current_entitlements AS
 SELECT DISTINCT owner_id,unnest(features) AS feature FROM billing_periods
 WHERE from_at<=statement_timestamp() AND until_at>statement_timestamp();
