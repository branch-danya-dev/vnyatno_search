import asyncio
import os
import secrets
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import psycopg
import pytest
from httpx import ASGITransport, AsyncClient
from psycopg import sql
from test_discovery import catalog as catalog

from app.account.models import TelegramUser
from app.account.repository import start_session
from app.db.migrate import migrate
from app.main import app

BASE = "/api/v1/trust"


@pytest.fixture
def schema(monkeypatch):
    if os.environ.get("PROFILE_TEST_DATABASE") != "1":
        pytest.skip("isolated PostgreSQL required")
    name = "trust_" + secrets.token_hex(8)
    with psycopg.connect(autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(name)))
        try:
            monkeypatch.setenv("PGOPTIONS", f"-c search_path={name}")
            yield
        finally:
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(name)))


@pytest.fixture
def owners(schema):
    migrate()
    return [101, 102]


@pytest.fixture
def actors(catalog, client):
    def token(uid):
        return {
            "Authorization": "Bearer "
            + start_session(TelegramUser(id=uid, first_name="Тест"), 600).access_token
        }

    auth = {
        "source": catalog["auth"],
        "reporter": catalog["other"],
        "moderator": token(103),
        "admin": token(104),
        "third": token(105),
    }
    with psycopg.connect() as conn:
        conn.execute("INSERT INTO trust_roles VALUES (103,'moderator'),(104,'admin')")

    async def api(method, path, who="reporter", body=None, code=200):
        r = await client.request(
            method,
            path if path.startswith("/api/") else BASE + path,
            headers=auth.get(who, {}),
            json=body,
        )
        assert r.status_code == code, (method, path, r.text)
        return r.json() if r.content else None

    return api, auth


def run(query, *args):
    with psycopg.connect() as conn:
        row = conn.execute(query, args)
        return row.fetchall() if row.description else None


@pytest.mark.anyio
async def test_rules_roles_verification_and_privacy(actors, catalog):
    hit, _ = actors
    await hit("GET", "/me", "anonymous", code=401)
    await hit("GET", "/staff/audit", "reporter", code=403)
    uid = run("SELECT id FROM participant_accounts WHERE telegram_id=105")[0][0]
    await hit("PUT", f"/staff/roles/{uid}", "moderator", {"role": "admin"}, 403)
    await hit("PUT", f"/staff/roles/{uid}", "admin", {"role": "moderator"})
    await hit("GET", "/staff/audit", "third")
    await hit("PUT", f"/staff/roles/{uid}", "admin", {"role": "member"})
    await hit("GET", "/staff/audit", "third", code=403)
    assert not (await hit("GET", "/rules"))["acknowledged"]
    assert (await hit("PUT", "/rules/1/ack"))["acknowledged"]
    run(
        "INSERT INTO trust_rules(version,acknowledgement,body) VALUES(2,1,'Правка'),(3,3,'Новые "
        "правила')"
    )
    assert not (await hit("GET", "/rules"))["acknowledged"]
    await hit("PUT", "/rules/1/ack", code=409)
    await hit("PUT", "/rules/3/ack")
    path = "/teams/" + catalog["team"]
    await hit("POST", path + "/verification", body={"evidence": "Чужой проект"}, code=404)
    r = await hit(
        "POST",
        path + "/verification",
        "source",
        {"evidence": "Приватное подтверждение связи с репозиторием."},
        201,
    )
    cmd = "/staff/requests/" + r["id"] + "/decision"
    await hit("GET", "/requests/" + r["id"], code=404)
    assert (await hit("GET", path))["verification"] == {"status": "unverified"}

    async def decide(version, action, **kw):
        return await hit(
            "POST",
            cmd,
            "moderator",
            {
                "version": version,
                "action": action,
                "reason": "Проверены относящиеся сведения.",
                **kw,
            },
        )

    r = await decide(r["revision"], "awaiting_information")
    await hit("POST", "/requests/" + r["id"] + "/reply", "third", {"text": "Чужой ответ"}, 404)
    r = await hit(
        "POST", "/requests/" + r["id"] + "/reply", "source", {"text": "Публичный сайт проекта."}
    )
    r = await decide(r["revision"], "rejected")
    dossier = await hit("GET", "/staff/requests/" + r["id"], "moderator")
    assert dossier["messages"] and dossier["history"][-1]["actor"]
    assert dossier["history"][0]["actor"] is None
    own_path = "/requests/" + r["id"]
    assert all(not e["actor"] for e in (await hit("GET", own_path, "source"))["history"])
    run("UPDATE trust_requests SET updated_at=now()-interval '181 days' WHERE id=%s", r["id"])
    expired = await hit("GET", own_path, "source")
    assert expired["messages"] == [] and expired["history"][-1]["status"] == "rejected"
    r = await hit(
        "POST", path + "/verification", "source", {"evidence": "Новый проверяемый факт."}, 201
    )
    cmd = "/staff/requests/" + r["id"] + "/decision"
    await hit(
        "POST",
        cmd,
        "moderator",
        {"version": 1, "action": "verified", "scope": "organization", "reason": "Проверено"},
        422,
    )
    r = await decide(1, "verified", scope="representative")
    assert (await hit("GET", path))["verification"] == {
        "status": "verified",
        "scope": "representative",
    }
    await decide(r["revision"], "revoked")
    assert (await hit("GET", path, "source"))["verification"]["status"] == "revoked"
    assert (await hit("GET", path))["verification"] == {"status": "unverified"}
    with pytest.raises(psycopg.Error):
        run("UPDATE trust_events SET reason='changed'")
    with pytest.raises(psycopg.Error):
        run("DELETE FROM trust_events")


@pytest.mark.anyio
async def test_reports_visibility_appeals_concurrency_expiration(actors, catalog):
    hit, auth = actors
    first = catalog["top"]
    other = catalog["project"]
    body = {
        "kind": "offer",
        "target": first,
        "category": "pay",
        "description": "Confidential reporter narrative",
    }
    await hit("POST", "/reports", body=body | {"role": "moderator"}, code=422)
    await hit("POST", "/reports", body=body | {"interaction_id": str(uuid4())}, code=404)
    await hit("POST", "/reports", "source", body, 422)
    row = await hit("POST", "/reports", body=body, code=201)
    await hit("POST", "/reports", body=body, code=409)
    path = "/staff/requests/" + row["id"]
    await hit("GET", "/requests/" + row["id"], "source", code=404)
    request = {"version": 1, "action": "confirmed", "reason": "Несоответствие оплаты подтверждено."}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        responses = await asyncio.gather(
            *(
                client.post(BASE + path + "/decision", json=request, headers=auth["moderator"])
                for _ in range(2)
            )
        )
        assert sorted(r.status_code for r in responses) == [200, 409]
    assert (await hit("GET", "/me", "source"))["limits"] == []
    await hit("PUT", "/api/v1/me/favorites/work/offer/" + first)
    hidden = await hit(
        "POST",
        path + "/measures",
        "moderator",
        {"kind": "hide", "version": 2, "reason": "Условия требуют уточнения."},
        201,
    )
    me = await hit("GET", "/me", "source")
    assert (
        "Confidential" not in str(me) and "applicant" not in str(me) and "moderator" not in str(me)
    )
    await hit("GET", "/api/v1/offers/" + first, code=404)
    await hit("GET", "/api/v1/offers/" + other)
    assert (await hit("GET", "/api/v1/me/favorites/work"))["items"][0]["item"] is None
    await hit("POST", "/limits/" + hidden["id"] + "/appeal", "third", {"text": "Не моё"}, 404)
    appeal = await hit(
        "POST", "/limits/" + hidden["id"] + "/appeal", "source", {"text": "Сведения уточнены."}, 201
    )
    reporter_account = run("SELECT id FROM participant_accounts WHERE telegram_id=102")[0][0]
    await hit("PUT", f"/staff/roles/{reporter_account}", "admin", {"role": "moderator"})
    await hit("GET", "/staff/requests/" + appeal["id"], "reporter", code=403)
    await hit(
        "POST",
        "/staff/limits/" + hidden["id"] + "/cancel",
        "reporter",
        {"reason": "Собственное обращение."},
        403,
    )
    assert (await hit("GET", "/staff/requests?kind=appeal", "reporter"))["items"] == []
    assert (await hit("GET", "/staff/limits", "reporter"))["items"] == []
    await hit(
        "POST",
        "/staff/requests/" + appeal["id"] + "/decision",
        "moderator",
        {"action": "overturned", "version": 1, "reason": "После проверки мера снята."},
    )
    assert (await hit("GET", "/api/v1/me/favorites/work"))["items"][0]["item"]["id"] == first
    ends = (datetime.now(UTC) + timedelta(days=1)).isoformat()
    for version, kind in enumerate(
        ["publication", "applications", "invitations", "account", "warning", "suspend_team"],
        start=3,
    ):
        limit = await hit(
            "POST",
            path + "/measures",
            "moderator",
            {
                "kind": kind,
                "reason": "Временная мера по решению.",
                "version": version,
                "ends_at": ends,
            },
            201,
        )
        if kind == "publication":
            await hit(
                "POST",
                f"/api/v1/me/resumes/{catalog['draft']}/actions/publish?version=1",
                "source",
                code=403,
            )
        if kind in ("applications", "invitations"):
            await hit(
                "POST",
                "/api/v1/interactions",
                "source",
                {
                    "direction": "application" if kind == "applications" else "invitation",
                    "request_id": str(uuid4()),
                    "offer_id": first,
                    "team_id": catalog["team"],
                    "resume_id": catalog["rid"],
                    "offer_revision": 1,
                    "resume_revision": 1,
                    "confirmed": True,
                },
                403,
            )
        if kind == "suspend_team":
            await hit("GET", "/api/v1/offers/" + other, code=404)
            await hit("GET", "/api/v1/teams/" + catalog["team"], code=404)
            await hit("GET", "/api/v1/resumes/" + catalog["rid"])
        run(
            "UPDATE trust_limits SET starts_at=now()-interval '2 hours',ends_at=now()-interval "
            "'1 hour' WHERE id=%s",
            limit["id"],
        )
    assert (await hit("GET", "/me", "source"))["limits"] == []
    await hit("GET", "/api/v1/offers/" + other)
    assert not (await hit("GET", "/staff/audit", "moderator"))["more"]


@pytest.mark.anyio
async def test_hidden_resume_and_team_media(actors, catalog, client):
    hit, auth = actors
    rid, team = catalog["rid"], catalog["team"]
    run("UPDATE teams SET logo=%s WHERE id=%s", b"test logo", team)
    resume = "/api/v1/resumes/" + rid
    logo = "/api/v1/teams/" + team + "/logo"
    for path in (resume + "/photo", logo):
        assert (await client.get(path, headers=auth["reporter"])).status_code == 200
    await hit("PUT", "/api/v1/me/favorites/hire/resume/" + rid)
    for kind, target, category in (
        ("resume", rid, "privacy"),
        ("team", team, "inaccurate"),
        ("offer", catalog["project"], "pay"),
    ):
        row = await hit(
            "POST",
            "/reports",
            body={"kind": kind, "target": target, "category": category},
            code=201,
        )
        path = "/staff/requests/" + row["id"]
        await hit(
            "POST",
            path + "/decision",
            "moderator",
            {"action": "confirmed", "version": 1, "reason": "Проверены материалы публикации."},
        )
        limit = await hit(
            "POST",
            path + "/measures",
            "moderator",
            {"kind": "hide", "version": 2, "reason": "Ограничен доступ к материалу."},
            201,
        )
        if kind == "resume":
            for endpoint in (resume, resume + "/photo", resume + "/portfolio"):
                await hit("GET", endpoint, code=404)
            rows = await hit("GET", "/api/v1/discovery/resumes")
            assert all(item["id"] != rid for item in rows["items"])
            assert (await hit("GET", "/api/v1/me/favorites/hire"))["items"][0]["item"] is None
            assert (await client.get(logo, headers=auth["reporter"])).status_code == 200
        elif kind == "team":
            await hit("GET", logo, code=404)
            await hit("GET", "/api/v1/offers/" + catalog["project"], code=404)
            await hit("GET", resume)
        else:
            await hit("GET", "/api/v1/offers/" + target, code=404)
            await hit("GET", "/api/v1/offers/" + catalog["top"])
        await hit(
            "POST",
            "/staff/limits/" + limit["id"] + "/cancel",
            "moderator",
            {"reason": "Проверка завершена, доступ восстановлен."},
        )
    for path in (resume + "/photo", logo):
        assert (await client.get(path, headers=auth["reporter"])).status_code == 200
    assert (await hit("GET", "/api/v1/me/favorites/hire"))["items"][0]["item"]["id"] == rid


@pytest.mark.anyio
async def test_case_report_evidence_requires_the_attached_resume(actors, catalog):
    hit, _ = actors
    tid = run("INSERT INTO teams(owner_id,kind) VALUES(102,'project') RETURNING id")[0][0]
    oid = run("INSERT INTO offers(team_id,kind) VALUES(%s,'job') RETURNING id", tid)[0][0]
    iid = run(
        "INSERT INTO interactions(candidate_id,employer_id,resume_id,offer_id,team_id,direction,"
        "offer_snapshot,resume_snapshot,resume_title) "
        "VALUES(101,102,%s,%s,%s,'application','{}','{}','Тест') RETURNING id",
        catalog["rid"],
        oid,
        tid,
    )[0][0]
    cid = run(
        "INSERT INTO portfolio_cases(owner_id,status,published_at) "
        "VALUES(101,'published',now()) RETURNING id"
    )[0][0]
    body = {
        "kind": "portfolio_case",
        "target": str(cid),
        "category": "rights",
        "interaction_id": str(iid),
    }
    await hit("POST", "/reports", "reporter", body, 404)
    run(
        "INSERT INTO resume_cases(owner_id,resume_id,case_id,position) VALUES(101,%s,%s,0)",
        catalog["rid"],
        cid,
    )
    await hit("POST", "/reports", "third", body, 404)
    await hit("POST", "/reports", "reporter", body, 201)


@pytest.mark.anyio
async def test_rate_limit_and_relevant_reputation(actors, catalog):
    hit, _ = actors
    tid = catalog["team"]
    for category in ["abuse", "spam", "privacy", "inaccurate", "rights"]:
        await hit(
            "POST",
            "/reports",
            body={"target": catalog["rid"], "kind": "resume", "category": category},
            code=201,
        )
    await hit(
        "POST",
        "/reports",
        body={"target": catalog["rid"], "kind": "resume", "category": "other"},
        code=429,
    )
    await hit("GET", "/api/v1/resumes/" + catalog["rid"])
    assert (await hit("GET", "/me", "source"))["limits"] == []

    candidate_resume = run("INSERT INTO resumes(telegram_id) VALUES(102) RETURNING id")[0][0]

    def interaction(index, status="pending", direction="application", age=15):
        oid = run("INSERT INTO offers(team_id,kind) VALUES(%s,'job') RETURNING id", tid)[0][0]
        created = datetime.now(UTC) - timedelta(days=age)
        iid = run(
            "INSERT INTO interactions(candidate_id,employer_id,resume_id,offer_id,team_id,"
            "direction,status,offer_snapshot,resume_snapshot,resume_title,created_at,due_at,"
            "ended_at,candidate_confirmed,employer_confirmed) "
            "VALUES(102,101,%s,%s,%s,%s,%s,'{}','{}','Роль',%s,%s,%s,%s,%s) RETURNING id",
            candidate_resume,
            oid,
            tid,
            direction,
            status,
            created,
            created + timedelta(hours=24),
            created + timedelta(days=2)
            if status in ("declined", "withdrawn", "completed")
            else None,
            status == "completed",
            status == "completed",
        )[0][0]
        run(
            "INSERT INTO interaction_events(interaction_id,actor,kind,status,created_at) "
            "VALUES(%s,'employer','review','reviewing',%s)",
            iid,
            created + timedelta(minutes=1),
        )
        if index < 8:
            run(
                "INSERT INTO interaction_events(interaction_id,actor,kind,status,created_at) "
                "VALUES(%s,'employer','decline','declined',%s)",
                iid,
                created + timedelta(hours=2 if index < 5 else 36),
            )

    for n in range(9):
        interaction(n, "declined" if n < 8 else "reviewing")
    metrics = (await hit("GET", "/teams/" + tid))["metrics"]
    assert metrics["received"] == 9 and metrics["response_pct"] is None
    interaction(9)
    interaction(10, "withdrawn")
    interaction(10, "completed", "invitation")
    interaction(0, "declined", age=91)
    metrics = (await hit("GET", "/teams/" + tid))["metrics"]
    assert metrics == dict(
        received=10,
        finished=9,
        cooperations=1,
        sufficient=True,
        response_pct=80,
        timely_pct=50,
        median_hours=2.0,
    )


def test_upgrade_preserves_m9_and_older_rows(schema):
    with psycopg.connect() as conn:
        conn.execute("CREATE TABLE schema_migrations(version text PRIMARY KEY)")
        for p in sorted((Path(__file__).parents[1] / "app/db/migrations").glob("*.sql")):
            if int(p.name[:3]) > 12:
                break
            conn.execute(p.read_text(encoding="utf-8"))
            conn.execute("INSERT INTO schema_migrations VALUES(%s)", (p.stem,))
        conn.execute("INSERT INTO participant_accounts(telegram_id) VALUES(101)")
        rid = conn.execute("INSERT INTO resumes(telegram_id) VALUES(101) RETURNING id").fetchone()[
            0
        ]
        conn.execute("INSERT INTO favorites(owner_id,mode,resume_id) VALUES(101,'hire',%s)", (rid,))

        tables = ("participant_accounts", "resumes", "favorites")
        columns = {}
        for table in tables:
            description = conn.execute(
                sql.SQL("SELECT * FROM {} LIMIT 0").format(sql.Identifier(table))
            ).description
            columns[table] = sql.SQL(",").join(sql.Identifier(c.name) for c in description)

        def snapshot():
            return [
                conn.execute(
                    sql.SQL("SELECT {} FROM {} ORDER BY 1").format(columns[t], sql.Identifier(t))
                ).fetchall()
                for t in tables
            ]

        before = snapshot()
        conn.commit()
        migrate()
        migrate()
        assert before == snapshot()
        assert conn.execute("SELECT count(*) FROM trust_events").fetchone() == (0,)
