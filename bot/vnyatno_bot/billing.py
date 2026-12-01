import asyncio
import hashlib
import hmac
import json
import logging
import os
import time
from urllib.request import Request, urlopen

from aiogram import Bot, Dispatcher
from aiogram.types import Update

logger = logging.getLogger(__name__)


def event(update: Update):
    checkout = update.pre_checkout_query
    if checkout:
        return {
            "kind": "checkout",
            "key": "checkout:" + checkout.id,
            "owner": checkout.from_user.id,
            "payload": checkout.invoice_payload,
            "currency": checkout.currency,
            "amount": checkout.total_amount,
            "date": int(time.time()),
        }
    message = update.message
    if not message or message.chat.type != "private":
        return None
    payment = message.successful_payment or message.refunded_payment
    if not payment:
        return None
    until = getattr(payment, "subscription_expiration_date", None)
    return {
        "kind": "paid" if message.successful_payment else "refund",
        "key": "update:" + str(update.update_id),
        "owner": message.chat.id,
        "payload": payment.invoice_payload,
        "charge": payment.telegram_payment_charge_id,
        "amount": payment.total_amount,
        "currency": payment.currency,
        "date": int(message.date.timestamp()),
        "until": int(until.timestamp()) if hasattr(until, "timestamp") else until,
        "recurring": bool(getattr(payment, "is_recurring", False)),
        "first": bool(getattr(payment, "is_first_recurring", False)),
    }


def relay(body):
    realm = os.getenv("BILLING_ENV", "production")
    secret = os.environ["BILLING_BRIDGE_KEY"]
    raw = json.dumps(body, separators=(",", ":")).encode()
    stamp = str(int(time.time()))
    sig = hmac.new(
        secret.encode(), realm.encode() + b":" + stamp.encode() + b":" + raw, hashlib.sha256
    ).hexdigest()
    request = Request(
        "http://backend:8000/internal/billing/events",
        data=raw,
        headers={
            "Content-Type": "application/json",
            "X-Billing-Time": stamp,
            "X-Billing-Signature": sig,
        },
    )
    with urlopen(request, timeout=3) as response:
        return json.load(response)


async def poll(bot: Bot, dispatcher: Dispatcher, mini_app_url: str):
    # Confirm the Telegram update offset only after the backend commits financial events.
    offset = None
    while True:
        try:
            updates = await bot.get_updates(
                offset=offset, timeout=25, allowed_updates=["message", "pre_checkout_query"]
            )
            for update in updates:
                body = event(update)
                if body is None:
                    await dispatcher.feed_update(
                        bot, update, mini_app_url=mini_app_url, register_chat=True
                    )
                elif body["kind"] == "checkout":
                    try:
                        result = await asyncio.to_thread(relay, body)
                        ok = result.get("ok") is True
                    except (OSError, ValueError):
                        ok = False
                    try:
                        await bot.answer_pre_checkout_query(
                            pre_checkout_query_id=update.pre_checkout_query.id,
                            ok=ok,
                            error_message=None
                            if ok
                            else "Заказ недоступен. Откройте раздел подписки.",
                        )
                    except Exception:
                        logger.warning("Checkout answer unavailable")
                else:
                    await asyncio.to_thread(relay, body)
                offset = update.update_id + 1
        except (OSError, ValueError, RuntimeError):
            logger.warning("Billing update delivery delayed")
            await asyncio.sleep(2)
        except Exception:
            logger.warning("Polling temporarily unavailable")
            await asyncio.sleep(3)
