"""Measure committed publication fan-out and client requests on isolated PostgreSQL."""

import json
import os
import secrets
import statistics
import threading
import time
from pathlib import Path

import psycopg
from fastapi.testclient import TestClient
from psycopg import sql
from psycopg.rows import dict_row

from app.account.models import TelegramUser
from app.account.repository import start_session
from app.db.migrate import migrate
from app.main import app
from app.recommendations.worker import dispatch, form_digest, match_batch


class Meter:
    def __init__(self, conn):
        self.conn = conn
        self.calls = 0

    def execute(self, *args, **kwargs):
        self.calls += 1
        return self.conn.execute(*args, **kwargs)

    def transaction(self):
        return self.conn.transaction()


def run(n, db):
    schema = "recbench_" + secrets.token_hex(6)
    db.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
    try:
        os.environ["PGOPTIONS"] = "-c search_path=" + schema
        migrate()
        with psycopg.connect(row_factory=dict_row, autocommit=True) as conn:
            return measure(n, conn)
    finally:
        db.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))


def measure(n, conn):
    owner = 2000001
    token = start_session(TelegramUser(id=owner, first_name="Стенд"), 3600).access_token
    conn.execute("INSERT INTO participant_accounts(telegram_id) SELECT generate_series(1,%s)", (n,))
    conn.execute(
        (
            "INSERT INTO saved_searches(owner_id,mode,name,filters,active,notify) SELECT "
            "i,'work','Поиск',jsonb_build_object('q',CASE WHEN i%%1000=0 THEN 'аналитик' ELSE "
            "'инженер' END),true,true FROM generate_series(1,%s) i"
        ),
        (n,),
    )
    conn.execute(
        (
            "INSERT INTO notification_preferences(owner_id,work,telegram) SELECT "
            "i,'immediate',true FROM generate_series(1000,%s,1000) i"
        ),
        (n,),
    )
    conn.execute(
        "INSERT INTO bot_private_chats(owner_id) SELECT generate_series(1000,%s,1000)", (n,)
    )
    conn.execute("UPDATE vacancy_sources SET status='active' WHERE code='jobicy'")
    conn.execute(
        "INSERT INTO "
        "external_vacancies(source,external_id,employer,fields,url,group_key,state,valid_until) "
        "VALUES('jobicy','b','Тест','{\"title\":\"Аналитик\"}',"
        "'https://jobicy.com/jobs/test','bench','active',now()+interval "
        "'1 day')"
    )
    conn.execute("ANALYZE saved_searches")
    client = TestClient(app, headers={"Authorization": "Bearer " + token})

    def sample():
        start = time.perf_counter()
        assert client.get("/api/v1/discovery/offers?q=аналитик&size=10").status_code == 200
        return (time.perf_counter() - start) * 1000

    idle = [sample() for _ in range(10)]
    busy = []
    stop = threading.Event()

    def observe():
        while not stop.is_set():
            busy.append(sample())
            stop.wait(0.06)

    watch = threading.Thread(target=observe)
    counters = (
        "SELECT blks_hit,blks_read,temp_bytes,xact_commit FROM pg_stat_database WHERE "
        "datname=current_database()"
    )
    before = conn.execute(counters).fetchone()
    meter = Meter(conn)
    start = time.perf_counter()
    watch.start()
    try:
        dispatch(meter)
        while match_batch(meter, 1000):
            pass
        matched = time.perf_counter()
        while form_digest(meter):
            pass
    finally:
        stop.set()
        watch.join()
    end = time.perf_counter()
    counts = conn.execute(
        "SELECT (SELECT count(*) FROM search_matches) AS matches,(SELECT count(*) FROM "
        "notifications) AS digests,(SELECT count(*) FROM notification_deliveries) AS "
        "queued"
    ).fetchone()
    assert counts["queued"] == counts["matches"] == n // 1000
    conn.execute("SELECT pg_stat_force_next_flush()")
    conn.execute("SELECT pg_stat_clear_snapshot()")
    after = conn.execute(counters).fetchone()

    def stats(x):
        return {
            "samples": len(x),
            "median_ms": round(statistics.median(x), 1),
            "p95_ms": round(sorted(x)[min(len(x) - 1, int(len(x) * 0.95))], 1),
        }

    result = dict(
        counts,
        matching_s=round(matched - start, 3),
        digest_s=round(end - matched, 3),
        sql_calls=meter.calls,
        postgres={k: after[k] - before[k] for k in before},
        idle=stats(idle),
        during=stats(busy),
    )
    print("M12 BENCH", n, json.dumps(result), flush=True)
    return result


if __name__ == "__main__":
    if os.getenv("PROFILE_TEST_DATABASE") != "1" or os.getenv("PGDATABASE") != "profile_test":
        raise RuntimeError("Requires isolated PostgreSQL")
    with psycopg.connect(autocommit=True) as db:
        data = {n: run(n, db) for n in (1000, 10000, 100000)}
    out = Path("test-results/m12-performance.json")
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps(data, indent=2))
