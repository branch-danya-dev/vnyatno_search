import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

from aiogram.types import Update

from vnyatno_bot import billing


def fixture(paid):
    who = {"id": 912, "is_bot": False, "first_name": "Test"}
    payment = {
        "invoice_payload": "order",
        "currency": "XTR",
        "total_amount": 35,
        "telegram_payment_charge_id": "charge",
        "provider_payment_charge_id": "",
    }
    if paid:
        payment.update(
            is_recurring=True, is_first_recurring=True, subscription_expiration_date=1791000100
        )
    return Update.model_validate(
        {
            "update_id": 41,
            "message": {
                "date": 1790000100,
                "message_id": 11,
                "chat": {"type": "private", "id": 912},
                "from": who,
                ("successful_payment" if paid else "refunded_payment"): payment,
            },
        }
    )


def test_native_payments_keep_original_charge_and_period():
    paid = billing.event(fixture(True))
    refunded = billing.event(fixture(False))
    assert paid["until"] == 1791000100 and paid["recurring"] and paid["first"]
    assert paid["kind"] == "paid" and refunded["kind"] == "refund"
    assert paid["owner"] == refunded["owner"] == 912
    assert paid["charge"] == refunded["charge"] == "charge"
    assert refunded["until"] is None
    assert billing.event(fixture(True)) == paid


def test_checkout_answers_no_when_bridge_unavailable(monkeypatch):
    checkout = Update.model_validate(
        {
            "update_id": 66,
            "pre_checkout_query": {
                "id": "query",
                "from": {"id": 912, "first_name": "Test", "is_bot": False},
                "invoice_payload": "order",
                "currency": "XTR",
                "total_amount": 35,
            },
        }
    )

    class Done(BaseException):
        pass

    class Bot:
        def __init__(self):
            self.answer_pre_checkout_query = AsyncMock()
            self.offsets = []

        async def get_updates(self, **params):
            self.offsets.append(params["offset"])
            if len(self.offsets) == 1:
                return [checkout]
            raise Done

    def unavailable(*_):
        raise OSError

    monkeypatch.setattr(billing, "relay", unavailable)
    bot = Bot()
    try:
        asyncio.run(billing.poll(bot, SimpleNamespace(), "https://mini.example"))
    except Done:
        pass
    assert bot.offsets == [None, 67]
    assert bot.answer_pre_checkout_query.await_args.kwargs["ok"] is False


def test_paid_update_is_retried_before_advancing_the_telegram_offset(monkeypatch):
    paid = fixture(True)

    class Done(BaseException):
        pass

    class Bot:
        def __init__(self):
            self.offsets = []

        async def get_updates(self, **params):
            self.offsets.append(params["offset"])
            if len(self.offsets) <= 2:
                return [paid]
            raise Done

    attempts = []

    def relay(body):
        attempts.append(body)
        if len(attempts) == 1:
            raise OSError("temporary backend failure")
        return {"ok": True, "status": "applied"}

    monkeypatch.setattr(billing, "relay", relay)
    monkeypatch.setattr(billing.asyncio, "sleep", AsyncMock())
    bot = Bot()
    try:
        asyncio.run(billing.poll(bot, SimpleNamespace(), "https://mini.example"))
    except Done:
        pass
    assert bot.offsets == [None, None, 42]
    assert len(attempts) == 2 and attempts[0] == attempts[1]
