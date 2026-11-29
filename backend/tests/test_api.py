import hashlib
import hmac
from time import time

import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import app


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("BOT_TOKEN", "test-api-only")
    monkeypatch.setenv("INIT_DATA_TTL_SECONDS", "60")
    get_settings.cache_clear()
    with TestClient(app) as test_client:
        yield test_client
    get_settings.cache_clear()


def signed(timestamp):
    field = f"auth_date={timestamp}"
    key = hmac.digest(b"WebAppData", b"test-api-only", "sha256")
    mac = hmac.new(key, field.encode(), hashlib.sha256).hexdigest()
    return f"{field}&hash={mac}"


def test_health(client):
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_auth(client):
    response = client.post("/api/v1/auth/telegram", json={"init_data": signed(int(time()))})
    assert response.status_code == 200
    assert response.json() == {"verified": True}


@pytest.mark.parametrize("data", ["invalid", signed(1)])
def test_invalid_or_expired(client, data):
    response = client.post("/api/v1/auth/telegram", json={"init_data": data})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "invalid_init_data"


def test_no_credentials_or_validation_echo(client):
    response = client.post("/api/v1/auth/telegram", json={"initDataUnsafe": "sensitive-fixture"})
    assert response.status_code == 422
    assert "sensitive-fixture" not in response.text


def test_unconfigured_verifier_fails_closed(client, monkeypatch):
    monkeypatch.delenv("BOT_TOKEN")
    get_settings.cache_clear()
    assert client.get("/api/v1/health").status_code == 200
    response = client.post("/api/v1/auth/telegram", json={"init_data": signed(int(time()))})
    assert response.status_code == 503
