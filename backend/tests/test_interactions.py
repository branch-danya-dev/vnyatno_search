import asyncio
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import psycopg
import pytest
from psycopg.types.json import Jsonb

from app.account.models import TelegramUser
from app.account.repository import start_session
from app.interaction.models import deadline
from app.resume.models import ResumeData

ROOT = "/api/v1/interactions"


@pytest.fixture
def actors(owners):
    candidate, employer = owners
    owners.append(candidate + 2)
    headers = [
        {
            "Authorization": "Bearer "
            + start_session(TelegramUser(id=u, first_name="Тест"), 600).access_token
        }
        for u in owners
    ]
    with psycopg.connect() as conn:

        def insert(sql, args):
            return str(conn.execute(sql + " RETURNING id", args).fetchone()[0])

        def team():
            return insert(
                "INSERT INTO teams(owner_id,kind,status,data,published_at) "
                "VALUES(%s,'project','published',%s,now())",
                (employer, Jsonb({"name": "Лаборатория"})),
            )

        tid, other = team(), team()
        data = {
            "title": "Инженер",
            "reply_time": "Два рабочих дня",
            "salary": {
                "minimum": "170000",
                "maximum": "190000",
                "currency": "RUB",
                "unit": "месяц",
                "tax": "net",
            },
        }

        def offer(t):
            return insert(
                "INSERT INTO offers(team_id,kind,status,data,published_at,expires_at) "
                "VALUES(%s,'job','published',%s,now(),now()+interval '10 days')",
                (t, Jsonb(data)),
            )

        oid, second = offer(tid), offer(other)

        def cv(uid, status, position):
            resume = ResumeData(
                first_name="Ира",
                last_name="Ли",
                position=position,
                skills=["SQL"],
                employment=["full"],
                formats=["remote"],
                no_experience=True,
            )
            return insert(
                "INSERT INTO resumes(telegram_id,status,data,published_at) VALUES "
                "(%s,%s,%s,CASE WHEN %s THEN now() END)",
                (uid, status, Jsonb(resume.model_dump()), status == "published"),
            )

        draft, public, own = (
            cv(candidate, "draft", "Менеджер"),
            cv(candidate, "published", "Аналитик"),
            cv(employer, "published", "Директор"),
        )
    return headers, dict(
        team_id=tid,
        offer_id=oid,
        resume_id=draft,
        other=other,
        second=second,
        public=public,
        own=own,
    )


def creation(d, direction="application", **updates):
    return (
        dict(
            direction=direction,
            team_id=d["team_id"],
            offer_id=d["offer_id"],
            resume_id=d["resume_id"] if direction == "application" else d["public"],
            request_id=str(uuid4()),
            confirmed=True,
            offer_revision=1,
            resume_revision=1,
            message="Есть интерес",
        )
        | updates
    )


@pytest.mark.anyio
async def test_application_history_access_and_completion(client, actors):
    (c, e, third), d = actors
    body = creation(d)

    async def hit(method, path, who, body=None, code=200):
        r = await client.request(method, path, headers=who, json=body)
        assert r.status_code == code, r.text
        return r.json() if r.content else None

    await hit("POST", ROOT, {}, body, 401)
    await hit("POST", ROOT, c, body | {"confirmed": False}, 422)
    await hit("POST", ROOT, c, body | {"resume_id": d["own"]}, 404)
    await hit("POST", ROOT, e, creation(d, resume_id=d["own"]), 409)
    await hit("POST", ROOT, third, creation(d, "invitation"), 404)
    assert (await hit("GET", ROOT + "/options?offer_id=" + d["offer_id"], c))["resumes"]
    assert not (await hit("GET", ROOT + "/options?offer_id=" + d["offer_id"], third))["resumes"]
    result = await hit("POST", ROOT, c, body)
    iid = result["id"]
    path = ROOT + "/" + iid
    assert (await hit("POST", ROOT, c, body))["id"] == iid
    await hit("POST", ROOT, c, body | {"message": "Другое"}, 409)
    await hit("GET", path, third, code=404)
    await hit("PUT", path + "/contact", third, {"username": "fixture_user", "version": 1}, 404)
    await hit("PUT", path + "/contact", c, {"username": "fixture_user", "version": 1}, 409)
    await hit("POST", path + "/actions", c, {"action": "accept", "version": 1}, 409)
    await hit("POST", path + "/actions", third, {"action": "review", "version": 1}, 404)
    await hit("GET", "/api/v1/resumes/" + d["resume_id"], e, code=404)
    row = await hit("GET", path, e)
    assert row["resume"]["data"]["position"] == "Менеджер" and not row["resume"]["has_photo"]
    assert row["due_at"] and not row["overdue"] and not row["contacts"]
    assert "telegram_id" not in str(row) and "candidate_id" not in str(row)
    team_path = "/api/v1/me/teams/" + d["team_id"] + "/offers/" + d["offer_id"] + "/interactions"
    await hit("GET", team_path, c, code=404)
    assert (await hit("GET", team_path + "?bucket=new&size=1", e))["items"][0]["id"] == iid
    await hit("GET", team_path.replace(d["team_id"], d["other"]), e, code=404)
    counts = "/api/v1/me/interactions/counts?team_id=" + d["team_id"]
    assert (await hit("GET", counts, e))["unread"] == 1
    await hit("POST", path + "/seen?through=" + str(row["history"][-1]["id"]), e)
    assert (await hit("GET", counts, e))["unread"] == 0
    with psycopg.connect() as conn:
        conn.execute(
            "UPDATE resumes SET data=jsonb_set(data,'{position}',to_jsonb('Новая'::text)),"
            "revision=revision+1 WHERE id=%s",
            (d["resume_id"],),
        )
        conn.execute(
            "UPDATE offers SET data=jsonb_set(data,'{salary,minimum}',to_jsonb('180000'::text)),"
            "revision=revision+1 WHERE id=%s",
            (d["offer_id"],),
        )
    row = await hit("GET", path, e)
    assert row["resume"]["data"]["position"] == "Менеджер"
    assert row["current"]["data"]["salary"]["minimum"] == "180000"
    assert row["original"]["data"]["salary"]["minimum"] == "170000"
    await hit(
        "DELETE", "/api/v1/me/resumes/" + d["resume_id"] + "?version=2&confirm=true", c, code=409
    )
    for act, version in (("review", 1), ("accept", 2)):
        await hit("POST", path + "/actions", e, {"action": act, "version": version})
    await hit("PUT", path + "/contact", c, {"username": "@candidate_test", "version": 3})
    assert (await hit("GET", path, e))["contacts"] == [
        {"side": "candidate", "username": "candidate_test"}
    ]
    await hit("PUT", path + "/contact", c, {"username": None, "version": 4})
    assert not (await hit("GET", path, e))["contacts"]
    await hit("PUT", path + "/contact", e, {"username": "employer_test", "version": 5})
    await hit("POST", path + "/actions", c, {"action": "complete", "version": 6})
    await hit("POST", path + "/actions", c, {"action": "complete", "version": 7}, 409)
    await hit("POST", path + "/actions", e, {"action": "complete", "version": 7})
    final = await hit("GET", path, e)
    assert final["status"] == "completed" and final["ended_at"] and final["first_response_at"]
    assert final["resume"] is None and not final["contacts"]
    assert "candidate_test" not in str(final["history"])
    assert (await hit("GET", "/api/v1/me/interactions?bucket=history", c))["total"] == 1
    assert (await hit("POST", ROOT, c, body))["id"] == iid


@pytest.mark.anyio
async def test_crossed_requests_and_lifecycle(client, actors):
    (candidate, employer, _), d = actors

    async def post(payload, actor):
        r = await client.post(ROOT, json=payload, headers=actor)
        assert r.status_code == 200, r.text
        return r.json()

    batch = await asyncio.gather(
        post(creation(d), candidate),
        post(creation(d, resume_id=d["public"]), candidate),
        post(creation(d, "invitation"), employer),
    )
    assert len({x["id"] for x in batch}) == 1
    assert sum(not x["existing"] for x in batch) == 1
    path = ROOT + "/" + batch[0]["id"]
    row = (await client.get(path, headers=candidate)).json()
    sender = candidate if row["direction"] == "application" else employer
    assert (
        await client.post(
            path + "/actions", json={"action": "withdraw", "version": 1}, headers=sender
        )
    ).status_code == 200
    invite = await post(creation(d, "invitation"), employer)
    path = ROOT + "/" + invite["id"]

    async def act(action, version, actor=candidate, **extra):
        return await client.post(
            path + "/actions", headers=actor, json=dict(action=action, version=version) | extra
        )

    assert (await act("accept", 1)).status_code == 409
    assert (await client.get(path, headers=employer)).json()["resume"] is None
    with psycopg.connect() as conn:
        conn.execute(
            "UPDATE resumes SET status='draft',published_at=NULL,revision=2 WHERE id=%s",
            (d["public"],),
        )
        conn.execute("UPDATE offers SET status='paused' WHERE id=%s", (d["offer_id"],))
    assert (
        await client.post(ROOT, headers=employer, json=creation(d, "invitation"))
    ).status_code == 404
    assert (await act("accept", 1, share_resume_revision=1)).status_code == 409
    assert (await act("accept", 1, share_resume_revision=2)).status_code == 200
    info = (await client.get(path, headers=employer)).json()
    assert info["resume"]["data"]["position"] == "Аналитик" and info["offer_status"] == "paused"
    assert (await act("close", 2, employer, note="Проект завершён")).status_code == 200
    for status in ("closed", "expired", "hidden"):
        with psycopg.connect() as conn:
            conn.execute(
                "UPDATE offers SET status=%s,closed_at=now(),"
                "expires_at=now()+(%s*interval '1 day') WHERE id=%s",
                (
                    "closed" if status == "closed" else "published",
                    -1 if status == "expired" else 1,
                    d["offer_id"],
                ),
            )
            if status == "hidden":
                conn.execute(
                    "UPDATE teams SET status='draft',published_at=NULL WHERE id=%s", (d["team_id"],)
                )
        assert (await client.post(ROOT, headers=candidate, json=creation(d))).status_code == 404
        assert (await client.get(path, headers=candidate)).json()["status"] == "closed"


@pytest.mark.anyio
async def test_multiple_resumes_invitations_and_team_scope(client, actors):
    (candidate, employer, outsider), d = actors
    result = await client.get(ROOT + "/options?offer_id=" + d["offer_id"], headers=candidate)
    assert {r["id"] for r in result.json()["resumes"]} == {d["resume_id"], d["public"]}
    result = await client.get(ROOT + "/options?resume_id=" + d["public"], headers=employer)
    assert result.status_code == 200, result.text
    assert {r["id"] for r in result.json()["offers"]} == {d["offer_id"], d["second"]}
    first = await client.post(ROOT, json=creation(d, resume_id=d["public"]), headers=candidate)
    second = await client.post(
        ROOT,
        json=creation(d, "invitation", team_id=d["other"], offer_id=d["second"]),
        headers=employer,
    )
    one, two = first.json()["id"], second.json()["id"]
    row = (await client.get(ROOT + "/" + one, headers=employer)).json()
    assert row["resume"]["id"] == d["public"]
    route = "/api/v1/me/teams/{}/offers/{}/interactions"
    for tid, oid, iid in [(d["team_id"], d["offer_id"], one), (d["other"], d["second"], two)]:
        rows = await client.get(route.format(tid, oid), headers=employer)
        assert [x["id"] for x in rows.json()["items"]] == [iid]
        assert (await client.get(route.format(tid, oid), headers=outsider)).status_code == 404
    page = "/api/v1/me/interactions?size=1&page="
    pages = [(await client.get(page + str(n), headers=candidate)).json() for n in (1, 2)]
    assert all(p["total"] == 2 for p in pages)
    assert {p["items"][0]["id"] for p in pages} == {one, two}
    action = ROOT + "/" + two + "/actions"
    assert (
        await client.post(action, headers=candidate, json={"action": "decline", "version": 1})
    ).status_code == 200
    assert (
        await client.post(action, headers=candidate, json={"action": "accept", "version": 2})
    ).status_code == 409
    row = (await client.get(ROOT + "/" + two, headers=employer)).json()
    assert row["status"] == "declined" and row["resume"] is None and not row["contacts"]
    with psycopg.connect() as conn:
        conn.execute(
            "INSERT INTO account_team_selection(owner_id,team_id) "
            "SELECT owner_id,id FROM teams WHERE id=%s",
            (d["other"],),
        )
        conn.execute("UPDATE offers SET status='paused' WHERE id=%s", (d["second"],))
    options = (
        await client.get(ROOT + "/options?resume_id=" + d["public"], headers=employer)
    ).json()
    assert options["active_team"] == d["other"]
    assert {t["id"] for t in options["teams"]} == {d["team_id"], d["other"]}
    assert {o["team_id"] for o in options["offers"]} == {d["team_id"]}


@pytest.mark.anyio
async def test_deadline_decline_and_send_limit(client, actors):
    (c, e, _), d = actors
    with psycopg.connect() as conn:
        conn.execute(
            "UPDATE offers SET data=jsonb_set(data,'{reply_time}',to_jsonb('0 часов'::text)) "
            "WHERE id=%s",
            (d["offer_id"],),
        )
    for _ in range(12):
        req = creation(d)
        r = await client.post(ROOT, headers=c, json=req)
        assert r.status_code == 200, r.text
        path = ROOT + "/" + r.json()["id"]
        row = (await client.get(path, headers=e)).json()
        assert row["overdue"] and row["status"] == "pending"
        assert (
            await client.post(
                path + "/actions", headers=e, json={"action": "decline", "version": 1}
            )
        ).status_code == 200
    assert (await client.post(ROOT, headers=c, json=creation(d))).status_code == 429
    assert (await client.post(ROOT, headers=c, json=req)).status_code == 200


@pytest.mark.parametrize(
    ("text", "hours"),
    [("до 48 часов", 48), ("Два рабочих дня", 96), ("1–3 дня", 72), ("по договорённости", None)],
)
def test_reply_window(text, hours):
    friday = datetime(2026, 1, 2, 12, tzinfo=UTC)
    assert deadline(text, friday) == (
        friday + timedelta(hours=hours) if hours is not None else None
    )
