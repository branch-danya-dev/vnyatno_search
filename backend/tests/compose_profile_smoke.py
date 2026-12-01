"""Exercise the real HTTP proxy and database on an isolated Compose CI stack."""

import binascii
import hashlib
import hmac
import json
import os
import struct
import subprocess
import sys
import time
import zlib
from urllib.parse import urlencode
from urllib.request import Request, urlopen


def tiny_png():
    def chunk(kind, data):
        payload = kind + data
        return struct.pack(">I", len(data)) + payload + struct.pack(">I", binascii.crc32(payload))

    hdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", hdr)
        + chunk(b"IDAT", zlib.compress(bytes(4)))
        + chunk(b"IEND", b"")
    )


def main(operation: str) -> None:
    fields = {
        "auth_date": str(int(time.time())),
        "user": json.dumps({"id": 8821, "first_name": "Тест"}),
    }
    key = hmac.digest(b"WebAppData", os.environ["BOT_TOKEN"].encode(), "sha256")
    check = "\n".join(f"{k}={v}" for k, v in sorted(fields.items()))
    fields["hash"] = hmac.new(key, check.encode(), hashlib.sha256).hexdigest()
    auth = Request(
        "http://127.0.0.1:8080/api/v1/auth/telegram",
        data=json.dumps({"init_data": urlencode(fields)}).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urlopen(auth, timeout=10) as response:
        session = json.load(response)
    assert session["participant"]["display_name"] == "Тест"
    headers = {
        "Authorization": "Bearer " + session["access_token"],
        "Content-Type": "application/json",
    }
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
    resumes = "http://127.0.0.1:8080/api/v1/me/resumes"

    def call(url, method="GET", data=None, mime="application/json"):
        req = Request(url, data=data, method=method, headers=headers | {"Content-Type": mime})
        with urlopen(req, timeout=10) as result:
            return result.read()

    if operation == "create":
        subprocess.run(
            [
                "node",
                "--input-type=module",
                "-e",
                "import {grantReviewPeriod} from './frontend/tests/profile-fixture.mjs';"
                "grantReviewPeriod(8821)",
            ],
            check=True,
        )
        row = json.loads(call(resumes, "POST", b""))
        target = resumes + "/" + row["id"]
        data = {
            "first_name": "Анна",
            "position": "Отдельный черновик",
            "education": [{"school": "Университет"}],
        }
        row = json.loads(call(target + "?version=1", "PUT", json.dumps(data).encode()))
        raw = tiny_png()
        call(target + "/photo?version=" + str(row["revision"]), "PUT", raw, "image/png")
    else:
        rows = json.loads(call(resumes))
        row = next(x for x in rows if x["position"] == "Отдельный черновик")
        target = resumes + "/" + row["id"]
        assert json.loads(call(target))["data"]["education"][0]["school"] == "Университет"
        assert row["status"] == "draft" and call(target + "/photo").startswith(b"\xff\xd8")

    teams = "http://127.0.0.1:8080/api/v1/me/teams"
    if operation == "create":
        a = json.loads(call(teams, "POST", b'{"kind":"project"}'))
        team = teams + "/" + a["id"]
        data = {"kind": "project", "name": "Persistent project", "stage": "testing"}
        a = json.loads(call(team + "?version=1", "PUT", json.dumps(data).encode()))
        call(team + "/logo?version=" + str(a["revision"]), "PUT", tiny_png(), "image/png")
        offers = team + "/offers"
        offer = json.loads(call(offers, "POST", b'{"kind":"project"}'))
        draft = {
            "kind": "project",
            "title": "Сохранённая роль",
            "payments": [{"kind": "fixed", "cash": {"minimum": "125.01", "maximum": "140.55"}}],
        }
        call(offers + "/" + offer["id"] + "?version=1", "PUT", json.dumps(draft).encode())
        call(teams, "POST", b'{"kind":"startup"}')
        call(team + "/active", "PUT", b"")
    else:
        state = json.loads(call(teams))
        assert len(state["teams"]) == 2
        team = teams + "/" + state["active_id"]
        saved = json.loads(call(team))
        assert saved["data"]["name"] == "Persistent project" and saved["status"] == "draft"
        assert call(team + "/logo").startswith(b"\xff\xd8")
        offers = json.loads(call(team + "/offers"))
        assert len(offers) == 1 and offers[0]["status"] == "draft"
        assert offers[0]["data"]["title"] == "Сохранённая роль"
        assert offers[0]["data"]["payments"][0]["cash"]["minimum"] == "125.01"


if __name__ == "__main__":
    main(sys.argv[1])
