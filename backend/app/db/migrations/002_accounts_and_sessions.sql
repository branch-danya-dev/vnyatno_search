CREATE TABLE participant_accounts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    telegram_id bigint NOT NULL UNIQUE CHECK (telegram_id > 0),
    first_name text, last_name text, username text, photo_url text, language_code text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    last_login_at timestamptz
);

-- M1 profiles already belong to this Telegram ID. Populate verified names on the next login.
INSERT INTO participant_accounts (telegram_id) SELECT telegram_id FROM personal_profiles;
ALTER TABLE personal_profiles ADD FOREIGN KEY (telegram_id)
    REFERENCES participant_accounts (telegram_id);

CREATE TABLE participant_sessions (
    token_hash bytea PRIMARY KEY,
    account_id bigint NOT NULL REFERENCES participant_accounts (id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);
CREATE INDEX participant_sessions_expiry ON participant_sessions (expires_at);
