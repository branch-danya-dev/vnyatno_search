from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from psycopg import OperationalError
from pydantic import BaseModel, ConfigDict, Field

from app.account.models import Login, Participant
from app.account.repository import start_session
from app.api.errors import ApiError
from app.api.identity import current_owner, verified_user
from app.core.config import Settings, get_settings

router = APIRouter(prefix="/api/v1")


class Health(BaseModel):
    status: Literal["ok"] = "ok"


class TelegramCredentials(BaseModel):
    model_config = ConfigDict(extra="forbid")
    init_data: str = Field(min_length=1, max_length=16384, repr=False)


@router.get("/health", response_model=Health)
def health() -> Health:
    return Health()


@router.post("/auth/telegram")
def login(
    credentials: TelegramCredentials, settings: Annotated[Settings, Depends(get_settings)]
) -> Login:
    user = verified_user(credentials.init_data, settings)
    try:
        return start_session(user, settings.session_ttl_seconds)
    except OperationalError:
        raise ApiError(
            503, "account_unavailable", "Сервис аккаунтов временно недоступен."
        ) from None


@router.get("/me")
def me(owner: Annotated[Participant, Depends(current_owner)]) -> Participant:
    return owner
