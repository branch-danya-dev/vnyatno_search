"""Verify Telegram's raw, URL-encoded initData using the bot-token HMAC scheme."""

import hashlib
import hmac
import re
from urllib.parse import parse_qsl


class InvalidInitData(ValueError):
    pass


class InvalidAuthDate(InvalidInitData):
    pass


def signed_fields(raw: str, token: str) -> dict[str, str]:
    if not token or not raw.isascii() or len(raw) > 16384 or re.search(r"%(?![\da-fA-F]{2})", raw):
        raise InvalidInitData
    try:
        pairs = parse_qsl(
            raw, keep_blank_values=True, strict_parsing=True, errors="strict", max_num_fields=64
        )
    except ValueError:
        raise InvalidInitData from None

    fields = dict(pairs)
    if len(fields) != len(pairs) or any(
        not re.fullmatch(r"[A-Za-z0-9_]+", key) or "\n" in value or "\r" in value
        for key, value in pairs
    ):
        raise InvalidInitData
    supplied = fields.pop("hash", "")
    if not re.fullmatch(r"[a-f0-9]{64}", supplied):
        raise InvalidInitData

    # In the bot-token scheme every received field except hash is signed.
    message = "\n".join(f"{key}={fields[key]}" for key in sorted(fields))
    key = hmac.digest(b"WebAppData", token.encode(), "sha256")
    expected = hmac.new(key, message.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, supplied):
        raise InvalidInitData
    return fields


def auth_timestamp(fields: dict[str, str]) -> int:
    timestamp = fields.get("auth_date", "")
    if not re.fullmatch(r"[0-9]{1,12}", timestamp):
        raise InvalidInitData
    return int(timestamp)


def check_age(timestamp: int, now: int, ttl: int) -> None:
    if not 0 <= now - timestamp <= ttl:
        raise InvalidAuthDate("future" if timestamp > now else "expired")


def verify_init_data(raw: str, token: str, *, now: int, ttl: int) -> dict[str, str]:
    fields = signed_fields(raw, token)
    check_age(auth_timestamp(fields), now, ttl)
    return fields
