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
def test_m7_interaction_and_older_records_survive_portfolio_migration(monkeypatch):
    schema = "m8_" + secrets.token_hex(8)
    with psycopg.connect(autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        try:
            monkeypatch.setenv("PGOPTIONS", f"-c search_path={schema}")
            with psycopg.connect() as conn:
                conn.execute("CREATE TABLE schema_migrations(version text PRIMARY KEY)")
                for script in sorted(
                    (Path(__file__).parents[1] / "app/db/migrations").glob("00[1-9]_*.sql")
                ):
                    conn.execute(script.read_text(encoding="utf-8"))
                    conn.execute("INSERT INTO schema_migrations VALUES(%s)", (script.stem,))
            for uid in (901, 902):
                start_session(TelegramUser(id=uid, first_name="Автор"), 600)
            with psycopg.connect() as conn:
                rid = conn.execute(
                    "INSERT INTO resumes(telegram_id) VALUES(901) RETURNING id"
                ).fetchone()[0]
                team = conn.execute(
                    "INSERT INTO teams(owner_id,kind) VALUES(902,'startup') RETURNING id"
                ).fetchone()[0]
                offer = conn.execute(
                    "INSERT INTO offers(team_id,kind) VALUES(%s,'job') RETURNING id", (team,)
                ).fetchone()[0]
                iid = conn.execute(
                    "INSERT INTO interactions(candidate_id,employer_id,resume_id,offer_id,"
                    "team_id,direction,status,offer_snapshot,resume_snapshot,resume_title) "
                    "VALUES(901,902,%s,%s,%s,'application','discussion','{}','{}','Аналитик') "
                    "RETURNING id",
                    (rid, offer, team),
                ).fetchone()[0]
                conn.execute(
                    "INSERT INTO interaction_events(interaction_id,actor,kind,status) VALUES "
                    "(%s,'employer','accept','discussion')",
                    (iid,),
                )
                conn.execute(
                    "INSERT INTO interaction_contacts(interaction_id,side,username) VALUES "
                    "(%s,'candidate','demo_candidate')",
                    (iid,),
                )

                def snapshot():
                    names = [
                        "participant_accounts",
                        "resumes",
                        "teams",
                        "offers",
                        "interactions",
                        "interaction_events",
                        "interaction_contacts",
                        "participant_sessions",
                    ]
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
                assert not conn.execute("SELECT id FROM portfolio_cases").fetchall()
                assert conn.execute(
                    "SELECT count(*) FROM schema_migrations WHERE version='010_portfolio'"
                ).fetchone() == (1,)
        finally:
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))
