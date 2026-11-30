import json
import re
import time
from typing import Annotated

from fastapi import Header
from psycopg import OperationalError

from app.account.models import Participant, TelegramUser
from app.account.repository import find_participant
from app.api.errors import ApiError
from app.core.config import Settings
from app.core.telegram import verify_init_data


def unauthorized() -> ApiError:
    return ApiError(401, "invalid_init_data", "Откройте приложение заново в Telegram.")


def verified_user(raw: str, settings: Settings) -> TelegramUser:
    token = settings.bot_token.get_secret_value() if settings.bot_token else ""
    if not token:
        raise ApiError(503, "auth_unavailable", "Проверка Telegram временно недоступна.")
    try:
        fields = verify_init_data(
            raw, token, now=int(time.time()), ttl=settings.init_data_ttl_seconds
        )
        return TelegramUser.model_validate(json.loads(fields.get("user", "")))
    except (ValueError, RecursionError):
        raise unauthorized() from None


def current_owner(authorization: Annotated[str | None, Header()] = None) -> Participant:
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() == "bearer" and re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        try:
            participant = find_participant(token)
        except OperationalError:
            raise ApiError(503, "account_unavailable", "Аккаунт временно недоступен.") from None
        if participant:
            return participant
    raise ApiError(401, "session_expired", "Требуется повторный вход через Telegram.")
