from typing import Annotated, Literal

import psycopg
from fastapi import APIRouter, Depends
from psycopg import OperationalError
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from app.account.models import Login, Owner, Participant, Rename
from app.account.repository import rename, start_session
from app.api.errors import ApiError
from app.api.identity import current_owner, verified_user
from app.core.config import Settings, get_settings
from app.db.migrate import MIGRATIONS

router = APIRouter(prefix="/api/v1")


class Health(BaseModel):
    status: Literal["ok"] = "ok"


class TelegramCredentials(BaseModel):
    model_config = ConfigDict(extra="forbid")
    init_data: str = Field(min_length=1, max_length=16384, repr=False)


@router.get("/health", response_model=Health)
def health() -> Health:
    return Health()


@router.get("/ready", response_model=Health)
def ready() -> Health:
    versions = [script.stem for script in MIGRATIONS]
    try:
        with psycopg.connect(connect_timeout=2) as conn:
            conn.execute("SET LOCAL statement_timeout = '1s'")
            row = conn.execute(
                "SELECT count(*) FROM schema_migrations WHERE version=ANY(%s)", (versions,)
            ).fetchone()
    except psycopg.Error:
        row = None
    if row != (len(versions),):
        raise ApiError(503, "database_unavailable", "База данных пока не готова.")
    return Health()


@router.post("/auth/telegram")
async def login(
    credentials: TelegramCredentials, settings: Annotated[Settings, Depends(get_settings)]
) -> Login:
    user = await verified_user(credentials.init_data, settings)
    try:
        return await run_in_threadpool(start_session, user, settings.session_ttl_seconds)
    except OperationalError:
        raise ApiError(
            503, "account_unavailable", "Сервис аккаунтов временно недоступен."
        ) from None


@router.get("/me")
def me(owner: Annotated[Owner, Depends(current_owner)]) -> Participant:
    return owner


@router.patch("/me")
def update_me(value: Rename, owner: Annotated[Owner, Depends(current_owner)]) -> Participant:
    try:
        return rename(owner.telegram_id, value.display_name)
    except OperationalError:
        raise ApiError(503, "account_unavailable", "Аккаунт временно недоступен.") from None
