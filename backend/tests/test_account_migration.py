import os
import secrets
from pathlib import Path

import psycopg
import pytest
from psycopg import sql

from app.account.models import TelegramUser
from app.account.repository import start_session
from app.db.migrate import migrate
from app.profile.repository import fetch_profile


@pytest.mark.skipif(os.environ.get("PROFILE_TEST_DATABASE") != "1", reason="isolated PostgreSQL")
def test_m1_profile_survives_account_migration(monkeypatch):
    schema = "m1_" + secrets.token_hex(8)
    with psycopg.connect(autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        try:
            monkeypatch.setenv("PGOPTIONS", f"-c search_path={schema}")
            with psycopg.connect() as conn:
                folder = Path(__file__).parents[1] / "app/db/migrations"
                migration = folder / "001_personal_profiles.sql"
                conn.execute(migration.read_text(encoding="utf-8"))
                conn.execute("CREATE TABLE schema_migrations (version text PRIMARY KEY)")
                conn.execute("INSERT INTO schema_migrations VALUES ('001_personal_profiles')")
                conn.execute(
                    "INSERT INTO personal_profiles (telegram_id, name, headline) "
                    "VALUES (42, 'Моё имя', 'Моя профессия')"
                )
                conn.execute((folder / "002_accounts_and_sessions.sql").read_text(encoding="utf-8"))
                conn.execute("INSERT INTO schema_migrations VALUES ('002_accounts_and_sessions')")
                conn.execute(
                    "UPDATE participant_accounts SET first_name='Имя', last_name='Фамилия', "
                    "username='obsolete', photo_url='https://example.test/old'"
                )
                conn.execute(
                    "INSERT INTO participant_accounts (telegram_id,first_name,last_name) "
                    "VALUES (43,'Аня','Тестова'), (44,'Вера','Новая')"
                )
                conn.execute(
                    "INSERT INTO personal_profiles (telegram_id,name,headline) "
                    "VALUES (43,'Аня Тестова',''), (44,'Старое Имя','')"
                )
            migrate()
            migrate()
            with psycopg.connect() as conn:
                columns = {
                    r[0]
                    for r in conn.execute(
                        "SELECT column_name FROM information_schema.columns WHERE table_schema=%s "
                        "AND table_name='participant_accounts'",
                        (schema,),
                    )
                }
                assert not columns.intersection(
                    {"first_name", "last_name", "username", "photo_url", "language_code"}
                )
                assert conn.execute(
                    "SELECT status, listed, data->>'first_name' FROM resumes WHERE telegram_id=42"
                ).fetchone() == ("draft", True, "Моё имя")
                assert conn.execute(
                    "SELECT listed FROM resumes WHERE telegram_id=43"
                ).fetchone() == (False,)
                assert conn.execute("SELECT count(*) FROM published_resumes").fetchone() == (0,)
            assert fetch_profile(43).name == "Аня"
            assert fetch_profile(44).name == "Вера"
            result = start_session(TelegramUser(id=42, first_name="Telegram"), 60)
            assert fetch_profile(42).name == "Моё имя"
            assert fetch_profile(42).headline == "Моя профессия"
            assert result.participant.display_name == "Моё имя"
        finally:
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))
