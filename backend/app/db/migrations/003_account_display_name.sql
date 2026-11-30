ALTER TABLE participant_accounts RENAME first_name TO display_name;

-- A completed M1/M2 editor submission may have a different, user-chosen name.
-- An untouched M2 draft was seeded with the combined Telegram name.
UPDATE participant_accounts AS a
SET display_name = p.name
FROM personal_profiles AS p
WHERE p.telegram_id = a.telegram_id AND p.headline <> ''
  AND p.name <> left(concat_ws(' ', a.display_name, a.last_name), 80);

-- User submissions in M1/M2 require a headline. Empty technical rows can still
-- contain a previous Telegram full name after the user changed it in Telegram.
UPDATE personal_profiles AS p
SET name = a.display_name
FROM participant_accounts AS a
WHERE a.telegram_id = p.telegram_id AND a.display_name IS NOT NULL
  AND p.headline = '' AND p.about = '' AND p.city = '' AND cardinality(p.skills) = 0;

ALTER TABLE participant_accounts
    DROP COLUMN last_name, DROP COLUMN username, DROP COLUMN photo_url, DROP COLUMN language_code;
