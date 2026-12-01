from datetime import UTC, datetime, timedelta

import psycopg
import pytest
from psycopg.types.json import Jsonb

from app.account.models import TelegramUser
from app.account.repository import start_session
from app.resume.models import ResumeData


@pytest.fixture
def catalog(owners):
    uid, viewer = owners

    def headers(owner):
        token = start_session(TelegramUser(id=owner, first_name="Тест"), 600).access_token
        return {"Authorization": f"Bearer {token}"}

    auth, other = headers(uid), headers(viewer)
    now = datetime.now(UTC)
    with psycopg.connect() as conn:

        def add(query, args):
            return str(conn.execute(query + " RETURNING id", args).fetchone()[0])

        team = add(
            "INSERT INTO teams(owner_id,kind,status,published_at,data) "
            "VALUES (%s,'project','published',%s,%s)",
            (uid, now, Jsonb({"name": "Маяк"})),
        )
        conn.execute("INSERT INTO account_team_selection VALUES (%s,%s)", (uid, team))
        private = add("INSERT INTO teams(owner_id,kind) VALUES (%s,'startup')", (uid,))
        role = "Разработчик C++"
        base = {
            "title": role,
            "brief": "Сопровождение сервиса",
            "required_skills": ".NET, UI/UX SQL ITSM 1С React",
            "work_format": "remote",
            "employment": "full",
            "experience": "Практика разработки",
            "no_experience": True,
            "direction": "Инженерия",
            "location": "Москва",
            "steps": [{}],
            "assignment": {"kind": "paid", "amount": "500", "currency": "RUB"},
            "reply_time": "Два дня",
        }

        def offer(low, high, *, status="published", tid=team, expiry=5, kind="job", **patch):
            salary = dict(
                minimum=str(low), maximum=str(high), currency="RUB", tax="net", unit="месяц"
            )
            data = (base | {"salary": salary}) if kind == "job" else base
            return add(
                "INSERT INTO offers(team_id,kind,status,published_at,expires_at,closed_at,data) "
                "VALUES (%s,%s,%s,%s,%s,%s,%s)",
                (tid, kind, status, now, now + timedelta(days=expiry), now, Jsonb(data | patch)),
            )

        top = offer(180000, 220000)
        mid = offer(150000, 200000)
        low = offer(120000, 150000, title="Аналитик C#")
        for key, value in (("unit", "час"), ("currency", "USD"), ("tax", "gross")):
            pay = {
                "minimum": "200000",
                "maximum": "250000",
                "unit": "месяц",
                "currency": "RUB",
                "tax": "net",
                key: value,
            }
            offer(0, 0, salary=pay)
        for status in ("draft", "paused", "archived", "closed"):
            offer(1, 2, status=status)
        offer(1, 2, expiry=-1)
        offer(1, 2, tid=private)
        project = offer(
            0,
            0,
            kind="project",
            title="Аналитик проекта",
            payments=[{"kind": "unpaid", "no_guarantee": True}],
        )
        data = ResumeData(
            first_name="Ира",
            last_name="Лесная",
            position=role,
            skills=["C++", "SQL", "1С"],
            employment=["full"],
            formats=["remote"],
            city="Москва",
            relocation=True,
            specialization="Разработка",
            level="Senior",
            languages=[{"name": "Английский", "level": "B2"}],
            experience=[
                {
                    "role": "Аналитик",
                    "results": "Автоматизация продаж",
                    "start": "2024-01",
                    "end": "2024-04",
                },
                {"start": "2024-03", "end": "2024-05"},
            ],
            salary=170000,
            salary_period="месяц",
        ).model_dump()

        def resume(status, patch=None, listed=True, photo=None):
            return add(
                "INSERT INTO resumes(telegram_id,status,data,published_at,listed,photo) "
                "VALUES (%s,%s,%s,%s,%s,%s)",
                (
                    uid,
                    status,
                    Jsonb(data | (patch or {})),
                    now if status == "published" else None,
                    listed,
                    photo,
                ),
            )

        rid = resume("published", photo=b"test image bytes")
        junior = resume(
            "published",
            {
                "position": "Стажёр",
                "experience": [],
                "no_experience": True,
                "salary": None,
                "skills": ["SQL"],
            },
        )
        legacy = resume("published", {"salary_period": None, "position": "Инженер"})
        draft = resume("draft")
        resume("archived")
        resume("draft", listed=False)
        return dict(
            auth=auth,
            other=other,
            top=top,
            mid=mid,
            low=low,
            project=project,
            rid=rid,
            junior=junior,
            legacy=legacy,
            draft=draft,
            team=team,
        )


@pytest.mark.anyio
async def test_offer_search(client, catalog):
    c = catalog
    url = "/api/v1/discovery/offers"

    async def find(**params):
        r = await client.get(url, params=params, headers=c["other"])
        assert r.status_code == 200, r.text
        return r.json()

    assert (await client.get(url)).status_code == 401
    assert (await find())["total"] == 7
    for term in (".net", "Ui/UX", "Itsm", "1c", "REAct", "sQl", "маяк сопро"):
        assert (await find(q=term))["total"] == 7
    assert (await find(q="C++ разраб"))["total"] == 5
    assert (await find(q="c#"))["items"][0]["id"] == c["low"]
    assert (await find(kind="project", project_model="unpaid"))["items"][0]["id"] == c["project"]
    basis = dict(salary=170000, currency="RUB", tax="net", period="месяц", sort="pay")
    assert [r["id"] for r in (await find(**basis))["items"]] == [c["top"], c["mid"]]
    result = await find(
        **basis,
        salary_mode="guaranteed",
        no_experience=True,
        max_steps=1,
        assignment="paid",
        location="моск",
        direction="инже",
        experience="практ",
        employment="full",
        reply_time="два",
        work_format="remote",
    )
    assert [r["id"] for r in result["items"]] == [c["top"]]
    assert result["items"][0]["step_count"] == 1
    assert (await find(assignment="none"))["total"] == 0
    assert (await find(until="2020-01-01"))["total"] == 0
    page1 = await find(page=1, size=3, sort="new")
    page2 = await find(page=2, size=3, sort="new")
    assert await find(page=1, size=3, sort="new") == page1
    assert not {r["id"] for r in page1["items"]} & {r["id"] for r in page2["items"]}
    assert (await find(page=5, size=3))["items"] == []
    for params in (
        {"salary": 170000},
        {"q": "x" * 161},
        {"size": 51},
        {"min_steps": 3, "max_steps": 1},
    ):
        assert (await client.get(url, headers=c["auth"], params=params)).status_code == 422


@pytest.mark.anyio
async def test_resumes_sources_and_revocation(client, catalog):
    c = catalog
    root = "/api/v1/discovery/"
    url = "/api/v1/resumes/" + c["rid"]

    async def get(path, params=None, owner=False):
        r = await client.get(path, params=params, headers=c["auth" if owner else "other"])
        assert r.status_code == 200, r.text
        return r.json()

    async def resumes(**params):
        return await get(root + "resumes", params)

    assert (await resumes())["total"] == 3
    assert (await resumes(q="автомат прод", min_months=5, max_months=5))["total"] == 2
    assert (
        await resumes(
            q="Аналитик",
            skills="c++ 1C",
            direction="разраб",
            location="мос",
            level="sen",
            language="англ",
            relocation=True,
        )
    )["total"] == 2
    assert (await resumes(no_experience=True, salary_state="none"))["items"][0]["id"] == c["junior"]
    pay = await resumes(currency="RUB", tax="net", period="месяц", salary=180000)
    assert [r["id"] for r in pay["items"]] == [c["rid"]]
    assert pay["items"][0]["experience_months"] == 5
    assert (await get(root + "sources")) == {"resumes": [], "offers": []}
    sources = await get(root + "sources", owner=True)
    assert c["draft"] in [r["id"] for r in sources["resumes"]]
    assert len(sources["offers"]) == 7
    for path, source in (("offers", c["draft"]), ("resumes", c["top"])):
        args = {"source": source}
        preferred = await get(root + path, args, owner=True)
        assert preferred["total"] == (7 if path == "offers" else 3)
        if path == "offers":
            assert preferred["items"][0]["id"] in (c["top"], c["mid"])
        else:
            assert preferred["items"][0]["id"] == c["rid"]
        assert (await client.get(root + path, params=args, headers=c["other"])).status_code == 404
    assert (await client.get(url)).status_code == 401
    assert (await client.get(url + "/photo")).status_code == 401
    public = await get(url)
    assert set(public) == {"id", "data", "published_at", "experience_months", "has_photo"}
    photo = await client.get(url + "/photo", headers=c["other"])
    assert photo.content == b"test image bytes"
    assert photo.headers["cache-control"] == "no-store"
    with psycopg.connect() as conn:
        conn.execute(
            "UPDATE resumes SET status='draft', published_at=NULL WHERE id=%s", (c["rid"],)
        )
        conn.execute("UPDATE teams SET status='draft',published_at=NULL WHERE id=%s", (c["team"],))
    for path in (url, url + "/photo", "/api/v1/resumes/" + c["draft"]):
        assert (await client.get(path, headers=c["other"])).status_code == 404
    assert (await resumes())["total"] == 2
    assert (await get(root + "offers"))["total"] == 0
