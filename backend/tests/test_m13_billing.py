import os
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from uuid import uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row
from test_m12_recommendations import new_external, run_search, saved
from test_trust import schema as schema

from app.account.models import TelegramUser
from app.account.repository import start_session
from app.billing import ledger, provider
from app.db.migrate import migrate
from app.main import app
from app.recommendations.delivery import deliver

B = "/api/v1/billing"
A = "/api/v1/trust/staff/billing"


def db():
    return psycopg.connect(row_factory=dict_row, autocommit=True)


def member(uid):
    token = start_session(TelegramUser(id=uid, first_name="Стенд"), 3600).access_token
    return TestClient(app, headers={"Authorization": "Bearer " + token})


@pytest.fixture
def actors(schema, monkeypatch):
    monkeypatch.setenv("BILLING_ENV", "emulator")
    monkeypatch.setenv("BILLING_TEST_DATABASE", os.environ["PGDATABASE"])
    monkeypatch.setenv("BILLING_FINANCE_ADMINS", "7001")
    migrate()
    admin, a, b = member(7001), member(7002), member(7003)
    with db() as c:
        c.execute("INSERT INTO trust_roles VALUES (7001,'admin'),(7003,'moderator')")
    assert a.get(B).json()["plan"] == "free"
    assert a.get(B).json()["enforcing"] is False
    v = admin.post(
        A + "/versions",
        json={
            "price": 50,
            "terms": "Условия изолированного теста",
            "description": "Тестовый период",
        },
    ).json()["id"]
    cmd = {"version": v, "accept": True}
    assert a.post(B + "/orders", json=cmd).status_code == 409
    assert admin.put(
        A + "/config", json={"sales": True, "enforce": True, "available": True}
    ).is_success
    return admin, a, b, cmd


def event(
    oid, kind="paid", charge="initial", key=None, owner=7002, amount=50, first=True, until=None
):
    now = int(time.time())
    return ledger.Event(
        kind=kind,
        key=key or str(uuid4()),
        owner=owner,
        payload=oid,
        charge=charge,
        amount=amount,
        currency="XTR",
        date=now,
        until=until or now + 2592000,
        recurring=True,
        first=first,
    )


def emit(e):
    with db() as c, c.transaction():
        return ledger.process(c, e)


def test_invoice_retry_and_checkout_use_the_original_order(actors, monkeypatch):
    _, buyer, other, cmd = actors
    order_id = buyer.post(B + "/orders", json=cmd).json()["id"]
    path = B + "/orders/" + order_id + "/invoice"
    calls = []

    def create_link(method, params):
        assert method == "createInvoiceLink"
        assert params["payload"] == order_id and params["prices"][0]["amount"] == 50
        calls.append(method)
        if len(calls) == 1:
            raise provider.ProviderError("connection")
        return "https://t.me/$test"

    monkeypatch.setattr(provider, "call", create_link)
    assert other.post(path).status_code == 404
    assert buyer.post(path).status_code == 503
    assert buyer.get(B + "/orders/" + order_id).json()["state"] == "pending"
    assert buyer.post(path).json() == buyer.post(path).json() == {"url": "https://t.me/$test"}
    assert len(calls) == 2
    assert not emit(event(order_id, "checkout").model_copy(update={"currency": "USD"}))["ok"]
    assert buyer.get(B).json()["plan"] == "free"
    assert buyer.get(B + "/payments").json() == []


def test_lifecycle_and_boundaries(actors, monkeypatch):
    admin, a, b, cmd = actors
    assert b.get(A).status_code == 403
    assert not a.get(B + "/entitlements").json()["features"]
    assert a.post(B + "/orders", json=cmd | {"price": 1}).status_code == 422
    assert a.post(B + "/orders", json=cmd | {"owner": 7003}).status_code == 422
    with ThreadPoolExecutor(max_workers=2) as pool:
        ids = list(pool.map(lambda _: a.post(B + "/orders", json=cmd).json()["id"], range(2)))
    oid = ids[0]
    assert len(set(ids)) == 1 and b.get(B + "/orders/" + oid).status_code == 404
    assert a.post(B + "/orders/" + oid + "/paid").status_code in (404, 405)
    assert a.post("/internal/billing/events", json={}).status_code == 403
    assert not emit(event(oid, "checkout", owner=7003))["ok"]
    assert not emit(event(oid, "checkout", amount=1))["ok"]
    checkout = event(oid, "checkout")
    assert emit(checkout)["ok"] and emit(checkout)["ok"]
    assert a.get(B).json()["plan"] == "free"
    until = int(time.time()) + 2592000
    renewal = event(oid, charge="renewal", first=False, until=until + 2592000)
    # A committed renewal may arrive before the first payment update.
    assert emit(renewal)["ok"]
    first = event(oid, until=until)
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert all(r["ok"] for r in pool.map(emit, [first, first]))
    assert emit(first.model_copy(update={"key": "redelivery"}))["ok"]
    account = a.get(B).json()
    assert account["plan"] == "plus"
    assert (
        datetime.fromisoformat(account["subscription"]["paid_until"]).timestamp() == until + 2592000
    )
    assert len(a.get(B + "/payments").json()) == 2
    assert not emit(event(oid, "checkout"))["ok"]
    assert not b.get(B + "/payments").json()
    assert a.post(B + "/orders", json=cmd).status_code == 409
    assert admin.post(
        A + "/versions",
        json={"price": 90, "terms": "Новые тестовые условия", "description": "Новая версия"},
    ).is_success
    assert a.get(B).json()["subscription"]["price"] == 50
    assert a.get(B).json()["offer"]["price"] == 90
    assert admin.put(
        A + "/config", json={"sales": False, "enforce": True, "available": False}
    ).is_success
    assert a.get(B + "/entitlements").json()["features"]
    # New sales can close while Telegram continues billing the accepted version.
    assert not emit(event(oid, "checkout", first=False))["ok"]
    assert emit(event(oid, charge="renewal-next", first=False, until=until + 2 * 2592000))["ok"]
    assert len(a.get(B + "/payments").json()) == 3
    calls = []

    def telegram(method, params):
        calls.append((method, params))
        return True

    monkeypatch.setattr(provider, "call", telegram)
    assert b.post(B + "/subscriptions/" + oid + "/cancel").status_code == 404
    assert a.post(B + "/subscriptions/" + oid + "/cancel").is_success
    assert a.get(B).json()["subscription"]["state"] == "active"
    assert calls[-1] == (
        "editUserStarSubscription",
        {"user_id": 7002, "telegram_payment_charge_id": "initial", "is_canceled": True},
    )
    assert not emit(event(oid, "checkout", first=False))["ok"]
    assert (
        b.post(
            B + "/support", json={"charge": "initial", "topic": "refund", "body": "Возврат"}
        ).status_code
        == 404
    )
    ticket = a.post(
        B + "/support", json={"charge": "initial", "topic": "refund", "body": "Возврат"}
    ).json()["id"]
    refund = A + "/support/" + ticket + "/refund"
    assert b.post(refund, json={"reason": "Проверка"}).status_code == 403
    assert admin.post(refund, json={"reason": "Проверка"}).json()["state"] == "confirmed"
    assert admin.post(refund, json={"reason": "Повтор"}).status_code in (404, 409)
    assert [m for m, _ in calls].count("refundStarPayment") == 1
    assert admin.get(A).json()["metrics"]["net"] == 100
    assert emit(event(oid, "refund"))["ok"]


def test_expiry_worker_and_free_searches(actors):
    _, a, _, cmd = actors
    path = "/api/v1/me/searches"
    conditions = {
        "name": "Внешние",
        "mode": "work",
        "filters": {"origin": "external"},
        "active": True,
        "notify": True,
    }
    assert a.post(path, json=conditions).status_code == 403
    assert a.post(path, json=conditions | {"active": False}).is_success
    oid = a.post(B + "/orders", json=cmd).json()["id"]
    now = int(time.time())
    assert emit(event(oid, until=now + 3).model_copy(update={"date": now - 2591900}))["ok"]
    saved(a, filters={"origin": "external"})
    with db() as c:
        c.execute("INSERT INTO bot_private_chats(owner_id) VALUES(7002)")
        assert a.put(
            "/api/v1/me/notification-preferences", json={"work": "immediate", "telegram": True}
        ).is_success
        new_external(c, "before")
        run_search(c)
        assert c.execute("SELECT count(*) AS n FROM notification_deliveries").fetchone()["n"] == 1
        time.sleep(max(0, now + 3.1 - time.time()))
        assert deliver(c, lambda *_: pytest.fail("Expired subscription reached Telegram"))
        new_external(c, "after", "after")
        run_search(c)
        assert c.execute("SELECT count(*) AS n FROM recommendation_items").fetchone()["n"] == 1
        assert len(a.get(path).json()) == 2
        assert a.get("/api/v1/discovery/offers?origin=external").json()["total"] >= 1
        assert a.get(B).json()["subscription"]["state"] == "expired"
        assert a.post(B + "/orders", json=cmd).json()["id"] != oid


def test_refund_before_charge_reconciliation_and_ambiguity(actors, monkeypatch):
    admin, a, _, cmd = actors
    oid = a.post(B + "/orders", json=cmd).json()["id"]
    assert emit(event(oid, "refund"))["status"] == "waiting_payment"
    assert emit(event(oid))["ok"]
    assert a.get(B).json()["subscription"]["state"] == "refunded"
    second = a.post(B + "/orders", json=cmd).json()["id"]
    assert emit(event(second, charge="fresh"))["ok"]

    def ambiguous(method, params):
        if method == "editUserStarSubscription":
            return True
        raise provider.ProviderError("unknown_result", True)

    monkeypatch.setattr(provider, "call", ambiguous)
    ticket = a.post(
        B + "/support", json={"charge": "fresh", "topic": "refund", "body": "Тест"}
    ).json()["id"]
    url = A + "/support/" + ticket + "/refund"
    assert admin.post(url, json={"reason": "Проверено"}).json()["state"] == "uncertain"
    assert admin.post(url, json={"reason": "Повтор"}).status_code == 409
    assert a.get(B).json()["plan"] == "plus"

    def statement(method, params):
        if method == "getMyStarBalance":
            return {"amount": 0}
        return {
            "transactions": [
                {"id": "fresh", "amount": 50, "receiver": {"type": "user", "user": {"id": 7002}}},
                {
                    "id": "unknown",
                    "amount": 50,
                    "source": {
                        "type": "user",
                        "transaction_type": "invoice_payment",
                        "user": {"id": 7002},
                    },
                },
            ]
        }

    monkeypatch.setattr(provider, "call", statement)
    assert admin.post(A + "/reconcile").json()["state"] == "ok"
    assert a.get(B).json()["plan"] == "free"
    assert a.get(B + "/support").json()[0]["reply"] == "Возврат подтверждён Telegram."
    assert not any(i["code"] == "refund_uncertain" for i in admin.get(A).json()["issues"])
    assert any(i["code"] == "unmatched_payment" for i in admin.get(A).json()["issues"])
    assert len(a.get(B + "/payments").json()) == 2
    with db() as c:
        with pytest.raises(psycopg.Error):
            c.execute("DELETE FROM billing_payments")
    monkeypatch.setenv("BILLING_ENV", "production")
    with pytest.raises(RuntimeError, match="mismatch"):
        migrate()


def test_profile_resume_slots_and_existing_portfolios(actors):
    _, buyer, other, cmd = actors
    url = "/api/v1/me/resumes"
    with ThreadPoolExecutor(max_workers=2) as pool:
        replies = list(pool.map(lambda _: buyer.post(url), range(2)))
    assert sorted(r.status_code for r in replies) == [201, 403]
    original = next(r.json() for r in replies if r.status_code == 201)
    duplicate = f"{url}/{original['id']}/actions/duplicate?version=1"
    assert buyer.post(duplicate).status_code == 403
    assert other.post(duplicate).status_code == 404
    legacy = {"name": "Test", "headline": "Other", "about": "", "skills": [], "city": ""}
    assert buyer.put("/api/v1/me/profile", json=legacy).status_code == 403
    assert not buyer.get(url + "/collection").json()["additional"]
    oid = buyer.post(B + "/orders", json=cmd).json()["id"]
    assert emit(event(oid, "checkout"))["ok"]
    assert emit(event(oid))["ok"]
    assert buyer.get(url + "/collection").json()["additional"]
    copy = buyer.post(duplicate).json()
    assert copy["id"] != original["id"]
    case = buyer.post("/api/v1/me/portfolio/cases").json()["id"]
    selection = f"{url}/{copy['id']}/portfolio"
    assert buyer.put(selection, json={"version": 1, "ids": [case]}).is_success
    assert not buyer.get(f"{url}/{original['id']}/portfolio").json()["items"]
    assert other.get(f"/api/v1/portfolio/cases/{case}").status_code == 404
    assert emit(event(oid, "refund"))["ok"]
    result = buyer.get(url + "/collection").json()
    assert not result["additional"] and len(result["resumes"]) == 2
    assert buyer.post(url).status_code == 403
    assert buyer.post(duplicate).status_code == 403
    assert buyer.get(selection).json()["items"][0]["id"] == case
