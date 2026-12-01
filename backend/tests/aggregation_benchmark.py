"""Report real M11 PostgreSQL import and integrated catalog costs on an isolated database."""

import json
import os
import resource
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
from app.aggregation.normalize import normalize
from app.aggregation.worker import apply_page, process
from app.db.migrate import migrate
from app.discovery.models import OfferQuery
from app.discovery.search import queries
from app.main import app


def records(lo, hi, revision):
    for i in range(lo, hi):
        yield normalize(
            {
                "id": str(i),
                "title": "Аналитик SQL" if i % 131 == 0 else "Инженер",
                "employer": f"Компания {i % 100}",
                "location": "Казань",
                "work_format": "remote" if i % 17 == 0 else "office",
                "url": f"https://example.org/jobs/{i}",
                "minimum": 65000 + i % 8000 + revision,
                "currency": "RUB",
                "unit": "месяц",
                "tax": "gross",
            },
            "bench",
            ["example.org"],
        )


def main():
    if os.getenv("PROFILE_TEST_DATABASE") != "1" or os.getenv("PGDATABASE") != "profile_test":
        raise RuntimeError("Requires isolated PostgreSQL")
    schema = "aggregation_" + secrets.token_hex(6)
    with psycopg.connect(autocommit=True) as db:
        db.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        try:
            os.environ["PGOPTIONS"] = "-c search_path=" + schema
            migrate()
            with psycopg.connect(row_factory=dict_row, autocommit=True) as conn:
                report = measure(conn)
                report["live"] = {}
                for code in ("trudvsem", "jobicy"):
                    conn.execute(
                        "UPDATE vacancy_sources SET status='active' WHERE code=%s", (code,)
                    )
                    ok = process(conn, code, "sample")
                    report["live"][code] = conn.execute(
                        "SELECT state,inserted,seen,error FROM vacancy_runs WHERE source=%s "
                        "ORDER BY id DESC LIMIT 1",
                        (code,),
                    ).fetchone()
                    print("M11 LIVE", code, ok, json.dumps(report["live"][code]), flush=True)
                out = Path("test-results/m11-performance.json")
                out.parent.mkdir(exist_ok=True)
                out.write_text(json.dumps(report, ensure_ascii=False), encoding="utf-8")
        finally:
            db.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))


def measure(conn):
    conn.execute("SET jit=off")
    conn.execute(
        "INSERT INTO "
        "vacancy_sources(code,name,kind,official_url,adapter,domains,terms_url,"
        "material_scope,permission,status) "
        "VALUES('bench','Стенд','json','https://example.org','fixture','{example.org}','','Синтетика','confirmed','active')"
    )
    source = conn.execute("SELECT * FROM vacancy_sources WHERE code='bench'").fetchone()
    token = start_session(TelegramUser(id=100, first_name="Стенд"), 3600).access_token
    report = {}
    for n in (10000, 100000, 500000):
        conn.execute("TRUNCATE external_vacancies CASCADE")
        run = conn.execute(
            "INSERT INTO vacancy_runs(source,state) VALUES('bench','ok') RETURNING id"
        ).fetchone()["id"]
        result = {}
        report[n] = result
        latencies = []
        stopped = threading.Event()
        client = TestClient(app, headers={"Authorization": "Bearer " + token})

        def observe(stopped=stopped, client=client, latencies=latencies):
            while not stopped.wait(0.5):
                begin = time.perf_counter()
                response = client.get("/api/v1/discovery/offers?q=аналитик&size=10")
                latencies.append(
                    (response.status_code, round((time.perf_counter() - begin) * 1000, 1))
                )

        monitor = threading.Thread(target=observe)
        monitor.start()
        try:
            for revision, label in enumerate(("import", "update")):
                begin = time.perf_counter()
                for lo in range(0, n, 500):
                    batch = list(records(lo, min(n, lo + 500), revision))
                    with conn.transaction():
                        apply_page(conn, source, run, batch)
                seconds = time.perf_counter() - begin
                result[label + "_s"] = round(seconds, 2)
                result[label + "_per_s"] = round(n / seconds)
        finally:
            stopped.set()
            monitor.join()
        assert latencies and all(code == 200 for code, _ in latencies)
        timings = sorted(ms for _, ms in latencies)
        result["api_during_sync"] = {
            "count": len(timings),
            "p50_ms": statistics.median(timings),
            "p95_ms": timings[int(len(timings) * 0.95)],
        }
        conn.execute("ANALYZE external_vacancies")
        for label, q in [
            ("search", OfferQuery(q="аналитик")),
            ("filter", OfferQuery(work_format="remote", origin="external")),
            ("new", OfferQuery(sort="new")),
        ]:
            count, page, args = queries(q)
            result[label] = {}
            for key, query in [("count", count), ("page", page)]:
                plan = conn.execute(
                    "EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) " + query, args
                ).fetchone()["QUERY PLAN"][0]
                result[label][key + "_ms"] = plan["Execution Time"]
                result[label][key + "_plan"] = plan
        result["data_bytes"] = conn.execute(
            "SELECT pg_total_relation_size('external_vacancies') AS n"
        ).fetchone()["n"]
        result["process_peak_mib"] = round(
            resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1
        )
        result["db_bytes"] = conn.execute(
            "SELECT pg_database_size(current_database()) AS n"
        ).fetchone()["n"]
        print(
            "M11 BENCH",
            n,
            json.dumps(
                {
                    k: (
                        {a: b for a, b in v.items() if not a.endswith("_plan")}
                        if isinstance(v, dict)
                        else v
                    )
                    for k, v in result.items()
                }
            ),
            flush=True,
        )
    return report


if __name__ == "__main__":
    main()
