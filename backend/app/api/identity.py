import asyncio
import json
import logging
import re
import time
from typing import Annotated

from fastapi import Header
from psycopg import OperationalError

from app.account.models import Owner, TelegramUser
from app.account.repository import find_participant
from app.api.errors import ApiError
from app.core.config import Settings
from app.core.telegram import InvalidAuthDate, auth_timestamp, check_age, signed_fields

logger = logging.getLogger("uvicorn.error")


def unauthorized() -> ApiError:
    return ApiError(401, "invalid_init_data", "Откройте приложение заново в Telegram.")


async def verified_user(raw: str, settings: Settings) -> TelegramUser:
    token = settings.bot_token.get_secret_value() if settings.bot_token else ""
    if not token:
        raise ApiError(503, "auth_unavailable", "Проверка Telegram временно недоступна.")
    try:
        fields = signed_fields(raw, token)
        timestamp = auth_timestamp(fields)
        # Only a verified packet can wait, and only until the signed second actually begins.
        delay = timestamp - time.time()
        if 0 < delay <= 3:
            logger.info("Telegram login waiting for signed second (%.2fs)", delay)
            await asyncio.sleep(delay)
        check_age(timestamp, int(time.time()), settings.init_data_ttl_seconds)
        return TelegramUser.model_validate(json.loads(fields.get("user", "")))
    except InvalidAuthDate as exc:
        logger.warning("Telegram login rejected: %s (age=%ds)", exc, int(time.time()) - timestamp)
        raise unauthorized() from None
    except (ValueError, RecursionError):
        logger.info("Telegram login rejected: invalid signed payload or user")
        raise unauthorized() from None


def current_owner(authorization: Annotated[str | None, Header()] = None) -> Owner:
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() == "bearer" and re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        try:
            participant = find_participant(token)
        except OperationalError:
            raise ApiError(503, "account_unavailable", "Аккаунт временно недоступен.") from None
        if participant:
            return participant
    raise ApiError(401, "session_expired", "Требуется повторный вход через Telegram.")
