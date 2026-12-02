"""Run only on an isolated test database. EXPLAIN uses the production query builder."""

import json
import os
import secrets
from pathlib import Path
from statistics import median

import psycopg
from psycopg import sql

from app.db.migrate import migrate
from app.discovery.models import OfferQuery, ResumeQuery
from app.discovery.search import queries

RESUMES = """
INSERT INTO resumes(telegram_id,status,published_at,data)
SELECT 1+n%%1000,CASE WHEN n%%10=0 THEN 'draft' ELSE 'published' END,
     CASE WHEN n%%10<>0 THEN now()-n*interval '1 minute' END,
     jsonb_build_object('position',CASE WHEN n%%199=0 THEN 'C++ инженер' ELSE 'Разработчик' END,
      'first_name','Имя','last_name','Фамилия','skills',jsonb_build_array('SQL','React'),
      'specialization','Разработка','formats','["remote"]'::jsonb,'employment','["full"]'::jsonb,
      'salary',150000+n,'currency','RUB','tax','net','salary_period','месяц')
FROM generate_series(%(lo)s::int,%(hi)s::int) n
"""
OFFERS = """
INSERT INTO offers(team_id,kind,status,published_at,expires_at,data)
SELECT md5((1+n%%100)::text)::uuid,'job',CASE WHEN n%%10=0 THEN 'draft' ELSE 'published' END,
      now()-n*interval '1 minute', CASE WHEN n%%11=0 THEN now()-interval '1 hour'
           ELSE now()+interval '30 days' END,
      jsonb_build_object('title',CASE WHEN n%%199=0 THEN 'C++ инженер' ELSE 'Разработчик' END,
      'direction','Разработка','required_skills','SQL React','work_format','remote',
      'steps','[]'::jsonb,'salary',jsonb_build_object('minimum',(150000+n)::text,
      'maximum',(180000+n)::text,
      'currency','RUB','tax','net','unit','месяц'))
FROM generate_series(%(lo)s::int,%(hi)s::int) n
"""


def measure(conn, q, legacy=False):
    count, page, args = queries(q)
    if legacy:
        count = count.replace("catalog_resumes", "legacy_catalog_resumes")
        page = page.replace("catalog_resumes", "legacy_catalog_resumes")
    result = {}
    for key, statement in (("count", count), ("page", page)):
        runs = []
        for _ in range(3):
            plan = conn.execute(
                "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + statement, args
            ).fetchone()[0][0]
            runs.append(plan["Execution Time"])
        result[key] = {"median_ms": median(runs), "runs_ms": runs, "plan": plan}
    return result


def main():
    if (
        os.environ.get("PROFILE_TEST_DATABASE") != "1"
        or os.environ.get("PGDATABASE") != "profile_test"
    ):
        raise RuntimeError("Requires the isolated profile_test database")
    schema = "bench_" + secrets.token_hex(8)
    with psycopg.connect(autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        try:
            os.environ["PGOPTIONS"] = f"-c search_path={schema}"
            migrate()
            report = {}
            with psycopg.connect(autocommit=True) as conn:
                conn.execute(
                    "INSERT INTO participant_accounts(telegram_id) SELECT generate_series(1,1000)"
                )
                conn.execute("""INSERT INTO communication_capacity(scope,slots,paused)
                    SELECT 'p:'||n,10,true FROM generate_series(20,1000,20) n""")
                conn.execute("ANALYZE communication_capacity")
                conn.execute("""CREATE TEMP VIEW legacy_catalog_resumes AS
                    SELECT * FROM published_resumes WHERE id NOT IN (
                        SELECT r.id FROM communication_unavailable u JOIN resumes r
                        ON u.scope='p:'||r.telegram_id)""")
                conn.execute("""INSERT INTO teams(id,owner_id,kind,status,published_at,data)
                    SELECT md5(n::text)::uuid,1,'startup','published',now(),
                           jsonb_build_object('name','Студия '||n) FROM generate_series(1,100) n""")
                previous = 0
                for n in (1000, 10000, 100000):
                    for stmt in (RESUMES, OFFERS):
                        conn.execute(stmt, {"lo": previous + 1, "hi": n})
                    for table in ("resumes", "offers", "teams"):
                        conn.execute(sql.SQL("VACUUM (ANALYZE) {}").format(sql.Identifier(table)))
                    previous = n
                    cases = {
                        "offer_text": OfferQuery(q="c++ инж"),
                        "resume_text": ResumeQuery(q="c++ инж"),
                        "offer_new": OfferQuery(sort="new"),
                        "resume_new": ResumeQuery(sort="new"),
                    }
                    report[n] = {}
                    for name, q in cases.items():
                        results = measure(conn, q)
                        report[n][name] = results
                        print(
                            f"M6-BENCH {n} {name} count={results['count']['median_ms']:.3f} "
                            f"page={results['page']['median_ms']:.3f}",
                            flush=True,
                        )
                    if n == 100000:
                        q = cases["resume_new"]
                        count, page, args = queries(q)
                        for statement in (count, page):
                            old = statement.replace("catalog_resumes", "legacy_catalog_resumes")
                            expected = conn.execute(old, args).fetchall()
                            assert conn.execute(statement, args).fetchall() == expected
                        old_plan = measure(conn, q, legacy=True)
                        report[n]["resume_new_legacy"] = old_plan
                        for key in ("count", "page"):
                            new = report[n]["resume_new"][key]
                            print(
                                f"MVP-CATALOG {key}: {old_plan[key]['median_ms']:.3f} -> "
                                f"{new['median_ms']:.3f} ms",
                                flush=True,
                            )
            out = Path("test-results/discovery-plans.json")
            out.parent.mkdir(exist_ok=True)
            out.write_text(json.dumps(report, ensure_ascii=False), encoding="utf-8")
        finally:
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))


if __name__ == "__main__":
    main()
