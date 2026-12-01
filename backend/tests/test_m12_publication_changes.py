from test_discovery import catalog as catalog
from test_m12_recommendations import api, db, new_external, run_search, saved
from test_trust import owners as owners
from test_trust import schema as schema


def test_new_case_on_existing_resume_and_changed_external_salary(catalog):
    work = api(catalog["other"])
    hire = api(catalog["auth"])
    with db() as c:
        saved(hire, mode="hire", filters={"case_terms": "витрина"})
        saved(
            work,
            filters={
                "salary": 100,
                "salary_mode": "guaranteed",
                "currency": "RUB",
                "tax": "gross",
                "period": "месяц",
                "origin": "jobicy",
            },
        )
        new_external(
            c,
            "raise",
            "raise",
            {"minimum": "90", "unit": "месяц", "currency": "RUB", "tax": "gross"},
        )
        run_search(c)
        assert not c.execute("SELECT id FROM recommendation_items").fetchall()
        cv = catalog["rid"]
        case = c.execute(
            
                "INSERT INTO portfolio_cases(owner_id,status,search_text,published_at) "
                "VALUES(101,'published','витрина',now()) RETURNING id"
            
        ).fetchone()["id"]
        c.execute(
            "INSERT INTO resume_cases(owner_id,resume_id,case_id,position) VALUES(101,%s,%s,0)",
            (cv, case),
        )
        c.execute(
            
                "UPDATE external_vacancies SET "
                "fields=jsonb_set(fields,'{salary,minimum}','\"120\"'),group_key='changed' WHERE "
                "external_id='raise'"
            
        )
        run_search(c)
        assert c.execute("SELECT count(*) AS n FROM recommendation_items").fetchone()["n"] == 2
        c.execute(
            
                "UPDATE external_vacancies SET "
                "group_key='changed-again',fields=fields||'{\"brief\":\"обновлено\"}' WHERE "
                "external_id='raise'"
            
        )
        run_search(c)
        assert c.execute("SELECT count(*) AS n FROM recommendation_items").fetchone()["n"] == 2
