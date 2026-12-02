import asyncio
from datetime import date
from io import BytesIO

import psycopg
import pytest
from PIL import Image
from PIL.PngImagePlugin import PngInfo

from app.account.models import TelegramUser
from app.account.repository import start_session
from app.resume.models import Experience, experience_months

URL = "/api/v1/me/resumes"
pytestmark = pytest.mark.anyio


@pytest.fixture
def auths(owners):
    return [
        {
            "Authorization": "Bearer "
            + start_session(TelegramUser(id=uid, first_name="Анна"), 600).access_token
        }
        for uid in owners
    ]


def status(response, code=200):
    assert response.status_code == code, response.text[:200]
    return response.json() if code != 204 else None


def png():
    raw = BytesIO()
    info = PngInfo()
    info.add_text("Author", "private metadata")
    Image.new("RGB", (40, 60)).save(raw, "PNG", pnginfo=info)
    return raw.getvalue()


async def test_lifecycle_privacy_and_concurrency(client, auths, monkeypatch):
    monkeypatch.setattr("app.billing.ledger.entitled_subscription", lambda conn, owner: {"id": 1})
    mine, other = auths
    a = status(await client.post(URL, headers=mine), 201)
    b = status(await client.post(URL, headers=mine), 201)
    path = URL + "/" + a["id"]
    assert a["id"] != b["id"] and a["data"]["first_name"] == "Анна"
    assert len(status(await client.get(URL, headers=mine))) == 2
    assert status(await client.get(URL, headers=other)) == []
    assert (await client.get(URL)).status_code == 401
    for headers, code in (({}, 401), (other, 404)):
        for method, suffix in (
            ("GET", ""),
            ("PUT", ""),
            ("DELETE", ""),
            ("GET", "/photo"),
            ("DELETE", "/photo"),
            ("POST", "/actions/duplicate"),
            ("POST", "/actions/publish"),
        ):
            res = await client.request(
                method,
                path + suffix + "?version=1&confirm=true",
                headers=headers,
                json={} if method == "PUT" else None,
            )
            assert res.status_code == code
        assert (
            await client.put(
                path + "/photo?version=1",
                headers=headers | {"Content-Type": "image/png"},
                content=png(),
            )
        ).status_code == code

    async def act(row, action, expected=200):
        return status(
            await client.post(
                path + "/actions/" + action, params={"version": row["revision"]}, headers=mine
            ),
            expected,
        )

    assert (await act(a, "publish", 422))["error"]["code"] == "incomplete_resume"
    await act(a, "restore", 409)
    value = a["data"] | dict(
        first_name="Ира",
        last_name="Соколова",
        position="Инженер",
        skills=["SQL"],
        no_experience=True,
        employment=["part", "project"],
        formats=["remote", "hybrid"],
    )
    saves = await asyncio.gather(
        *(client.put(path + "?version=1", headers=mine, json=value) for _ in range(2))
    )
    assert sorted(r.status_code for r in saves) == [200, 409]
    a = status(await client.get(path, headers=mine))
    assert a["data"] == value and a["status"] == "draft"
    assert status(await client.get("/api/v1/me", headers=mine))["display_name"] == "Анна"

    def in_search():
        with psycopg.connect() as conn:
            return conn.execute(
                "SELECT count(*) FROM published_resumes WHERE id=%s", (a["id"],)
            ).fetchone()[0]

    assert in_search() == 0
    a = await act(a, "publish")
    assert a["published_at"] and in_search() == 1
    status(
        await client.put(
            path, params={"version": a["revision"]}, json=value | {"last_name": ""}, headers=mine
        ),
        422,
    )
    a = await act(a, "unpublish")
    assert a["status"] == "draft" and in_search() == 0
    a = await act(a, "publish")
    a = await act(a, "archive")
    assert a["status"] == "archived" and in_search() == 0
    status(await client.put(path, params={"version": a["revision"]}, json=value, headers=mine), 409)
    a = await act(a, "restore")
    assert a["status"] == "draft" and a["published_at"] is None
    status(await client.delete(path, params={"version": a["revision"]}, headers=mine), 422)
    status(
        await client.delete(
            path, params={"version": a["revision"], "confirm": "true"}, headers=mine
        ),
        204,
    )
    status(await client.get(path, headers=mine), 404)


async def test_photo_and_independent_copy(client, auths, monkeypatch):
    monkeypatch.setattr("app.billing.ledger.entitled_subscription", lambda conn, owner: {"id": 1})
    mine, other = auths
    a = status(await client.post(URL, headers=mine), 201)
    path = URL + "/" + a["id"]

    async def upload(raw, mime="image/png", version=1):
        return await client.put(
            path + "/photo",
            params={"version": version},
            headers=mine | {"Content-Type": mime},
            content=raw,
        )

    status(await upload(b"text"), 422)
    status(await upload(png(), "image/jpeg"), 422)
    status(await upload(png(), "image/svg+xml"), 415)
    status(await upload(b"x" * (5 * 1024 * 1024 + 1)), 413)
    a = status(await upload(png()))
    a = status(await upload(png(), version=a["revision"]))
    pic = await client.get(path + "/photo", headers=mine)
    assert pic.headers["content-type"] == "image/jpeg" and b"private metadata" not in pic.content
    assert Image.open(BytesIO(pic.content)).format == "JPEG"
    assert (await client.get(path + "/photo", headers=other)).status_code == 404
    duplicate = status(
        await client.post(
            path + "/actions/duplicate", params={"version": a["revision"]}, headers=mine
        )
    )
    copy = URL + "/" + duplicate["id"]
    assert (
        duplicate["status"] == "draft" and duplicate["has_photo"] and duplicate["data"] == a["data"]
    )
    status(await client.put(copy + "?version=1", json={"first_name": "Другое имя"}, headers=mine))
    assert status(await client.get(path, headers=mine))["data"]["first_name"] == "Анна"
    a = status(
        await client.delete(path + "/photo", params={"version": a["revision"]}, headers=mine)
    )
    assert not a["has_photo"]
    status(
        await client.delete(
            path, params={"version": a["revision"], "confirm": "true"}, headers=mine
        ),
        204,
    )
    assert (await client.get(copy + "/photo", headers=mine)).content == pic.content


def test_overlap_and_current_months():
    jobs = [
        Experience(start="2023-01", end="2023-12"),
        Experience(start="2023-06", end="2024-02"),
        Experience(start="2024-04", current=True),
        Experience(start="2024-01"),
    ]
    assert experience_months(jobs, date(2024, 5, 6)) == 16


@pytest.mark.parametrize(
    "patch",
    [
        {"links": ["javascript:alert(1)"]},
        {"city": "bad\x00"},
        {"no_experience": True, "experience": [{"role": "Аналитик"}]},
        {"experience": [{"start": "2022-05", "end": "2021-05"}]},
        {"experience": [{"start": "bad"}]},
        {"experience": [{"current": True, "end": "2021-01"}]},
        {"telegram_id": 123},
        {"status": "published"},
    ],
)
async def test_invalid_draft_data(client, auths, patch):
    mine = auths[0]
    row = status(await client.post(URL, headers=mine), 201)
    status(await client.put(URL + "/" + row["id"] + "?version=1", headers=mine, json=patch), 422)


@pytest.mark.parametrize("path", [URL, "/api/v1/me/portfolio/cases"])
async def test_creation_checkpoint_is_private_atomic_and_revisioned(client, auths, path):
    own, other = auths[:2]
    created = (await client.post(path, headers=own)).json()
    assert created["creation_step"] == 1
    url = f"{path}/{created['id']}"
    data = created["data"]
    field = "position" if path == URL else "title"
    data[field] = "Новый черновик"
    version = created["revision"]
    saved = await client.put(f"{url}?version={version}&step=2", headers=own, json=data)
    assert saved.status_code == 200
    assert saved.json()["creation_step"] == 2
    assert (await client.get(url, headers=other)).status_code == 404
    stale = await client.put(f"{url}?version={version}&step=3", headers=own, json=data)
    assert stale.status_code == 409
    current = (await client.get(url, headers=own)).json()
    assert current["creation_step"] == 2 and current["data"][field] == data[field]
    assert current["status"] == "draft"
    version = current["revision"]
    invalid = await client.put(f"{url}?version={version}&step=6", headers=own, json=data)
    assert invalid.status_code == 422
    invalid = await client.put(f"{url}?version={version}&step=0", headers=own, json=data)
    assert invalid.status_code == 422
