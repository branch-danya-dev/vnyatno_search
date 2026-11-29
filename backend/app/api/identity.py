import json
import time
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Header

from app.api.errors import ApiError
from app.core.config import Settings, get_settings
from app.core.telegram import InvalidInitData, verify_init_data


@dataclass(frozen=True)
class TelegramOwner:
    id: int
    name: str


def unauthorized() -> ApiError:
    return ApiError(401, "invalid_init_data", "Откройте приложение заново в Telegram.")


def verified_fields(raw: str, settings: Settings) -> dict[str, str]:
    token = settings.bot_token.get_secret_value() if settings.bot_token else ""
    if not token:
        raise ApiError(503, "auth_unavailable", "Проверка Telegram временно недоступна.")
    try:
        return verify_init_data(
            raw, token, now=int(time.time()), ttl=settings.init_data_ttl_seconds
        )
    except InvalidInitData:
        raise unauthorized() from None


def current_owner(
    settings: Annotated[Settings, Depends(get_settings)],
    authorization: Annotated[str | None, Header()] = None,
) -> TelegramOwner:
    scheme, _, raw = (authorization or "").partition(" ")
    if scheme.lower() != "tma" or not raw:
        raise unauthorized()
    fields = verified_fields(raw, settings)
    try:
        user = json.loads(fields.get("user", ""))
    except (ValueError, RecursionError):
        raise unauthorized() from None
    owner_id = user.get("id") if isinstance(user, dict) else None
    if type(owner_id) is not int or not 0 < owner_id < 2**52:
        raise unauthorized()
    parts = [user.get("first_name"), user.get("last_name")]
    name = " ".join(part.strip() for part in parts if isinstance(part, str) and part.strip())
    if "\x00" in name or any(0xD800 <= ord(c) <= 0xDFFF for c in name):
        name = ""
    return TelegramOwner(owner_id, name)
