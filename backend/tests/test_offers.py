import asyncio
from copy import deepcopy

import psycopg
import pytest

from app.account.models import TelegramUser
from app.account.repository import start_session
from app.api.errors import ApiError
from app.offer.models import Job, Project, validate_publication

CASH = {"minimum": "100000.01", "maximum": "150000.11", "currency": "RUB", "unit": "месяц"}
STEP = {"name": "Встреча", "purpose": "Обсудить опыт", "duration": "30 минут", "format": "Видео"}
BASE = {
    "title": "Инженер",
    "direction": "Разработка",
    "description": "Создание сервиса",
    "employment": "contract",
    "work_format": "remote",
    "reply_time": "Два рабочих дня",
    "steps": [STEP],
    "assignment": {"kind": "none"},
}
JOB = BASE | {"kind": "job", "salary": CASH | {"tax": "net", "trial": "same"}}
PROJECT = BASE | {"kind": "project", "deliverable": "Рабочий прототип"}


@pytest.mark.parametrize(
    "kind", ["fixed", "hourly", "regular", "result", "equity", "revenue", "unpaid", "combined"]
)
def test_project_terms(kind):
    paid = {"kind": "fixed", "cash": CASH}
    share = {"kind": "equity", "terms": "2% по итогам запуска"}
    if kind == "combined":
        parts = [paid, share]
    elif kind in {"equity", "revenue"}:
        parts = [share | {"kind": kind}]
    elif kind == "unpaid":
        parts = [{"kind": "unpaid", "no_guarantee": True}]
    else:
        parts = [paid | {"kind": kind}]
    validate_publication(Project(**PROJECT, payments=parts))


@pytest.mark.parametrize(
    "parts",
    [
        [],
        [{"kind": "fixed"}],
        [{"kind": "revenue"}],
        [{"kind": "unpaid"}],
        [{"kind": "unpaid", "no_guarantee": True}, {"kind": "fixed", "cash": CASH}],
    ],
)
def test_unrevealed_project_pay(parts):
    with pytest.raises(ApiError):
        validate_publication(Project(**PROJECT, payments=parts))


def test_fixed_project_amount_and_invisible_or_deferred_terms():
    cash = CASH | {"maximum": None}
    validate_publication(Project(**PROJECT, payments=[{"kind": "fixed", "cash": cash}]))
    for p in (
        {"kind": "equity", "terms": "по договорённости"},
        {"kind": "regular", "cash": CASH | {"unit": "по согласованию"}},
    ):
        with pytest.raises(ApiError):
            validate_publication(Project(**PROJECT, payments=[p]))
    for change in (
        {"title": chr(0x200B)},
        {"reply_time": chr(0x200B)},
        {"steps": [STEP | {"name": chr(0x2800)}]},
    ):
        with pytest.raises(ApiError):
            validate_publication(Job(**(JOB | change)))


def test_paid_employment_and_project_scope():
    data = PROJECT | {"payments": [{"kind": "unpaid", "no_guarantee": True}]}
    for change in ({"employment": "full"}, {"deliverable": ""}):
        with pytest.raises(ApiError):
            validate_publication(Project(**(data | change)))


@pytest.mark.parametrize("missing", ["minimum", "maximum", "currency", "unit", "tax", "trial"])
def test_job_pay_required(missing):
    salary = JOB["salary"].copy()
    salary.pop(missing)
    with pytest.raises(ApiError):
        validate_publication(Job(**(JOB | {"salary": salary})))


def test_ranges_selection_and_assignments():
    assignment = {
        "purpose": "Проверка подхода",
        "duration": "Час",
        "description": "Разбор кейса",
        "terms": "За разбор",
    }
    for assignment_type in ["paid", "unpaid"]:
        a = assignment | {"kind": assignment_type}
        if assignment_type == "paid":
            with pytest.raises(ApiError):
                validate_publication(Job(**(JOB | {"assignment": a})))
            a.update(amount="700.50", currency="RUB")
        validate_publication(Job(**(JOB | {"assignment": a})))
    for change in (
        {"steps": []},
        {"steps": [STEP | {"purpose": ""}]},
        {"reply_time": ""},
        {"assignment": {}},
        {"assignment": {"kind": "unpaid"}},
        {"salary": JOB["salary"] | {"maximum": "1"}},
        {"salary": JOB["salary"] | {"trial": "other"}},
    ):
        with pytest.raises(ApiError):
            validate_publication(Job(**(JOB | change)))
    validate_publication(
        Job(
            **(JOB | {"steps": [STEP] * 40, "salary": JOB["salary"] | {"maximum": CASH["minimum"]}})
        )
    )


@pytest.mark.anyio
async def test_offer_lifecycle_isolation_expiry_and_team_status(client, owners):
    def headers(uid):
        token = start_session(TelegramUser(id=uid, first_name="Тест"), 600).access_token
        return {"Authorization": "Bearer " + token}

    me, other = map(headers, owners)
    teams = "/api/v1/me/teams"

    async def call(method, path, body=None, who=None, code=200):
        r = await client.request(method, path, json=body, headers=me if who is None else who)
        assert r.status_code == code, r.text
        return r.json() if r.content else None

    team = await call("POST", teams, {"kind": "organization"}, code=201)
    second = await call("POST", teams, {"kind": "project"}, code=201)
    team_path = teams + "/" + team["id"]
    base = team_path + "/offers"
    row = await call("POST", base, {"kind": "job"}, code=201)
    item = base + "/" + row["id"]
    public = "/api/v1/offers/" + row["id"]

    async def action(row, name, code=200, who=None):
        return await call(
            "POST",
            base + "/" + row["id"] + "/actions/" + name + "?version=" + str(row["revision"]),
            who=who,
            code=code,
        )

    await call("GET", base, who={}, code=401)
    await call("POST", base, {"kind": "project"}, who=other, code=404)
    await call("GET", item, who=other, code=404)
    await call("GET", public, who=other, code=404)
    await call("GET", public, who={}, code=401)
    await call("PUT", item + "?version=1", JOB, who=other, code=404)
    await call("DELETE", item + "?version=1&confirm=true", who=other, code=404)
    await action(row, "publish", who=other, code=404)
    await call("PUT", item + "?version=1", JOB | {"owner_id": owners[1]}, code=422)
    await call(
        "PUT",
        item + "?version=1",
        JOB | {"salary": CASH | {"minimum": "По договорённости"}},
        code=422,
    )
    other_base = teams + "/" + second["id"] + "/offers"
    assert await call("GET", other_base) == []
    await call("GET", other_base + "/" + row["id"], code=404)
    await call("POST", other_base, {"kind": "job"}, code=201)
    await action(row, "publish", 409)
    row = await call("PUT", item + "?version=1", JOB)
    assert (await call("GET", item, who=headers(owners[0])))["data"]["salary"][
        "minimum"
    ] == "100000.01"
    t = await call(
        "PUT",
        team_path + "?version=1",
        {"kind": "organization", "name": "Работодатель", "activity": "ИТ", "brief": "Сервис"},
    )

    async def team_action(name):
        nonlocal t
        t = await call("POST", team_path + "/actions/" + name + "?version=" + str(t["revision"]))

    await team_action("publish")
    stale = row["revision"]
    outcomes = await asyncio.gather(
        *(
            client.post(item + "/actions/publish", params={"version": stale}, headers=me)
            for _ in range(2)
        )
    )
    assert sorted(r.status_code for r in outcomes) == [200, 409]
    row = await call("GET", item)
    public_row = await call("GET", public, who=other)
    assert set(public_row) == {"team_id", "team_name", "published_at", "expires_at", "data"}
    assert public_row["team_name"] == "Работодатель"
    assert public_row["data"]["salary"]["maximum"] == "150000.11"
    await call("PUT", item + "?version=" + str(row["revision"]), JOB | {"steps": []}, code=422)
    await call("DELETE", team_path + "?version=" + str(t["revision"]) + "&confirm=true", code=409)
    with psycopg.connect() as conn:
        conn.execute(
            "UPDATE offers SET expires_at=now()-interval '1 second' WHERE id=%s", (row["id"],)
        )
    await call("GET", public, who=other, code=404)
    assert (await call("GET", item))["expired"]
    row = await action(row, "renew")
    await call("GET", public, who=other)
    await team_action("unpublish")
    await call("GET", public, who=other, code=404)
    row = await call("GET", item)
    assert row["status"] == "paused"
    await action(row, "resume", 409)
    await team_action("publish")
    await call("GET", public, who=other, code=404)
    row = await action(row, "resume")
    await team_action("archive")
    await call("GET", public, who=other, code=404)
    row = await call("GET", item)
    await action(row, "resume", 409)
    await team_action("restore")
    await team_action("publish")
    row = await action(row, "resume")
    row = await action(row, "pause")
    row = await action(row, "unpublish")
    row = await action(row, "publish")
    row = await action(row, "close")
    assert row["closed_at"]
    await action(row, "resume", 409)
    await call("GET", public, who=other, code=404)
    dup = await action(row, "duplicate")
    assert dup["status"] == "draft" and dup["published_at"] is None
    changed = deepcopy(dup["data"])
    changed["title"] = "Независимая копия"
    await call("PUT", base + "/" + dup["id"] + "?version=1", changed)
    assert (await call("GET", item))["data"]["title"] == "Инженер"
    row = await action(row, "archive")
    row = await action(row, "restore")
    assert row["status"] == "draft"
    # Both mutations acquire the team lock. Either ordering leaves the offer private.
    publishing, withdrawal = await asyncio.gather(
        client.post(item + "/actions/publish", params={"version": row["revision"]}, headers=me),
        client.post(
            team_path + "/actions/unpublish", params={"version": t["revision"]}, headers=me
        ),
    )
    assert withdrawal.status_code == 200 and publishing.status_code in {200, 409}
    await call("GET", public, who=other, code=404)
    row = await call("GET", item)
    assert row["status"] in {"draft", "paused"}
    query = "?version=" + str(row["revision"])
    await call("DELETE", item + query, code=422)
    await call("DELETE", item + query + "&confirm=true", code=204)
    await call("GET", item, code=404)
