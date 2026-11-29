import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field

from app.api.errors import ApiError
from app.core.config import Settings, get_settings
from app.core.telegram import InvalidInitData, verify_init_data

router = APIRouter(prefix="/api/v1")


class Health(BaseModel):
    status: Literal["ok"] = "ok"


class TelegramCredentials(BaseModel):
    model_config = ConfigDict(extra="forbid")
    init_data: str = Field(min_length=1, max_length=16384, repr=False)


class Verification(BaseModel):
    verified: Literal[True] = True


@router.get("/health", response_model=Health)
def health() -> Health:
    return Health()


@router.post("/auth/telegram", response_model=Verification)
def verify(credentials: TelegramCredentials, settings: Annotated[Settings, Depends(get_settings)]):
    token = settings.bot_token.get_secret_value() if settings.bot_token else ""
    if not token:
        raise ApiError(503, "auth_unavailable", "Проверка Telegram временно недоступна.")
    try:
        verify_init_data(
            credentials.init_data, token, now=int(time.time()), ttl=settings.init_data_ttl_seconds
        )
    except InvalidInitData:
        raise ApiError(401, "invalid_init_data", "Откройте приложение заново в Telegram.") from None
    return Verification()
