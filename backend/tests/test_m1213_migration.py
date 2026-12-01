from pathlib import Path

import psycopg
from psycopg import sql
from test_discovery import catalog
from test_trust import schema as schema

from app.db.migrate import migrate


def test_m11_and_m12_records_survive_repeated_upgrade(schema):
    scripts = sorted((Path(__file__).parents[1] / "app/db/migrations").glob("*.sql"))

    def apply(conn, script):
        conn.execute(script.read_text(encoding="utf-8"))
        conn.execute("INSERT INTO schema_migrations VALUES(%s)", (script.stem,))

    def snapshot(conn, tables):
        return {
            table: conn.execute(
                sql.SQL("SELECT to_jsonb(t)::text FROM {} t ORDER BY 1").format(
                    sql.Identifier(table)
                )
            ).fetchall()
            for table in tables
        }

    with psycopg.connect() as conn:
        conn.execute("CREATE TABLE schema_migrations(version text PRIMARY KEY)")
        for script in scripts:
            if int(script.name[:3]) <= 14:
                apply(conn, script)
    data = catalog.__wrapped__([101, 102])
    with psycopg.connect() as conn:
        case = conn.execute(
            "INSERT INTO portfolio_cases(owner_id) VALUES(101) RETURNING id"
        ).fetchone()[0]
        conn.execute("INSERT INTO resume_cases VALUES(101,%s,%s,0)", (data["rid"], case))
        conn.execute(
            "INSERT INTO portfolio_assets(case_id,mime,payload,size) "
            "VALUES(%s,'image/jpeg','photo',5)",
            (case,),
        )
        candidate_resume = conn.execute(
            "INSERT INTO resumes(telegram_id) VALUES(102) RETURNING id"
        ).fetchone()[0]
        iid = conn.execute(
            "INSERT INTO interactions(candidate_id,employer_id,resume_id,offer_id,"
            "team_id,direction,status,offer_snapshot,resume_snapshot,resume_title) "
            "VALUES(102,101,%s,%s,%s,'application','discussion','{}','{}','Инженер') "
            "RETURNING id",
            (candidate_resume, data["top"], data["team"]),
        ).fetchone()[0]
        conn.execute(
            "INSERT INTO interaction_events(interaction_id,actor,kind,status) "
            "VALUES(%s,'employer','accept','discussion')",
            (iid,),
        )
        conn.execute(
            "INSERT INTO interaction_contacts(interaction_id,side,username) "
            "VALUES(%s,'candidate','private_contact')",
            (iid,),
        )
        conn.execute(
            "INSERT INTO favorites(owner_id,mode,offer_id) VALUES(102,'work',%s)", (data["top"],)
        )
        conn.execute("INSERT INTO trust_roles VALUES(101,'admin')")
        external = conn.execute(
            "INSERT INTO external_vacancies(source,external_id,employer,fields,url,group_key,"
            "state,valid_until) VALUES('jobicy','upgrade','Команда','{\"title\":\"Инженер\"}',"
            "'https://jobicy.com/jobs/upgrade','upgrade','active',now()+interval '1 day') "
            "RETURNING id"
        ).fetchone()[0]
        tables = [
            r[0]
            for r in conn.execute(
                "SELECT tablename FROM pg_tables WHERE schemaname=current_schema() "
                "AND tablename<>'schema_migrations' ORDER BY tablename"
            )
        ]
        old = snapshot(conn, tables)
        apply(conn, next(s for s in scripts if s.name.startswith("015_")))
        assert snapshot(conn, tables) == old
        assert conn.execute("SELECT count(*) FROM notifications").fetchone() == (1,)
        assert conn.execute("SELECT count(*) FROM notification_deliveries").fetchone() == (0,)
        assert conn.execute("SELECT count(*) FROM discovery_changes").fetchone() == (0,)
        search = conn.execute(
            "INSERT INTO saved_searches(owner_id,mode,name,filters,active,notify) "
            "VALUES(102,'work','Поиск','{\"q\":\"Инженер\"}',true,false) RETURNING id"
        ).fetchone()[0]
        conn.execute("INSERT INTO notification_preferences(owner_id,work) VALUES(102,'weekly')")
        item = conn.execute(
            "INSERT INTO recommendation_items(owner_id,mode,identity_key,kind,target,announced) "
            "VALUES(102,'work','external:upgrade','external',%s,true) RETURNING id",
            (external,),
        ).fetchone()[0]
        conn.execute("INSERT INTO search_matches(search_id,item_id) VALUES(%s,%s)", (search, item))
        tables += [
            "saved_searches",
            "notification_preferences",
            "recommendation_items",
            "search_matches",
            "notifications",
            "notification_deliveries",
        ]
        before = snapshot(conn, tables)
    migrate()
    migrate()
    with psycopg.connect() as conn:
        assert snapshot(conn, tables) == before
        assert conn.execute("SELECT sales,enforce,realm FROM billing_config").fetchone() == (
            False,
            False,
            "production",
        )
        assert conn.execute("SELECT count(*) FROM billing_orders").fetchone() == (0,)
        assert conn.execute("SELECT count(*) FROM billing_payments").fetchone() == (0,)
        assert conn.execute(
            "SELECT count(*) FROM billing_versions WHERE plan='plus'"
        ).fetchone() == (0,)
        assert conn.execute("SELECT count(*) FROM schema_migrations").fetchone() == (len(scripts),)
