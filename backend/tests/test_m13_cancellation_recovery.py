from concurrent.futures import ThreadPoolExecutor
from threading import Event

import pytest
from test_m13_billing import B, db, emit, event
from test_m13_billing import actors as actors
from test_trust import schema as schema

from app.billing import operations, provider


def paid_order(actors):
    _, buyer, _, purchase = actors
    oid = buyer.post(B + "/orders", json=purchase).json()["id"]
    assert emit(event(oid))["ok"]
    return buyer, oid


def test_cancel_can_retry_an_uncertain_response(actors, monkeypatch):
    buyer, oid = paid_order(actors)
    calls = []

    def telegram(method, params):
        calls.append((method, params))
        if len(calls) == 1:
            raise provider.ProviderError("unknown_result", True)
        return True

    monkeypatch.setattr(provider, "call", telegram)
    path = B + "/subscriptions/" + oid + "/cancel"
    assert buyer.post(path).status_code == 503
    assert buyer.get(B).json()["subscription"]["cancellation"] == "uncertain"
    assert buyer.post(path).json() == {"state": "cancelled"}
    assert buyer.post(path).json() == {"state": "cancelled"}
    assert len(calls) == 2
    assert all(
        method == "editUserStarSubscription" and params["is_canceled"] is True
        for method, params in calls
    )
    assert buyer.get(B).json()["plan"] == "plus"


def test_cancel_process_interruption_does_not_leave_an_unrecoverable_request(actors, monkeypatch):
    buyer, oid = paid_order(actors)

    class Interrupted(BaseException):
        pass

    def crash(*_):
        raise Interrupted

    monkeypatch.setattr(provider, "call", crash)
    with pytest.raises(Interrupted):
        operations.cancel(7002, oid)
    monkeypatch.setattr(provider, "call", lambda *_: True)
    assert operations.cancel(7002, oid) == {"state": "cancelled"}
    assert buyer.get(B).json()["plan"] == "plus"


def test_cancel_recovers_an_old_requested_state_and_serializes_retries(actors, monkeypatch):
    _, oid = paid_order(actors)
    with db() as conn:
        conn.execute(
            "UPDATE billing_subscriptions SET cancellation='requested' WHERE id=%s", (oid,)
        )
    entered, finish = Event(), Event()
    calls = []

    def telegram(*_):
        calls.append(1)
        entered.set()
        assert finish.wait(5)
        return True

    monkeypatch.setattr(provider, "call", telegram)
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(operations.cancel, 7002, oid)
        assert entered.wait(5)
        second = pool.submit(operations.cancel, 7002, oid)
        finish.set()
        assert first.result() == second.result() == {"state": "cancelled"}
    assert len(calls) == 1
