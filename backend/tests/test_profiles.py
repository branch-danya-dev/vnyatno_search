import asyncio
import hashlib
import hmac
import json
import os
import secrets
from time import time
from urllib.parse import urlencode

import psycopg
import pytest
from httpx import ASGITransport, AsyncClient

from app.account.repository import token_hash
from app.core.config import get_settings
from app.db.migrate import migrate
from app.main import app
from app.profile.models import LIMITS

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
async def client(monkeypatch):
    monkeypatch.setenv("BOT_TOKEN", "profile-tests")
    monkeypatch.setenv("INIT_DATA_TTL_SECONDS", "300")
    get_settings.cache_clear()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as api:
        yield api
    get_settings.cache_clear()


@pytest.fixture
def owners():
    if os.environ.get("PROFILE_TEST_DATABASE") != "1":
        pytest.skip("Requires an isolated PostgreSQL database with PROFILE_TEST_DATABASE=1")
    migrate()
    first = secrets.randbelow(2**50) + 1
    ids = [first, first + 1]
    yield ids
    with psycopg.connect() as conn:
        conn.execute("DELETE FROM personal_profiles WHERE telegram_id = ANY(%s)", (ids,))
        conn.execute("DELETE FROM participant_accounts WHERE telegram_id = ANY(%s)", (ids,))


def signed(user=None, age=0):
    fields = {"auth_date": str(int(time()) - age)}
    if user is not None:
        fields["user"] = json.dumps(user, ensure_ascii=False)
    key = hmac.digest(b"WebAppData", b"profile-tests", "sha256")
    message = "\n".join(f"{k}={v}" for k, v in sorted(fields.items()))
    fields["hash"] = hmac.new(key, message.encode(), hashlib.sha256).hexdigest()
    return urlencode(fields)


URL = "/api/v1/me/profile"
VALUE = {"name": "Ирина", "headline": "Аналитик", "skills": ["SQL", " sql ", ""]}


async def login(client, user):
    response = await client.post("/api/v1/auth/telegram", json={"init_data": signed(user)})
    assert response.status_code == 200
    return response.json()


def bearer(session):
    return {"Authorization": "Bearer " + session["access_token"]}


@pytest.mark.parametrize(
    "user",
    [
        None,
        {},
        {"id": True},
        {"id": -1},
        {"id": "123"},
        {"id": 2**52},
        {"id": 12},
        {"id": 12, "first_name": " "},
        {"id": 12, "first_name": "bad\x00"},
    ],
)
async def test_required_signed_user_fields(client, user):
    response = await client.post("/api/v1/auth/telegram", json={"init_data": signed(user)})
    assert response.status_code == 401


async def test_unauthorized_read_and_write(client):
    for auth in (
        {},
        {"Authorization": "tma " + signed({"id": 12, "first_name": "Тест"})},
        {"Authorization": "Bearer invalid"},
    ):
        for method in ("GET", "PUT"):
            response = await client.request(
                method, URL, headers=auth, json=VALUE if method == "PUT" else None
            )
            assert response.status_code == 401
            assert response.json()["error"]["code"] == "session_expired"
        assert (await client.get("/api/v1/me", headers=auth)).status_code == 401


@pytest.mark.parametrize(
    "patch",
    [
        {"name": "  "},
        {"headline": " "},
        {"name": "x" * (LIMITS.name + 1)},
        {"about": "x" * (LIMITS.about + 1)},
        {"city": "x" * (LIMITS.city + 1)},
        {"headline": "x" * (LIMITS.headline + 1)},
        {"skills": ["x" * (LIMITS.skill + 1)]},
        {"skills": [str(i) for i in range(LIMITS.skills + 1)]},
        {"telegram_id": 11},
        {"city": "invalid\x00"},
        {"skills": [False]},
    ],
)
async def test_profile_validation(client, owners, patch):
    auth = bearer(await login(client, {"id": owners[0], "first_name": "Тест"}))
    response = await client.put(URL, headers=auth, json=VALUE | patch)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_request"


async def test_accounts_profiles_and_session_lifecycle(client, owners):
    user = {
        "id": owners[0],
        "first_name": "Анна",
        "last_name": "Иванова",
        "username": "before",
        "language_code": "ru",
        "photo_url": "https://example.org/a.jpg",
    }
    first = await login(client, user)
    auth = bearer(first)
    a = first["participant"]
    assert a["display_name"] == "Анна"
    assert set(a) == {"display_name", "created_at", "updated_at", "last_login_at"}
    assert "profile" not in first
    assert (await client.get("/api/v1/me", headers=auth)).json() == a
    assert (await client.get(URL, headers=auth)).json()["profile"] is None
    result = await client.put(URL, headers=auth, json=VALUE)
    assert result.json()["profile"]["skills"] == ["SQL"]
    assert (await client.patch("/api/v1/me", json={"display_name": "Ира"})).status_code == 401
    for value in (
        {"display_name": " "},
        {"display_name": "x" * 81},
        {"display_name": "Чужое", "telegram_id": owners[1]},
    ):
        assert (await client.patch("/api/v1/me", headers=auth, json=value)).status_code == 422
    changed = await client.patch("/api/v1/me", headers=auth, json={"display_name": "Ира"})
    assert changed.json()["display_name"] == "Ира"
    second = await login(client, {"id": owners[0], "first_name": "Другое", "username": "after"})
    assert second["participant"]["display_name"] == "Ира"
    assert second["participant"]["created_at"] == a["created_at"]
    assert (await client.get(URL, headers=bearer(second))).json()["profile"] == result.json()[
        "profile"
    ]
    other = await login(client, {"id": owners[1], "first_name": "Нина"})
    assert other["participant"]["display_name"] == "Нина"
    assert (await client.get(URL, headers=bearer(other))).json()["profile"] is None
    assert first["access_token"] != second["access_token"]
    with psycopg.connect() as conn:
        conn.execute(
            "UPDATE participant_sessions SET expires_at=now() WHERE token_hash=%s",
            (token_hash(first["access_token"]),),
        )
    assert (await client.get("/api/v1/me", headers=auth)).status_code == 401
    assert (await client.put(URL, headers=auth, json=VALUE)).status_code == 401
    assert (await client.get(URL, headers=bearer(second))).status_code == 200


async def test_concurrent_first_login_and_repeat_migrations(client, owners):
    user = {"id": owners[0], "first_name": "Тест"}
    data = await asyncio.gather(*(login(client, user) for _ in range(6)))
    assert len({item["access_token"] for item in data}) == 6
    assert all(item["participant"]["display_name"] == "Тест" for item in data)
    migrate()
    with psycopg.connect() as conn:
        for table, count in (("participant_accounts", 1), ("personal_profiles", 0)):
            assert conn.execute(
                f"SELECT count(*) FROM {table} WHERE telegram_id=%s", (owners[0],)
            ).fetchone() == (count,)
        assert conn.execute(
            "SELECT count(*) FROM schema_migrations WHERE version='002_accounts_and_sessions'"
        ).fetchone() == (1,)


async def test_signed_second_reached_in_one_request(client, owners):
    # The old verifier rejected this on the first request and accepted it after a manual retry.
    user = {"id": owners[0], "first_name": "Тест"}
    future = int(time()) + 1
    raw = signed(user, age=int(time()) - future)
    result = await client.post("/api/v1/auth/telegram", json={"init_data": raw})
    assert result.status_code == 200
    assert int(time()) >= future
    for invalid in (signed(user, age=-20), signed(user, age=400), raw.replace("user=", "x=")):
        assert (
            await client.post("/api/v1/auth/telegram", json={"init_data": invalid})
        ).status_code == 401
