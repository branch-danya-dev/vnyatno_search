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
def test_m8_portfolio_links_and_media_survive_favorites_migration(monkeypatch):
    schema = "m9_" + secrets.token_hex(8)
    with psycopg.connect(autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        try:
            monkeypatch.setenv("PGOPTIONS", f"-c search_path={schema}")
            with psycopg.connect() as conn:
                conn.execute("CREATE TABLE schema_migrations(version text PRIMARY KEY)")
                for script in sorted(
                    (Path(__file__).parents[1] / "app/db/migrations").glob("*.sql")
                ):
                    if int(script.name[:3]) > 11:
                        break
                    conn.execute(script.read_text(encoding="utf-8"))
                    conn.execute("INSERT INTO schema_migrations VALUES(%s)", (script.stem,))
            start_session(TelegramUser(id=910, first_name="Автор"), 600)
            with psycopg.connect() as conn:
                cv = conn.execute(
                    "INSERT INTO resumes(telegram_id) VALUES(910) RETURNING id"
                ).fetchone()[0]
                case = conn.execute(
                    "INSERT INTO portfolio_cases(owner_id) VALUES(910) RETURNING id"
                ).fetchone()[0]
                conn.execute("INSERT INTO resume_cases VALUES(910,%s,%s,0)", (cv, case))
                conn.execute(
                    "INSERT INTO portfolio_assets(case_id,mime,payload,size) "
                    "VALUES(%s,'image/jpeg','photo',5)",
                    (case,),
                )

                def snapshot():
                    names = (
                        "participant_accounts",
                        "participant_sessions",
                        "resumes",
                        "portfolio_cases",
                        "resume_cases",
                        "portfolio_assets",
                    )
                    return [
                        conn.execute(
                            sql.SQL("SELECT * FROM {} ORDER BY 1").format(sql.Identifier(t))
                        ).fetchall()
                        for t in names
                    ]

                before = snapshot()
                conn.commit()
                migrate()
                migrate()
                assert snapshot() == before
                assert conn.execute("SELECT count(*) FROM favorites").fetchone() == (0,)
                assert conn.execute(
                    "SELECT count(*) FROM schema_migrations WHERE version='012_favorites'"
                ).fetchone() == (1,)
        finally:
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))
