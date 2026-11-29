"""Verify Telegram's raw, URL-encoded initData using the bot-token HMAC scheme."""

import hashlib
import hmac
import re
from urllib.parse import parse_qsl


class InvalidInitData(ValueError):
    pass


def verify_init_data(raw: str, token: str, *, now: int, ttl: int) -> dict[str, str]:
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
    timestamp = fields.get("auth_date", "")
    if not re.fullmatch(r"[0-9]{1,12}", timestamp) or not 0 <= now - int(timestamp) <= ttl:
        raise InvalidInitData
    return fields
