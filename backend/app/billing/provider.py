import http.client
import json
import os

from app.billing.policy import environment


class ProviderError(Exception):
    def __init__(self, code, uncertain=False):
        self.code = code
        self.uncertain = uncertain


def call(method, params):
    realm = environment()
    if realm == "emulator":
        if not os.getenv("BILLING_TEST_DATABASE") or os.getenv("PGDATABASE") != os.getenv(
            "BILLING_TEST_DATABASE"
        ):
            raise ProviderError("isolation")
        conn = http.client.HTTPConnection("stars-emulator", 8091, timeout=4)
        path = "/" + method
    else:
        token = os.getenv("BILLING_TEST_BOT_TOKEN" if realm == "telegram_test" else "BOT_TOKEN", "")
        if not token:
            raise ProviderError("configuration")
        conn = http.client.HTTPSConnection("api.telegram.org", timeout=4)
        path = "/bot" + token + ("/test/" if realm == "telegram_test" else "/") + method
    try:
        try:
            conn.connect()
        except OSError:
            raise ProviderError("connection") from None
        conn.request(
            "POST", path, json.dumps(params).encode(), {"Content-Type": "application/json"}
        )
        response = conn.getresponse()
        body = json.loads(response.read(2_000_000))
        if response.status == 200 and body.get("ok"):
            return body["result"]
        raise ProviderError(
            "rate_limit" if response.status == 429 else "telegram_rejected", response.status >= 500
        )
    except (OSError, ValueError, TypeError, KeyError, http.client.HTTPException):
        raise ProviderError("unknown_result", True) from None
    finally:
        conn.close()
