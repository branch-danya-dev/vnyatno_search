"""Run with python -m app.aggregation.worker. Each committed page is a restart checkpoint."""

import argparse
import os
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.aggregation.adapters import ADAPTERS
from app.aggregation.network import SourceError
from app.aggregation.normalize import normalize
from app.db.migrate import migrate

UPSERT = """
WITH batch AS (
 SELECT b.* FROM jsonb_to_recordset(%(batch)s) AS b(key text,employer text,fields jsonb,url text,
 apply text,"group" text,original boolean,published timestamptz,deadline timestamptz)
 WHERE NOT EXISTS(SELECT 1 FROM vacancy_takedowns t WHERE t.source=%(source)s AND
 t.external_key=encode(sha256(convert_to(b.key,'UTF8')),'hex'))
), changed AS (
 INSERT INTO external_vacancies AS
v(source,external_id,employer,fields,url,apply_url,group_key,original,
 published_at,deadline,valid_until,state,seen_run)
 SELECT %(source)s,key,employer,fields,url,apply,"group",original,published,deadline,
 now()+make_interval(hours=>%(ttl)s),'active',%(run)s FROM batch
 ON CONFLICT(source,external_id) DO UPDATE SET employer=excluded.employer,fields=excluded.fields,
 url=excluded.url,apply_url=excluded.apply_url,group_key=excluded.group_key,original=excluded.original,
 published_at=excluded.published_at,deadline=excluded.deadline,checked_at=now(),
 valid_until=excluded.valid_until,state='active',seen_run=excluded.seen_run,
 updated_at=CASE WHEN
(v.employer,v.fields,v.url,v.apply_url,v.group_key,v.state,v.published_at,v.deadline)
 IS DISTINCT FROM
(excluded.employer,excluded.fields,excluded.url,excluded.apply_url,excluded.group_key,
 'active'::text,excluded.published_at,excluded.deadline) THEN now() ELSE v.updated_at END
 RETURNING WITH (OLD AS o, NEW AS n) o.id IS NULL AS added,
 o.id IS NOT NULL AND n.updated_at IS DISTINCT FROM o.updated_at AS modified,n.group_key,n.id
) SELECT count(*) FILTER(WHERE added) AS inserted,count(*) FILTER(WHERE modified) AS updated,
 count(*) FILTER(WHERE added AND EXISTS(SELECT 1 FROM external_vacancies p WHERE
 p.group_key=changed.group_key AND p.source<>%(source)s AND p.state='active')) AS duplicates FROM
changed
"""


def json_date(value):
    return value.isoformat() if isinstance(value, datetime) else value


def apply_page(conn, source, run, records):
    keyed = {r["key"]: r for r in records}
    closed = [r["key"] for r in keyed.values() if r["closed"]]
    live = [{k: json_date(v) for k, v in r.items()} for r in keyed.values() if not r["closed"]]
    shared = sorted({r["group"] for r in live if r.get("shared")})
    if shared:
        conn.execute(
            """SELECT pg_advisory_xact_lock(hashtextextended(g,1102))
            FROM (SELECT unnest(%s::text[]) AS g ORDER BY g) ordered""",
            (shared,),
        ).fetchall()
    counts = conn.execute(
        UPSERT, dict(source=source["code"], ttl=source["ttl_hours"], run=run, batch=Jsonb(live))
    ).fetchone()
    if live:
        # A listing keeps its active restriction when updated terms change the duplicate key.
        # Also bind newly discovered copies to the measure before their own terms can change.
        conn.execute(
            """INSERT INTO external_limit_groups
            SELECT DISTINCT b.limit_id,v.group_key FROM external_vacancies v
            JOIN external_limit_listings b ON (b.source,b.external_key)=(v.source,v.external_key)
            JOIN trust_active_limits l ON l.id=b.limit_id
            WHERE v.source=%s AND v.external_id=ANY(%s) ON CONFLICT DO NOTHING""",
            (source["code"], [r["key"] for r in live]),
        )
        conn.execute(
            """INSERT INTO external_limit_listings
            SELECT DISTINCT g.limit_id,v.source,v.external_key FROM external_vacancies v
            JOIN external_limit_groups g ON g.group_key=v.group_key
            JOIN trust_active_limits l ON l.id=g.limit_id
            WHERE v.group_key=ANY(%s) ON CONFLICT DO NOTHING""",
            ([r["group"] for r in live],),
        )
        conn.execute(
            """UPDATE external_vacancies SET has_peers=true
            WHERE NOT has_peers AND group_key IN (SELECT group_key FROM external_vacancies
            WHERE group_key=ANY(%s) AND state='active' GROUP BY group_key HAVING count(*)>1)""",
            ([r["group"] for r in live],),
        )
    counts["closed"] = conn.execute(
        "UPDATE external_vacancies SET "
        "state='removed',checked_at=now(),updated_at=now(),seen_run=%s "
        "WHERE source=%s AND external_id=ANY(%s) AND state<>'removed'",
        (run, source["code"], closed),
    ).rowcount
    counts["duplicates"] += len(records) - len(keyed)
    return counts


def maintain(conn):
    conn.execute(
        "UPDATE external_vacancies SET state='expired' WHERE state IN ('active','stale') "
        "AND (deadline<=now() OR valid_until<=now())"
    )
    conn.execute(
        "DELETE FROM external_vacancies WHERE state IN ('expired','removed','stale') "
        "AND greatest(checked_at,updated_at,valid_until)<now()-interval '30 days'"
    )
    conn.execute("DELETE FROM vacancy_runs WHERE ended_at<now()-interval '90 days'")


def process(conn, code, mode=None):
    if not conn.execute("SELECT pg_try_advisory_lock(1101,hashtext(%s)) AS ok", (code,)).fetchone()[
        "ok"
    ]:
        return False
    try:
        return sync(conn, code, mode)
    finally:
        conn.execute("SELECT pg_advisory_unlock(1101,hashtext(%s))", (code,))


def run_allowed(conn, code, rid):
    current = conn.execute(
        "SELECT status,permission FROM vacancy_sources WHERE code=%s FOR UPDATE", (code,)
    ).fetchone()
    if (
        current["status"] in ("active", "error")
        and current["permission"] == "confirmed"
        and conn.execute(
            "SELECT 1 FROM vacancy_runs WHERE id=%s AND state='running'", (rid,)
        ).fetchone()
    ):
        return True
    conn.execute("UPDATE vacancy_runs SET state='cancelled',ended_at=now() WHERE id=%s", (rid,))
    return False


def sync(conn, code, mode):
    with conn.transaction():
        source = conn.execute(
            "SELECT *,coalesce(retry_at>now(),false) AS cooling FROM vacancy_sources "
            "WHERE code=%s FOR UPDATE",
            (code,),
        ).fetchone()
        if (
            not source
            or source["cooling"]
            or source["permission"] != "confirmed"
            or source["status"] not in ("active", "error")
        ):
            return False
        run = conn.execute(
            "SELECT * FROM vacancy_runs WHERE source=%s AND state IN ('queued','running')", (code,)
        ).fetchone()
        if not run:
            if (
                not mode
                and not conn.execute(
                    "SELECT next_due<=now() AS due FROM vacancy_sources WHERE code=%s", (code,)
                ).fetchone()["due"]
            ):
                return False
            mode = mode or (
                "delta"
                if source["adapter"] in ("fixture", "partner_delta") and source["checkpoint"]
                else "full"
            )
            run = conn.execute(
                "INSERT INTO vacancy_runs(source,mode,watermark) VALUES(%s,%s,%s) RETURNING *",
                (code, mode, source["checkpoint"]),
            ).fetchone()
        conn.execute("UPDATE vacancy_runs SET state='running' WHERE id=%s", (run["id"],))
        conn.execute("UPDATE vacancy_sources SET last_attempt=now() WHERE code=%s", (code,))
    cursor = run["cursor"]
    try:
        adapter = ADAPTERS[source["adapter"]]
        while True:
            remaining = conn.execute(
                "SELECT extract(epoch FROM last_fetch + "
                "make_interval(secs=>gap_seconds)-clock_timestamp()) AS delay "
                "FROM vacancy_sources WHERE code=%s",
                (code,),
            ).fetchone()["delay"]
            if remaining and remaining > 0:
                time.sleep(float(remaining))
            with conn.transaction():
                # The source may have been stopped during the rate-limit wait.
                if not run_allowed(conn, code, run["id"]):
                    return False
                conn.execute(
                    "UPDATE vacancy_sources SET last_fetch=clock_timestamp() WHERE code=%s",
                    (code,),
                )
            page = adapter(
                code,
                cursor,
                run["mode"],
                run["page_cursor"] if source["adapter"] == "jobicy" else run["watermark"],
            )
            if not isinstance(page.rows, list) or len(page.rows) > 1000 or cursor >= 100000:
                raise SourceError("page_limit")
            rows = []
            for record in page.rows:
                try:
                    rows.append(normalize(record, code, source["domains"]))
                except SourceError:
                    continue
            invalid = len(page.rows) - len(rows)
            run["invalid"] += invalid
            with conn.transaction():
                if not run_allowed(conn, code, run["id"]):
                    return False
                counts = apply_page(conn, source, run["id"], rows)
                if not page.more and run["mode"] == "full" and not run["invalid"]:
                    counts["closed"] += conn.execute(
                        "UPDATE external_vacancies SET state='stale',updated_at=now() "
                        "WHERE source=%s AND state='active' AND seen_run IS DISTINCT FROM %s",
                        (code, run["id"]),
                    ).rowcount
                conn.execute(
                    "UPDATE vacancy_runs SET "
                    "cursor=cursor+1,inserted=inserted+%(inserted)s,updated=updated+%(updated)s,"
                    "duplicates=duplicates+%(duplicates)s,closed=closed+%(closed)s,"
                    "seen=seen+%(seen)s,invalid=invalid+%(invalid)s,page_cursor=%(token)s "
                    "WHERE id=%(rid)s",
                    counts
                    | {
                        "seen": len(page.rows),
                        "invalid": invalid,
                        "rid": run["id"],
                        "token": page.next_cursor,
                    },
                )
                if not page.more and run["invalid"]:
                    conn.execute(
                        "UPDATE vacancy_runs SET "
                        "state='failed',ended_at=now(),error='invalid_records' WHERE id=%s",
                        (run["id"],),
                    )
                    conn.execute(
                        "UPDATE vacancy_sources SET "
                        "status='error',failure='invalid_records',"
                        "retry_at=now()+interval '1 minute',next_due=now()+"
                        "make_interval(hours=>interval_hours) WHERE code=%s",
                        (code,),
                    )
                    return False
                if not page.more:
                    conn.execute(
                        "UPDATE vacancy_runs SET state='ok',ended_at=now() WHERE id=%s",
                        (run["id"],),
                    )
                    conn.execute(
                        "UPDATE vacancy_sources SET "
                        "status='active',last_success=now(),failure=NULL,retry_at=NULL,"
                        "checkpoint=coalesce(%s,checkpoint),"
                        "next_due=now()+make_interval(hours=>interval_hours) WHERE code=%s",
                        (page.watermark, code),
                    )
                    return True
            run["page_cursor"] = page.next_cursor
            cursor += 1

    except (SourceError, OSError, ValueError, TypeError, KeyError, IndexError) as error:
        label = error.code if isinstance(error, SourceError) else "adapter_data"
        with conn.transaction():
            conn.execute(
                "UPDATE vacancy_runs SET state='failed',ended_at=now(),error=%s WHERE id=%s",
                (label, run["id"]),
            )
            attempts = conn.execute(
                "SELECT count(*) AS n FROM vacancy_runs WHERE source=%s AND state='failed' "
                "AND started_at>=coalesce(%s,now()-interval '1 day')",
                (code, source["last_success"]),
            ).fetchone()["n"]
            retry = max(min(14400, 30 * 2 ** min(attempts, 9)), getattr(error, "retry", 0))
            conn.execute(
                "UPDATE vacancy_sources SET "
                "status='error',failure=%s,next_due=now()+make_interval(secs=>%s),"
                "retry_at=now()+make_interval(secs=>%s) "
                "WHERE code=%s AND status IN ('active','error')",
                (label, min(retry, 2147483647), min(retry, 2147483647), code),
            )
        return False


def tick(conn):
    maintain(conn)
    candidates = conn.execute(
        "SELECT code FROM vacancy_sources WHERE permission='confirmed' AND "
        "status IN ('active','error') "
        "AND (next_due<=now() OR EXISTS(SELECT 1 FROM vacancy_runs WHERE "
        "source=code AND state IN ('queued','running'))) "
        "AND (adapter<>'fixture' OR %s) ORDER BY next_due,code",
        (os.getenv("AGGREGATION_FIXTURES") == "1",),
    ).fetchall()

    def consume(row):
        with psycopg.connect(row_factory=dict_row, autocommit=True) as worker:
            process(worker, row["code"])

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(consume, candidates))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--recommendations", action="store_true")
    parser.add_argument("--source")
    parser.add_argument("--sample", action="store_true")
    args = parser.parse_args()
    migrate()
    with psycopg.connect(row_factory=dict_row, autocommit=True) as conn:
        if args.source:
            ok = process(conn, args.source, "sample" if args.sample else "full")
            raise SystemExit(0 if ok else 1)
        while True:
            if args.recommendations:
                from app.recommendations.worker import tick as recommendation_tick

                recommendation_tick(conn)
            else:
                tick(conn)
            if args.once:
                return
            time.sleep(2 if args.recommendations else 20)


if __name__ == "__main__":
    main()
