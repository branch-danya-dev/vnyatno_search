import os
import secrets

import psycopg
import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.migrate import migrate
from app.main import app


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
        conn.execute(
            "DELETE FROM interactions WHERE candidate_id=ANY(%s) OR team_id IN "
            "(SELECT id FROM teams WHERE owner_id=ANY(%s))",
            (ids, ids),
        )
        conn.execute(
            "DELETE FROM offers USING teams WHERE team_id=teams.id AND teams.owner_id=ANY(%s)",
            (ids,),
        )
        conn.execute("DELETE FROM teams WHERE owner_id = ANY(%s)", (ids,))
        conn.execute("DELETE FROM resumes WHERE telegram_id = ANY(%s)", (ids,))
        conn.execute("DELETE FROM participant_accounts WHERE telegram_id = ANY(%s)", (ids,))
