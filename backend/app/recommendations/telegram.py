import http.client
import json
import os
from urllib.parse import urlsplit


def send(owner, nid, message, *, room=None):
    realm = os.getenv("BILLING_ENV", "production")
    if realm == "emulator":
        return "failed", "configuration", None
    token = os.getenv("BILLING_TEST_BOT_TOKEN" if realm == "telegram_test" else "BOT_TOKEN", "")
    base = os.getenv("MINI_APP_URL", "").rstrip("/")
    if not token or urlsplit(base).scheme != "https":
        return "failed", "configuration", None
    conn = http.client.HTTPSConnection("api.telegram.org", timeout=8)
    try:
        try:
            conn.connect()
        except OSError:
            return "retry", "connection", None
        data = {
            "chat_id": owner,
            "text": message,
            "reply_markup": {
                "inline_keyboard": [
                    [
                        {
                            "text": "Открыть чат" if room else "Открыть внятно",
                            "web_app": {
                                "url": base
                                + (
                                    "/chats/" + str(room)
                                    if room
                                    else "/notifications" + ("/" + str(nid) if nid else "")
                                )
                            },
                        }
                    ]
                ]
            },
        }
        conn.request(
            "POST",
            "/bot" + token + ("/test/" if realm == "telegram_test" else "/") + "sendMessage",
            json.dumps(data).encode(),
            {"Content-Type": "application/json"},
        )
        response = conn.getresponse()
        payload = json.loads(response.read(65536))
        if response.status == 200 and payload.get("ok"):
            return "sent", None, int(payload["result"]["message_id"])
        if response.status == 429:
            return (
                "retry",
                "rate_limit",
                max(1, int(payload.get("parameters", {}).get("retry_after", 60))),
            )
        if (
            response.status == 403
            or response.status == 400
            and "chat not found" in str(payload.get("description", "")).lower()
        ):
            return "blocked", "unavailable", None
        if response.status >= 500 and payload.get("ok") is False:
            return "retry", "upstream", None
        return "failed", "telegram_rejected", None
    except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError):
        return "uncertain", "unknown_outcome", None
    finally:
        conn.close()
