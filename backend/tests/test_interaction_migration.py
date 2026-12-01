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
def test_m6_data_and_public_search_survive_m7_upgrade(monkeypatch):
    schema = "m7_" + secrets.token_hex(8)
    with psycopg.connect(autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        try:
            monkeypatch.setenv("PGOPTIONS", f"-c search_path={schema}")
            with psycopg.connect() as conn:
                conn.execute("CREATE TABLE schema_migrations(version text PRIMARY KEY)")
                folder = Path(__file__).parents[1] / "app/db/migrations"
                for script in sorted(folder.glob("00[1-8]_*.sql")):
                    conn.execute(script.read_text(encoding="utf-8"))
                    conn.execute("INSERT INTO schema_migrations VALUES (%s)", (script.stem,))
            start_session(TelegramUser(id=741, first_name="Тест"), 600)
            with psycopg.connect() as conn:
                team = conn.execute(
                    "INSERT INTO teams(owner_id,kind,status,published_at,data) VALUES "
                    "(741,'startup','published',now(),'{\"name\":\"Студия\"}') RETURNING id"
                ).fetchone()[0]
                conn.execute("INSERT INTO account_team_selection VALUES (741,%s)", (team,))
                conn.execute(
                    "INSERT INTO offers(team_id,kind,status,published_at,expires_at,data) VALUES "
                    "(%s,'job','published',now(),now()+interval '1 day','{\"title\":\"Инженер\"}')",
                    (team,),
                )
                conn.execute(
                    "INSERT INTO resumes(telegram_id,status,published_at,data,photo) VALUES "
                    "(741,'published',now(),'{\"position\":\"Дизайнер\"}',%s)",
                    (b"m6-test",),
                )
                tables = (
                    "participant_accounts",
                    "teams",
                    "account_team_selection",
                    "offers",
                    "resumes",
                    "active_offers",
                    "published_resumes",
                )

                def snapshot():
                    return [
                        conn.execute(
                            sql.SQL("SELECT * FROM {} ORDER BY 1").format(sql.Identifier(t))
                        ).fetchall()
                        for t in tables
                    ]

                before = snapshot()
                conn.commit()
                migrate()
                migrate()
                assert snapshot() == before
                assert not conn.execute("SELECT id FROM interactions").fetchall()
                assert conn.execute(
                    "SELECT count(*) FROM schema_migrations WHERE version='009_interactions'"
                ).fetchone() == (1,)
        finally:
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))
