import asyncio
from uuid import uuid4

import psycopg
import pytest
from test_discovery import catalog as catalog

from app.account.models import TelegramUser
from app.account.repository import start_session

ROOT = "/api/v1/me/favorites/"


@pytest.fixture
def saved_api(client, catalog, owners):
    with psycopg.connect() as conn:
        case = str(
            conn.execute(
                "INSERT INTO portfolio_cases(owner_id,status,published_at,card,search_text) "
                "VALUES(%s,'published',now(),'{\"title\":\"Аудит\"}','Аудит') RETURNING id",
                (owners[0],),
            ).fetchone()[0]
        )
        asset = str(
            conn.execute(
                "INSERT INTO portfolio_assets(case_id,mime,payload,size,in_use) "
                "VALUES(%s,'image/jpeg','photo',5,true) RETURNING id",
                (case,),
            ).fetchone()[0]
        )

    async def api(method, path, *, auth=None, code=200, **kw):
        r = await client.request(
            method, path, headers=catalog["other"] if auth is None else auth, **kw
        )
        assert r.status_code == code, r.text
        return r.json() if r.content else None

    return catalog, case, asset, api


@pytest.mark.anyio
async def test_personal_bookmarks_batch_concurrency_and_scope(saved_api, owners):
    c, case, _, api = saved_api
    work, hire = ROOT + "work", ROOT + "hire"
    target = work + "/offer/" + c["top"]
    await api("GET", work, auth={}, code=401)
    await api("PUT", target, auth={}, code=401)
    await api("GET", work + "?owner_id=123", code=422)
    await api("POST", hire + "/states", json={"targets": [], "owner_id": 123}, code=422)
    await api("PUT", work + "/resume/" + c["rid"], code=422)
    await api("PUT", hire + "/offer/" + c["top"], code=422)
    await api("PUT", hire + "/resume/" + c["draft"], code=404)
    await api("PUT", work + "/portfolio_case/" + str(uuid4()), code=404)
    assert (await api("GET", hire))["total"] == 0
    await asyncio.gather(*(api("PUT", target) for _ in range(10)))
    first = (await api("GET", work))["items"][0]
    await api("PUT", target)
    assert (await api("GET", work))["items"] == [first]
    await api("PUT", work + "/portfolio_case/" + case)
    await api("PUT", hire + "/resume/" + c["rid"])
    assert (await api("GET", hire))["total"] == 1
    await api("PUT", hire + "/portfolio_case/" + case)
    targets = [
        {"kind": "offer", "id": c["top"]},
        {"kind": "portfolio_case", "id": case},
        {"kind": "offer", "id": c["mid"]},
    ]
    for who, expected in [(c["other"], [True, True, False]), (c["auth"], [False] * 3)]:
        result = await api("POST", work + "/states", auth=who, json={"targets": targets})
        assert [x["saved"] for x in result["items"]] == expected
    await api("POST", work + "/states", json={"targets": targets * 34}, code=422)
    await api("DELETE", work + "/entries/" + first["id"], auth=c["auth"], code=204)
    await api("DELETE", target, auth=c["auth"])
    assert (await api("GET", work, auth=c["auth"]))["total"] == 0
    fresh = start_session(TelegramUser(id=owners[1], first_name="Снова"), 600)
    assert (await api("GET", work, auth={"Authorization": "Bearer " + fresh.access_token}))[
        "total"
    ] == 2
    assert (await api("GET", hire))["total"] == 2
    with psycopg.connect() as conn:
        assert not conn.execute("SELECT id FROM teams WHERE owner_id=%s", (owners[1],)).fetchall()
        assert not conn.execute(
            "SELECT id FROM interactions WHERE candidate_id=ANY(%s) OR employer_id=ANY(%s)",
            (owners, owners),
        ).fetchall()
        teams = [
            str(
                conn.execute(
                    "INSERT INTO teams(owner_id,kind) VALUES(%s,'startup') RETURNING id",
                    (owners[1],),
                ).fetchone()[0]
            )
            for _ in range(2)
        ]
    for tid in teams:
        await api("PUT", "/api/v1/me/teams/" + tid + "/active")
        assert (await api("GET", hire))["total"] == 2
    await asyncio.gather(*(api("DELETE", target) for _ in range(5)))
    await api("PUT", target)
    latest = (await api("GET", work))["items"][0]
    assert latest["id"] != first["id"] and latest["saved_at"] > first["saved_at"]
    await api("DELETE", work + "/portfolio_case/" + case)
    assert (await api("GET", hire))["total"] == 2


@pytest.mark.anyio
async def test_favorite_live_visibility_media_and_cascade(saved_api):
    c, case, asset, api = saved_api

    def sql(stmt, args):
        with psycopg.connect() as conn:
            conn.execute(stmt, args)

    rows = [
        ("work", "offer", c["top"]),
        ("hire", "resume", c["rid"]),
        ("work", "portfolio_case", case),
    ]
    for mode, kind, tid in rows:
        await api("PUT", f"{ROOT}{mode}/{kind}/{tid}")
    sql(
        "UPDATE offers SET data=data || jsonb_build_object('title','Аудит сервиса') WHERE id=%s",
        (c["top"],),
    )
    assert (await api("GET", ROOT + "work?q=аудит&category=job"))["items"][0]["item"][
        "title"
    ] == "Аудит сервиса"
    photo = "/api/v1/resumes/" + c["rid"] + "/photo"
    media = "/api/v1/portfolio/cases/" + case + "/media/" + asset
    sql("UPDATE resumes SET status='draft',published_at=NULL WHERE id=%s", (c["rid"],))
    sql("UPDATE portfolio_cases SET status='draft',published_at=NULL WHERE id=%s", (case,))
    sql("UPDATE offers SET status='paused' WHERE id=%s", (c["top"],))
    old = {}
    for mode, kind, tid in rows:
        result = await api("GET", ROOT + mode)
        row = next(x for x in result["items"] if x["kind"] == kind)
        assert set(row) == {"id", "kind", "saved_at", "item"} and row["item"] is None
        assert tid not in str(row)
        old[tid] = row["id"]
        await api("PUT", f"{ROOT}{mode}/{kind}/{tid}", code=404)
    assert (await api("GET", ROOT + "work?q=Аудит"))["total"] == 0
    assert (await api("GET", ROOT + "hire?q=Лесная"))["total"] == 0
    for path in [photo, photo.removesuffix("/photo"), media, media.split("/media/")[0]]:
        await api("GET", path, code=404)
    sql("UPDATE resumes SET status='published',published_at=now() WHERE id=%s", (c["rid"],))
    sql("UPDATE portfolio_cases SET status='published',published_at=now() WHERE id=%s", (case,))
    sql("UPDATE offers SET status='published' WHERE id=%s", (c["top"],))
    for mode, kind, tid in rows:
        row = next(x for x in (await api("GET", ROOT + mode))["items"] if x["kind"] == kind)
        assert row["id"] == old[tid] and row["item"]["id"] == tid
    sql("UPDATE teams SET status='draft', published_at=NULL WHERE id=%s", (c["team"],))
    assert (await api("GET", ROOT + "work?category=job"))["items"][0]["item"] is None
    sql("UPDATE teams SET status='published', published_at=now() WHERE id=%s", (c["team"],))
    # M5 leaves offers paused when the team returns. Resume the offer before testing its clock.
    sql("UPDATE offers SET status='published' WHERE id=%s", (c["top"],))
    assert (await api("GET", ROOT + "work?category=job"))["items"][0]["item"]["id"] == c["top"]
    sql("UPDATE offers SET expires_at=now()-interval '1 second' WHERE id=%s", (c["top"],))
    assert (await api("GET", ROOT + "work?category=job"))["items"][0]["item"] is None
    await api("PUT", ROOT + "work/offer/" + c["top"], code=404)
    for _ in range(2):
        await api("DELETE", ROOT + "work/entries/" + old[c["top"]], code=204)
    sql("UPDATE offers SET expires_at=now()+interval '1 day' WHERE id=%s", (c["top"],))
    await api("PUT", ROOT + "work/offer/" + c["top"])
    for tbl, tid in [("offers", c["top"]), ("resumes", c["rid"]), ("portfolio_cases", case)]:
        sql("DELETE FROM " + tbl + " WHERE id=%s", (tid,))
    assert (
        (await api("GET", ROOT + "work"))["total"]
        == (await api("GET", ROOT + "hire"))["total"]
        == 0
    )


@pytest.mark.anyio
async def test_favorite_search_filters_stable_order_and_bounds(saved_api):
    c, case, _, api = saved_api
    url = ROOT + "work"
    for kind, tid in [("offer", c["top"]), ("offer", c["project"]), ("portfolio_case", case)]:
        await api("PUT", f"{url}/{kind}/{tid}")
    for category, tid in [("job", c["top"]), ("project", c["project"]), ("portfolio_case", case)]:
        r = await api("GET", url, params={"category": category})
        assert r["total"] == 1 and r["items"][0]["item"]["id"] == tid
    assert (await api("GET", url + "?q=Маяк"))["total"] == 2
    assert (await api("GET", url + "?q=ауд"))["total"] == 1
    assert (await api("GET", url + "?q=пусто"))["total"] == 0
    for params in [{"size": 51}, {"page": 0}, {"category": "resume"}, {"sort": "views"}]:
        await api("GET", url, params=params, code=422)

    def ids(r):
        return [x["id"] for x in r["items"]]

    all_ids = ids(await api("GET", url))
    assert ids(await api("GET", url + "?sort=old")) == all_ids[::-1]
    assert (
        ids(await api("GET", url + "?size=2&page=1"))
        + ids(await api("GET", url + "?size=2&page=2"))
        == all_ids
    )
    with psycopg.connect() as conn:
        conn.execute(
            "UPDATE favorites SET saved_at='2026-01-01' WHERE id=ANY(%s::uuid[])", (all_ids,)
        )
    assert ids(await api("GET", url + "?sort=old")) == sorted(all_ids)
