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
def test_m4_workspace_survives_migration(monkeypatch):
    schema = "m5_" + secrets.token_hex(8)
    with psycopg.connect(autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        try:
            monkeypatch.setenv("PGOPTIONS", f"-c search_path={schema}")
            with psycopg.connect() as conn:
                conn.execute("CREATE TABLE schema_migrations(version text PRIMARY KEY)")
                folder = Path(__file__).parents[1] / "app/db/migrations"
                for script in sorted(folder.glob("00[1-5]_*.sql")):
                    conn.execute(script.read_text(encoding="utf-8"))
                    conn.execute("INSERT INTO schema_migrations VALUES (%s)", (script.stem,))
            start_session(TelegramUser(id=583, first_name="Тест"), 600)
            with psycopg.connect() as conn:
                team = conn.execute(
                    "INSERT INTO teams(owner_id,kind,logo) VALUES (583,'startup',%s) RETURNING id",
                    (b"original",),
                ).fetchone()[0]
                conn.execute("INSERT INTO account_team_selection VALUES (583,%s)", (team,))
                conn.execute("INSERT INTO resumes(telegram_id) VALUES (583)")
                tables = ["participant_accounts", "teams", "account_team_selection", "resumes"]

                def snapshot():
                    return [
                        conn.execute(
                            sql.SQL("SELECT * FROM {}").format(sql.Identifier(t))
                        ).fetchall()
                        for t in tables
                    ]

                before = snapshot()
                conn.commit()
                migrate()
                migrate()
                assert snapshot() == before
                assert not conn.execute("SELECT id FROM offers").fetchall()
        finally:
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))
