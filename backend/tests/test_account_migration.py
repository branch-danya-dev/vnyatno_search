import os
import secrets
from pathlib import Path

import psycopg
import pytest
from psycopg import sql

from app.account.models import TelegramUser
from app.account.repository import start_session
from app.db.migrate import migrate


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
            migrate()
            migrate()
            result = start_session(TelegramUser(id=42, first_name="Telegram"), 60)
            assert result.profile.name == "Моё имя"
            assert result.profile.headline == "Моя профессия"
            assert result.participant.first_name == "Telegram"
        finally:
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))
