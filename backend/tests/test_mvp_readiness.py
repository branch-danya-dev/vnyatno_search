import os

import psycopg
from fastapi.testclient import TestClient
from test_trust import schema as schema

from app.account.models import TelegramUser
from app.account.repository import (
    SESSION_CLEANUP_BATCH,
    find_participant,
    start_session,
    token_hash,
)
from app.db.migrate import MIGRATIONS, migrate
from app.main import app


def test_readiness_during_upgrade(schema):
    api = TestClient(app)
    assert api.get("/api/v1/health").status_code == 200
    assert api.get("/api/v1/ready").status_code == 503
    migrate()
    assert api.get("/api/v1/ready").json() == {"status": "ok"}
    with psycopg.connect() as conn:
        conn.execute("DELETE FROM schema_migrations WHERE version=%s", (MIGRATIONS[0].stem,))
    assert api.get("/api/v1/ready").status_code == 503


def test_login_cleans_one_batch_and_skips_locked_expired_sessions(schema, monkeypatch):
    migrate()
    user = TelegramUser(id=100, first_name="Тест")
    active = start_session(user, 3600)
    locked_hash = token_hash("already-expired")
    remaining = "SELECT count(*) FROM participant_sessions WHERE expires_at <= now()"
    with psycopg.connect() as conn:
        conn.execute(
            "INSERT INTO participant_sessions VALUES (%s,%s,now()-interval '2 days')",
            (locked_hash, active.account_id),
        )
        conn.execute(
            "INSERT INTO participant_sessions SELECT decode(md5(n::text),'hex'),%s,"
            "now()-interval '1 day' FROM generate_series(1,%s) n",
            (active.account_id, SESSION_CLEANUP_BATCH + 1),
        )
    with psycopg.connect() as holder:
        holder.execute(
            "SELECT token_hash FROM participant_sessions WHERE token_hash=%s FOR UPDATE",
            (locked_hash,),
        )
        # A regression fails quickly even while the other transaction holds its lock.
        monkeypatch.setenv("PGOPTIONS", os.environ["PGOPTIONS"] + " -c lock_timeout=1500ms")
        fresh = start_session(user, 3600)
        assert holder.execute(remaining).fetchone() == (2,)
        assert find_participant("already-expired") is None
        assert find_participant(active.access_token) and find_participant(fresh.access_token)
    start_session(user, 3600)
    with psycopg.connect() as conn:
        assert conn.execute(remaining).fetchone() == (0,)
