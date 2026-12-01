import hmac
import time

from test_m13_billing import B, db, event
from test_m13_billing import actors as actors
from test_trust import schema as schema


def test_bridge_authenticates_the_exact_body_realm_and_time_before_granting(actors, monkeypatch):
    _, buyer, other, purchase = actors
    key = "isolated-bridge-key-32-characters-long"
    monkeypatch.setenv("BILLING_BRIDGE_KEY", key)
    oid = buyer.post(B + "/orders", json=purchase).json()["id"]
    receipt = event(oid)
    raw = receipt.model_dump_json()

    def send(body=raw, realm="emulator", age=0, signing_body=None):
        stamp = str(int(time.time()) - age)
        signed = body if signing_body is None else signing_body
        signature = hmac.digest(
            key.encode(), (realm + ":" + stamp + ":" + signed).encode(), "sha256"
        ).hex()
        return buyer.post(
            "/internal/billing/events",
            content=body,
            headers={"X-Billing-Time": stamp, "X-Billing-Signature": signature},
        )

    assert send(realm="production").status_code == 403
    assert send(age=120).status_code == 403
    forged = receipt.model_copy(update={"owner": 7003}).model_dump_json()
    assert send(forged, signing_body=raw).status_code == 403
    assert buyer.get(B).json()["plan"] == "free"
    with db() as conn:
        assert conn.execute("SELECT count(*) AS n FROM billing_events").fetchone()["n"] == 0
    assert send().json()["ok"]
    assert send().json()["ok"]
    assert buyer.get(B).json()["plan"] == "plus"
    assert len(buyer.get(B + "/payments").json()) == 1
    assert other.get(B + "/payments").json() == []
    # Even an authenticated bridge cannot move a recorded event to another payer.
    assert send(forged).json() == {"ok": False, "status": "conflict"}
    assert other.get(B).json()["plan"] == "free"
