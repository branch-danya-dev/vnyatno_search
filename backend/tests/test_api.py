import hashlib
import hmac
from time import time

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.main import app

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
async def client(monkeypatch):
    monkeypatch.setenv("BOT_TOKEN", "test-api-only")
    monkeypatch.setenv("INIT_DATA_TTL_SECONDS", "60")
    get_settings.cache_clear()
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as test_client,
    ):
        yield test_client
    get_settings.cache_clear()


def signed(timestamp):
    field = f"auth_date={timestamp}"
    key = hmac.digest(b"WebAppData", b"test-api-only", "sha256")
    mac = hmac.new(key, field.encode(), hashlib.sha256).hexdigest()
    return f"{field}&hash={mac}"


async def test_health(client):
    response = await client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


async def test_signature_without_user_cannot_create_account(client):
    response = await client.post("/api/v1/auth/telegram", json={"init_data": signed(int(time()))})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "invalid_init_data"


@pytest.mark.parametrize("data", ["invalid", signed(1)])
async def test_invalid_or_expired(client, data):
    response = await client.post("/api/v1/auth/telegram", json={"init_data": data})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "invalid_init_data"


async def test_no_credentials_or_validation_echo(client):
    payload = {"initDataUnsafe": "sensitive-fixture"}
    response = await client.post("/api/v1/auth/telegram", json=payload)
    assert response.status_code == 422
    assert "sensitive-fixture" not in response.text


async def test_unconfigured_verifier_fails_closed(client, monkeypatch):
    monkeypatch.delenv("BOT_TOKEN")
    get_settings.cache_clear()
    assert (await client.get("/api/v1/health")).status_code == 200
    response = await client.post("/api/v1/auth/telegram", json={"init_data": signed(int(time()))})
    assert response.status_code == 503
