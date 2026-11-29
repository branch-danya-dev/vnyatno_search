CREATE TABLE personal_profiles (
    telegram_id bigint PRIMARY KEY CHECK (telegram_id > 0),
    name text NOT NULL,
    headline text NOT NULL,
    about text NOT NULL DEFAULT '',
    skills text[] NOT NULL DEFAULT '{}',
    city text NOT NULL DEFAULT ''
);
