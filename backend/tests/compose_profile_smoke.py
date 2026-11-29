"""Exercise the real HTTP proxy and database on an isolated Compose CI stack."""

import hashlib
import hmac
import json
import os
import sys
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen


def main(operation: str) -> None:
    fields = {"auth_date": str(int(time.time())), "user": json.dumps({"id": 8821})}
    key = hmac.digest(b"WebAppData", os.environ["BOT_TOKEN"].encode(), "sha256")
    check = "\n".join(f"{k}={v}" for k, v in sorted(fields.items()))
    fields["hash"] = hmac.new(key, check.encode(), hashlib.sha256).hexdigest()
    headers = {"Authorization": "tma " + urlencode(fields), "Content-Type": "application/json"}
    value = {"name": "Test", "headline": "Persistence", "skills": ["SQL"], "about": "", "city": ""}
    body = json.dumps(value).encode() if operation == "create" else None
    request = Request(
        "http://127.0.0.1:8080/api/v1/me/profile",
        data=body,
        headers=headers,
        method="PUT" if body else "GET",
    )
    with urlopen(request, timeout=10) as response:
        assert json.load(response)["profile"] == value


if __name__ == "__main__":
    main(sys.argv[1])
