import os
import secrets
from pathlib import Path

import psycopg
import pytest
from psycopg import sql

from app.account.models import TelegramUser
from app.account.repository import find_participant, start_session
from app.db.migrate import migrate


@pytest.mark.skipif(os.environ.get("PROFILE_TEST_DATABASE") != "1", reason="isolated PostgreSQL")
def test_existing_m3_rows_and_sessions_survive(monkeypatch):
    schema = "m4_" + secrets.token_hex(8)
    with psycopg.connect(autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        try:
            monkeypatch.setenv("PGOPTIONS", f"-c search_path={schema}")
            with psycopg.connect() as conn:
                conn.execute("CREATE TABLE schema_migrations (version text PRIMARY KEY)")
                folder = Path(__file__).parents[1] / "app/db/migrations"
                for script in sorted(folder.glob("00[1-4]_*.sql")):
                    conn.execute(script.read_text(encoding="utf-8"))
                    conn.execute("INSERT INTO schema_migrations VALUES (%s)", (script.stem,))
            login = start_session(TelegramUser(id=43, first_name="Имя"), 600)
            with psycopg.connect() as conn:
                rid = conn.execute(
                    "INSERT INTO resumes (telegram_id, data, status, published_at, photo) "
                    "VALUES (43, %s, 'published', now(), %s) RETURNING id",
                    ('{"position":"Инженер"}', b"original image"),
                ).fetchone()[0]
                before = conn.execute("SELECT * FROM resumes WHERE id=%s", (rid,)).fetchone()
            migrate()
            migrate()
            assert find_participant(login.access_token).display_name == "Имя"
            with psycopg.connect() as conn:
                assert (
                    conn.execute("SELECT * FROM resumes WHERE id=%s", (rid,)).fetchone() == before
                )
                assert conn.execute("SELECT count(*) FROM teams").fetchone() == (0,)
                assert conn.execute("SELECT count(*) FROM account_team_selection").fetchone() == (
                    0,
                )
        finally:
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))
