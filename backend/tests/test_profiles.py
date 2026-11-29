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


def headers(user=None, age=0):
    fields = {"auth_date": str(int(time()) - age)}
    if user is not None:
        fields["user"] = json.dumps(user, ensure_ascii=False)
    key = hmac.digest(b"WebAppData", b"profile-tests", "sha256")
    message = "\n".join(f"{k}={v}" for k, v in sorted(fields.items()))
    fields["hash"] = hmac.new(key, message.encode(), hashlib.sha256).hexdigest()
    return {"Authorization": "tma " + urlencode(fields)}


URL = "/api/v1/me/profile"
VALUE = {"name": "Ирина", "headline": "Аналитик", "skills": ["SQL", " sql ", ""]}


@pytest.mark.parametrize(
    "credentials",
    [
        {},
        {"Authorization": "tma invalid"},
        headers({"id": 12}, age=600),
        headers(),
        headers({}),
        headers({"id": True}),
        headers({"id": -1}),
        headers({"id": "123"}),
        headers({"id": 2**52}),
        {k: v.replace("%3A+15", "%3A+16") for k, v in headers({"id": 15}).items()},
    ],
)
async def test_unauthorized_read_and_write(client, credentials):
    for method in ("GET", "PUT"):
        response = await client.request(
            method, URL, headers=credentials, json=VALUE if method == "PUT" else None
        )
        assert response.status_code == 401
        assert response.json()["error"]["code"] == "invalid_init_data"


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
async def test_profile_validation(client, patch):
    response = await client.put(URL, headers=headers({"id": 12}), json=VALUE | patch)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_request"


async def test_private_draft_round_trip_and_two_owners(client, owners):
    first = headers({"id": owners[0], "first_name": "Анна", "last_name": "Иванова"})
    second = headers({"id": owners[1], "first_name": "Нина"})
    initial = await client.get(URL, headers=first)
    assert initial.status_code == 200
    assert initial.headers["Cache-Control"] == "no-store"
    assert initial.json()["profile"] is None
    assert initial.json()["suggested_name"] == "Анна Иванова"
    stored = await client.put(URL, headers=first, json=VALUE | {"city": "Москва"})
    assert stored.status_code == 200
    assert stored.json()["profile"]["skills"] == ["SQL"]
    assert (await client.get(URL, headers=second)).json()["profile"] is None
    await client.put(URL, headers=second, json={"name": "Нина", "headline": "Дизайнер"})
    new_name = headers({"id": owners[0], "first_name": "Другое", "username": "changed"})
    assert (await client.get(URL, headers=new_name)).json()["profile"]["name"] == "Ирина"
    await client.put(URL, headers=new_name, json=VALUE | {"about": "Правка", "skills": []})
    saved = (await client.get(URL, headers=first)).json()["profile"]
    assert (saved["about"], saved["city"], saved["skills"]) == ("Правка", "", [])
    assert (await client.get(URL, headers=second)).json()["profile"]["name"] == "Нина"


async def test_concurrent_first_put_and_repeated_migration(client, owners):
    auth = headers({"id": owners[0]})
    responses = await asyncio.gather(*(client.put(URL, headers=auth, json=VALUE) for _ in range(5)))
    assert all(response.status_code == 200 for response in responses)
    migrate()
    with psycopg.connect() as conn:
        assert conn.execute(
            "SELECT count(*) FROM personal_profiles WHERE telegram_id=%s", (owners[0],)
        ).fetchone() == (1,)
        assert conn.execute(
            "SELECT count(*) FROM schema_migrations WHERE version='001_personal_profiles'"
        ).fetchone() == (1,)
    assert (await client.get(URL, headers=auth)).json()["profile"]["name"] == "Ирина"
