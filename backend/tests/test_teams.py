import asyncio
from io import BytesIO

import psycopg
import pytest
from PIL import Image
from PIL.PngImagePlugin import PngInfo

from app.account.models import TelegramUser
from app.account.repository import start_session

pytestmark = pytest.mark.anyio
URL = "/api/v1/me/teams"


def session(uid):
    token = start_session(TelegramUser(id=uid, first_name="Участник"), 600).access_token
    return {"Authorization": "Bearer " + token}


def expect(response, status=200):
    assert response.status_code == status, response.text[:180]
    return response.json()


@pytest.mark.parametrize(
    "kind,extra",
    [
        ("organization", {"legal_name": "Организация", "founded_year": 2021, "industry": "ИТ"}),
        ("startup", {"goal": "Испытать продукт", "stage": "mvp", "product": "Прототип"}),
        (
            "project",
            {"goal": "Собрать команду", "stage": "forming", "project_description": "Проект"},
        ),
    ],
)
async def test_forms_publication_and_privacy(client, owners, kind, extra):
    mine, other = map(session, owners)
    team = expect(await client.post(URL, headers=mine, json={"kind": kind}), 201)
    tid = team["id"]
    private = URL + "/" + tid
    public = "/api/v1/teams/" + tid
    assert team["status"] == "draft" and team["revision"] == 1
    assert expect(await client.get(URL, headers=other)) == {"teams": [], "active_id": None}
    data = (
        team["data"]
        | {
            "name": "Орбита",
            "brief": "Прикладные исследования",
            "activity": "Разработка",
            "links": ["https://example.org/about"],
        }
        | extra
    )
    for headers, code in [({}, 401), (other, 404)]:
        for method, suffix in [
            ("GET", ""),
            ("PUT", ""),
            ("POST", "/actions/publish"),
            ("DELETE", ""),
            ("PUT", "/active"),
            ("DELETE", "/logo"),
            ("GET", "/logo"),
        ]:
            res = await client.request(
                method,
                private + suffix + "?version=1&confirm=true",
                headers=headers,
                json=data if method == "PUT" and not suffix else None,
            )
            assert res.status_code == code
    assert (await client.get(public)).status_code == 401
    assert (await client.get(public, headers=other)).status_code == 404
    assert (
        await client.post(URL, headers=mine, json={"kind": kind, "owner_id": owners[1]})
    ).status_code == 422
    assert (
        await client.put(private + "?version=1", headers=mine, json=data | {"status": "published"})
    ).status_code == 422

    async def act(row, action, code=200):
        return expect(
            await client.post(
                private + "/actions/" + action, headers=mine, params={"version": row["revision"]}
            ),
            code,
        )

    await act(team, "publish", 422)
    if kind != "organization":
        for field, empty in (("goal", ""), ("stage", None)):
            team = expect(
                await client.put(
                    private,
                    headers=mine,
                    params={"version": team["revision"]},
                    json=data | {field: empty},
                )
            )
            await act(team, "publish", 422)
        assert (
            await client.put(
                private,
                headers=mine,
                params={"version": team["revision"]},
                json=data | {"stage": "invalid"},
            )
        ).status_code == 422
    replies = await asyncio.gather(
        *(
            client.put(private, headers=mine, params={"version": team["revision"]}, json=data)
            for _ in range(2)
        )
    )
    assert sorted(r.status_code for r in replies) == [200, 409]
    team = expect(await client.get(private, headers=mine))
    assert team["data"] == data
    team = await act(team, "publish")
    assert team["published_at"] and team["status"] == "published"
    assert expect(await client.get(public, headers=other)) == {"data": data, "has_logo": False}
    assert (
        await client.put(
            private, headers=mine, params={"version": team["revision"]}, json=data | {"name": ""}
        )
    ).status_code == 422
    team = await act(team, "unpublish")
    assert (
        team["status"] == "draft" and (await client.get(public, headers=other)).status_code == 404
    )
    team = await act(team, "publish")
    team = await act(team, "archive")
    assert (await client.get(public, headers=other)).status_code == 404
    assert (
        await client.put(private, headers=mine, params={"version": team["revision"]}, json=data)
    ).status_code == 409
    await act(team, "publish", 409)
    team = await act(team, "restore")
    assert team["status"] == "draft" and team["published_at"] is None


async def test_active_team_selection_and_delete(client, owners):
    mine, other = map(session, owners)
    assert (await client.get(URL)).status_code == 401
    a, b = [
        expect(await client.post(URL, headers=mine, json={"kind": k}), 201)
        for k in ("organization", "project")
    ]
    pa, pb = URL + "/" + a["id"], URL + "/" + b["id"]
    state = expect(await client.get(URL, headers=mine))
    assert state["active_id"] == b["id"] and len(state["teams"]) == 2
    assert expect(await client.put(pa + "/active", headers=mine))["active_id"] == a["id"]
    assert expect(await client.get(URL, headers=session(owners[0])))["active_id"] == a["id"]
    assert (await client.put(pb + "/active", headers=other)).status_code == 404
    assert (await client.delete(pa + "?version=1", headers=mine)).status_code == 422
    state = expect(await client.delete(pa + "?version=1&confirm=true", headers=mine))
    assert state["active_id"] == b["id"]
    assert (await client.put(pa + "/active", headers=mine)).status_code == 404
    assert expect(await client.delete(pb + "?version=1&confirm=true", headers=mine)) == {
        "active_id": None,
        "teams": [],
    }
    with psycopg.connect() as conn:
        assert not conn.execute(
            "SELECT 1 FROM account_team_selection WHERE owner_id=%s", (owners[0],)
        ).fetchone()


async def test_logo_permissions_and_lifetime(client, owners):
    mine, other = map(session, owners)
    a = expect(await client.post(URL, headers=mine, json={"kind": "organization"}), 201)
    path = URL + "/" + a["id"]
    public = "/api/v1/teams/" + a["id"] + "/logo"
    raw = BytesIO()
    meta = PngInfo()
    meta.add_text("author", "private metadata")
    Image.new("RGB", (120, 80)).save(raw, "PNG", pnginfo=meta)

    async def upload(body, version, who=mine, mime="image/png"):
        return await client.put(
            path + "/logo",
            params={"version": version},
            headers=who | {"Content-Type": mime},
            content=body,
        )

    assert (await upload(b"xx", 1, other)).status_code == 404
    assert (await upload(raw.getvalue(), 1, other)).status_code == 404
    assert (await upload(raw.getvalue(), 1, {})).status_code == 401
    assert (await upload(b"text", 1)).status_code == 422
    assert (await upload(raw.getvalue(), 1, mime="image/jpeg")).status_code == 422
    assert (await upload(b"x" * (5 * 1024 * 1024 + 1), 1)).status_code == 413
    a = expect(await upload(raw.getvalue(), 1))
    a = expect(await upload(raw.getvalue(), a["revision"]))
    pic = await client.get(path + "/logo", headers=mine)
    assert pic.headers["content-type"] == "image/jpeg" and b"private metadata" not in pic.content
    assert (await client.get(public, headers=other)).status_code == 404
    a = expect(
        await client.put(
            path,
            headers=mine,
            params={"version": a["revision"]},
            json=a["data"] | {"name": "A", "activity": "B", "description": "C"},
        )
    )
    a = expect(
        await client.post(
            path + "/actions/publish", headers=mine, params={"version": a["revision"]}
        )
    )
    assert (await client.get(public, headers=other)).content == pic.content
    assert (await client.get(public)).status_code == 401
    a = expect(
        await client.post(
            path + "/actions/unpublish", headers=mine, params={"version": a["revision"]}
        )
    )
    assert (await client.get(public, headers=other)).status_code == 404
    a = expect(await client.delete(path + "/logo", headers=mine, params={"version": a["revision"]}))
    assert not a["has_logo"] and (await client.get(path + "/logo", headers=mine)).status_code == 404
