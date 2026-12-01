import asyncio
import subprocess
from io import BytesIO

import psycopg
import pytest
from PIL import Image, PngImagePlugin
from psycopg.types.json import Jsonb

from app.account.models import TelegramUser
from app.account.repository import start_session
from app.portfolio.models import MAX_DOCUMENT_CHARS, CaseData
from app.portfolio.repository import card

OWN = "/api/v1/me/portfolio/cases"
PUBLIC = "/api/v1/portfolio/cases"
SEARCH = "/api/v1/discovery/cases"


@pytest.fixture
def people(owners):
    ids = owners
    auth = [
        {
            "Authorization": "Bearer "
            + start_session(TelegramUser(id=u, first_name="Автор"), 600).access_token
        }
        for u in ids
    ]
    with psycopg.connect() as conn:

        def cv(uid, title, public):
            return str(
                conn.execute(
                    "INSERT INTO resumes(telegram_id,status,published_at,data) VALUES "
                    "(%s,%s,CASE WHEN %s THEN now() END,jsonb_build_object('position',%s::text)) "
                    "RETURNING id",
                    (uid, "published" if public else "draft", public, title),
                ).fetchone()[0]
            )

        cvs = [
            cv(ids[0], "Аналитик", True),
            cv(ids[0], "Внутреннее", False),
            cv(ids[1], "Менеджер", True),
        ]
    return *auth, cvs


def data(**changes):
    return (
        dict(
            author="Ирина",
            title="Очередь обращений",
            summary="Аналитика сервиса",
            role="Организатор",
            direction="Поддержка",
            skills=["SQL", "Сервис"],
            work_state="ongoing",
            blocks=[
                dict(
                    kind="stage",
                    title="Исследование",
                    text="Калибровка",
                    blocks=[
                        dict(
                            kind="metric",
                            title="Соблюдение SLA",
                            value="98",
                            unit="%",
                            note="За квартал",
                        )
                    ],
                ),
                dict(kind="text", text="Личный вклад"),
            ],
        )
        | changes
    )


def png():
    out = BytesIO()
    meta = PngImagePlugin.PngInfo()
    meta.add_text("Description", "private marker")
    Image.new("RGB", (640, 360), "#334455").save(out, "PNG", pnginfo=meta)
    return out.getvalue()


@pytest.mark.anyio
async def test_portfolio_lifecycle_access_search_links(client, people):
    a, b, cvs = people

    async def hit(method, path, actor=a, body=None, code=200):
        response = await client.request(method, path, headers=actor, json=body)
        assert response.status_code == code, response.text
        return response.json() if response.content else None

    await hit("GET", SEARCH, {}, code=401)
    row = await hit("POST", OWN, code=201)
    cid = row["id"]
    own = OWN + "/" + cid
    public = PUBLIC + "/" + cid

    async def action(name, revision, code=200):
        return await hit(
            "POST", own + "/actions/" + name + f"?version={revision}&confirm=true", code=code
        )

    await action("publish", 1, 422)
    await hit("GET", own, b, code=404)
    await hit("GET", public, b, code=404)
    await hit("PUT", own + "?version=1", b, data(), 404)
    await hit("PUT", own + "?version=1", body=data(owner_id=123), code=422)
    await hit(
        "PUT",
        own + "?version=1",
        body=data(blocks=[{"kind": "link", "url": "file:///tmp/no"}]),
        code=422,
    )
    first, second = await asyncio.gather(
        *[client.put(own + "?version=1", headers=a, json=data()) for _ in range(2)]
    )
    assert sorted([first.status_code, second.status_code]) == [200, 409]
    await hit("POST", own + "/actions/publish?version=2", code=422)
    await action("publish", 2)
    result = await hit("GET", public, b)
    assert result["data"]["work_state"] == "ongoing" and [v["id"] for v in result["resumes"]] == [
        cvs[0]
    ]
    assert "owner_id" not in result and "telegram_id" not in str(result)
    await hit("PUT", own + "?version=3", body=data(blocks=[]), code=422)
    for term in ["Ирина", "Очередь", "Калибр", "SLA", "Поддержка", "SQL"]:
        page = (
            await client.get(
                SEARCH,
                headers=b,
                params={
                    "q": term,
                    "state": "ongoing",
                    "visual": "false",
                    "direction": "поддержка",
                    "skill": "SQL",
                    "size": 1,
                },
            )
        ).json()
        assert page["items"][0]["id"] == cid and page["total"] == 1
    assert (await hit("GET", SEARCH + "?state=finished", b))["total"] == 0
    assert (await hit("GET", SEARCH + "?since=2099-01-01", b))["total"] == 0
    await hit("GET", SEARCH + "?source=" + cvs[0], b, code=404)
    assert (await hit("GET", SEARCH + "?source=" + cvs[0]))["total"] == 1
    draft = await hit("POST", OWN, code=201)
    assert [r["id"] for r in (await hit("GET", public + "/author", b))["items"]] == [cid]
    await hit("GET", PUBLIC + "/" + draft["id"] + "/author", b, code=404)
    await hit("GET", SEARCH + "?since=2026-03-01&until=2026-02-01", b, code=422)
    for rid in cvs[:2]:
        path = f"/api/v1/me/resumes/{rid}/portfolio"
        await hit("PUT", path, body={"version": 1, "ids": [draft["id"], cid]})
        assert [x["id"] for x in (await hit("GET", path))["items"]] == [draft["id"], cid]
        await hit("PUT", path, body={"version": 1, "ids": []}, code=409)
    await hit("PUT", f"/api/v1/me/resumes/{cvs[2]}/portfolio", b, {"version": 1, "ids": [cid]}, 404)
    collection = f"/api/v1/resumes/{cvs[0]}/portfolio"
    assert [x["id"] for x in (await hit("GET", collection, b))["items"]] == [cid]
    await hit("GET", f"/api/v1/resumes/{cvs[1]}/portfolio", b, code=404)
    await hit("PUT", f"/api/v1/me/resumes/{cvs[0]}/portfolio", body={"version": 2, "ids": []})
    assert (await hit("GET", public, b))["id"] == cid
    row = await hit(
        "PUT", own + "?version=3", body=data(blocks=[{"kind": "text", "text": "Новый результат"}])
    )
    assert len(row["data"]["blocks"]) == 1
    await action("unpublish", 4)
    await hit("GET", public + "/author", b, code=404)
    await hit("GET", public, b, code=404)
    assert not (await hit("GET", collection, b))["items"]
    await action("archive", 5)
    await hit("PUT", own + "?version=6", body=data(), code=409)
    await action("restore", 6)
    await hit("DELETE", own + "?version=7", code=422)
    await hit("DELETE", own + "?version=7&confirm=true", code=204)
    assert [
        r["id"] for r in (await hit("GET", f"/api/v1/me/resumes/{cvs[1]}/portfolio"))["items"]
    ] == [draft["id"]]


@pytest.mark.anyio
async def test_portfolio_media_sharing_and_cleanup(client, people, tmp_path, monkeypatch):
    a, b, _ = people

    async def new(who):
        return (await client.post(OWN, headers=who)).json()["id"]

    cid = await new(a)
    other = await new(b)
    own = OWN + "/" + cid

    async def upload(content, mime, actor=a, root=own, version=1):
        return await client.post(
            root + f"/media?version={version}",
            headers=actor | {"Content-Type": mime},
            content=content,
        )

    assert (await upload(png(), "image/png", b)).status_code == 404
    assert (await upload(b"bad", "image/png")).status_code == 422
    assert (await upload(b"bad", "video/mp4")).status_code == 422
    assert (await upload(b"text", "text/plain")).status_code == 415
    image = (await upload(png(), "image/png")).json()["id"]
    duplicate = (await upload(png(), "image/png")).json()["id"]
    foreign = (await upload(png(), "image/png", b, OWN + "/" + other)).json()["id"]
    path = tmp_path / "demo.mp4"
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=blue:s=64x64:d=0.2",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            str(path),
        ],
        check=True,
    )
    clip = await upload(path.read_bytes(), "video/mp4")
    assert clip.status_code == 201, clip.text
    assert (await upload(path.read_bytes()[:64], "video/mp4")).status_code == 422
    with monkeypatch.context() as limits:
        limits.setattr("app.portfolio.media.CASE_LIMIT", 32)
        assert (await upload(png(), "image/png")).status_code == 413
    video = clip.json()["id"]
    media = PUBLIC + "/" + cid + "/media/"
    assert (await client.get(media + image, headers=b)).status_code == 404
    clean = await client.get(media + image, headers=a)
    assert clean.headers["content-type"] == "image/jpeg" and b"private marker" not in clean.content
    thumb = await client.get(media + image + "?thumb=true", headers=a)
    assert Image.open(BytesIO(thumb.content)).width == 360

    async def update(v, **kw):
        return await client.put(own + f"?version={v}", headers=a, json=data(**kw))

    assert (await update(1, cover=foreign)).status_code == 422
    assert (await update(1, cover=video)).status_code == 422
    blocks = [
        dict(kind="gallery", assets=[image]),
        dict(kind="image", asset=image),
        dict(kind="video", asset=video),
        dict(kind="link", url="https://example.org/work"),
    ]
    assert (await update(1, cover=image, blocks=blocks)).status_code == 200
    assert (
        await client.post(own + "/actions/publish?version=2&confirm=true", headers=a)
    ).status_code == 200
    assert (await client.get(media + video, headers=b)).content == path.read_bytes()
    assert (await client.get(media + duplicate, headers=b)).status_code == 404
    assert (
        await client.delete(own + "/media/" + image + "?version=3", headers=a)
    ).status_code == 409
    assert (
        await client.delete(own + "/media/" + duplicate + "?version=3", headers=a)
    ).status_code == 204
    assert (await update(3, blocks=[dict(kind="image", asset=image)])).status_code == 200
    assert (await client.get(media + video, headers=a)).status_code == 404
    assert (await client.get(media + image, headers=b)).status_code == 200
    assert (await client.post(own + "/actions/unpublish?version=4", headers=a)).status_code == 200
    assert (await client.get(media + image, headers=b)).status_code == 404
    assert (await client.get(media + image, headers=a)).status_code == 200


@pytest.mark.anyio
async def test_portfolio_stable_pagination(client, people):
    a, b, _ = people
    ids = []
    for _ in range(3):
        cid = (await client.post(OWN, headers=a)).json()["id"]
        ids.append(cid)
        await client.put(OWN + "/" + cid + "?version=1", headers=a, json=data())
        await client.post(OWN + "/" + cid + "/actions/publish?version=2&confirm=true", headers=a)
    pages = [
        (await client.get(SEARCH, headers=b, params={"size": 1, "page": p, "sort": "new"})).json()
        for p in (1, 2, 3)
    ]
    assert [p["items"][0]["id"] for p in pages] == ids[::-1]
    assert all(p["total"] == 3 for p in pages)


@pytest.mark.anyio
async def test_public_cases_without_public_resume(client, people):
    a, b, cvs = people
    with psycopg.connect() as conn:
        conn.execute("UPDATE resumes SET status='draft',published_at=NULL WHERE id=%s", (cvs[0],))
    cid = (await client.post(OWN, headers=a)).json()["id"]
    root = OWN + "/" + cid
    entry = data(blocks=[{"kind": "metric", "title": "Медиана", "value": "релиз 4"}])
    assert (await client.put(root + "?version=1", headers=a, json=entry)).status_code == 200
    assert (
        await client.post(root + "/actions/publish?version=2&confirm=true", headers=a)
    ).status_code == 422
    entry["blocks"][0]["value"] = "12,5"
    assert (await client.put(root + "?version=2", headers=a, json=entry)).status_code == 200
    assert (
        await client.post(root + "/actions/publish?version=3&confirm=true", headers=a)
    ).status_code == 200
    info = (await client.get(PUBLIC + "/" + cid, headers=b)).json()
    assert info["resumes"] == []
    assert (await client.get(PUBLIC + "/" + cid + "/author", headers=b)).json()["total"] == 1
    assert (
        await client.get("/api/v1/interactions/options?resume_id=" + cvs[0], headers=b)
    ).status_code == 404


def large_document():
    serial = iter(range(100000))
    return data(
        blocks=[
            dict(
                kind="stage",
                title="Этап",
                blocks=[
                    dict(kind="text", text=" ".join(f"слово{next(serial):06d}" for _ in range(500)))
                    for _ in range(39)
                ],
            )
            for _ in range(4)
        ]
    )


@pytest.mark.anyio
async def test_portfolio_document_limit_is_atomic_and_boundary_is_searchable(client, people):
    owner, reader, _ = people
    cid = (await client.post(OWN, headers=owner)).json()["id"]
    root = OWN + "/" + cid
    oversized = large_document()
    # Each individual field and all 160 elements fit the original M8 limits.
    assert len(CaseData.model_validate(oversized).document()) > MAX_DOCUMENT_CHARS
    result = await client.put(root + "?version=1", headers=owner, json=oversized)
    assert result.status_code == 422 and result.json()["error"]["code"] == "case_too_large"
    assert (await client.get(root, headers=owner)).json()["revision"] == 1

    # Fill the aggregate limit exactly, retaining non-ASCII and expanded C++ terms.
    entry = data(blocks=oversized["blocks"][0]["blocks"][:])
    entry["blocks"].append(dict(kind="text", text="C++ C# " * 700))
    room = MAX_DOCUMENT_CHARS - len(CaseData.model_validate(entry).document())
    while room:
        length = min(room - 1, 6000)
        entry["blocks"].append(dict(kind="text", text="я" * length))
        room = MAX_DOCUMENT_CHARS - len(CaseData.model_validate(entry).document())
    assert len(CaseData.model_validate(entry).document()) == MAX_DOCUMENT_CHARS
    assert (await client.put(root + "?version=1", headers=owner, json=entry)).status_code == 200
    assert (
        await client.post(root + "/actions/publish?version=2&confirm=true", headers=owner)
    ).status_code == 200
    for query in ("слово019499", "C++", "C#"):
        result = await client.get(SEARCH, headers=reader, params={"q": query})
        assert result.status_code == 200 and result.json()["items"][0]["id"] == cid
    before = (await client.get(root, headers=owner)).json()
    entry["blocks"][-1]["text"] += "я"
    result = await client.put(root + "?version=3", headers=owner, json=entry)
    assert result.status_code == 422 and result.json()["error"]["code"] == "case_too_large"
    assert (await client.get(root, headers=owner)).json() == before


@pytest.mark.anyio
async def test_legacy_oversized_draft_remains_readable_searchable_and_repairable(client, people):
    owner, other, _ = people
    cid = (await client.post(OWN, headers=owner)).json()["id"]
    root = OWN + "/" + cid
    large = CaseData.model_validate(large_document())
    with psycopg.connect() as conn:
        conn.execute(
            "UPDATE portfolio_cases SET data=%s,card=%s,search_text=%s WHERE id=%s",
            (Jsonb(large.model_dump(mode="json")), Jsonb(card(large)), large.document(), cid),
        )
    before = (await client.get(root, headers=owner)).json()
    assert before["data"] == large.model_dump(mode="json")
    for query, count in (("слово077499 слово000", 1), ("нетсовпадения", 0), ("+++", 0)):
        result = await client.get(OWN, headers=owner, params={"q": query})
        assert result.status_code == 200 and result.json()["total"] == count
    assert (await client.get(OWN, headers=other, params={"q": "слово077499"})).json()["total"] == 0
    result = await client.post(root + "/actions/publish?version=1&confirm=true", headers=owner)
    assert result.status_code == 422 and result.json()["error"]["code"] == "case_too_large"
    assert (await client.get(root, headers=owner)).json() == before
    assert (await client.put(root + "?version=1", headers=owner, json=data())).status_code == 200
    assert (
        await client.post(root + "/actions/publish?version=2&confirm=true", headers=owner)
    ).status_code == 200
