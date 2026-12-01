from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from pydantic import Field

from app.billing import policy
from app.core.fields import Fields

ORDER = """SELECT o.*,v.price,v.currency,v.period,v.terms,v.plan,v.description
FROM billing_orders o JOIN billing_versions v ON v.id=o.version_id WHERE o.id=%s"""


def lock(conn, owner):
    conn.execute("SELECT pg_advisory_xact_lock(130013,hashtext(%s))", (str(owner),))


def current_plan(conn):
    return conn.execute(
        "SELECT v.*,p.title,p.available FROM billing_versions v JOIN billing_plans p ON "
        "p.code=v.plan WHERE plan='plus' ORDER BY created_at DESC,id DESC LIMIT 1"
    ).fetchone()


def purchasable(conn, version):
    current = current_plan(conn)
    cfg = policy.config(conn)
    return bool(
        current
        and current["id"] == version
        and current["available"]
        and cfg["sales"]
        and policy.release_ready(conn)
    )


def entitled_subscription(conn, owner):
    return conn.execute(
        "SELECT id,upper(span) AS until_at FROM (SELECT id, "
        "unnest(range_agg(tstzrange(from_at,until_at,'[)'))) AS span FROM billing_periods "
        "WHERE owner_id=%s AND until_at>now() GROUP BY id) periods "
        "WHERE span @> now() ORDER BY until_at DESC LIMIT 1",
        (owner,),
    ).fetchone()


def owned_order(conn, owner, oid):
    row = conn.execute(ORDER + " AND o.owner_id=%s", (oid, owner)).fetchone()
    if not row:
        raise policy.error("Заказ недоступен.", 404)
    return row


def create_order(conn, owner, version):
    lock(conn, owner)
    if not purchasable(conn, version):
        raise policy.error("Тариф сейчас недоступен для покупки.")
    if entitled_subscription(conn, owner):
        raise policy.error("Оплаченный период уже действует.")
    conn.execute(
        "UPDATE billing_orders SET state='expired' WHERE owner_id=%s AND state IN "
        "('pending','checked') AND expires_at<=now()",
        (owner,),
    )
    pending = conn.execute(
        "SELECT id,version_id,state FROM billing_orders WHERE owner_id=%s AND state IN "
        "('pending','checked')",
        (owner,),
    ).fetchone()
    if pending:
        if pending["version_id"] == version:
            return owned_order(conn, owner, pending["id"])
        if pending["state"] == "checked":
            raise policy.error("Ожидается результат предыдущей оплаты.")
        conn.execute("UPDATE billing_orders SET state='expired' WHERE id=%s", (pending["id"],))
    oid = conn.execute(
        "INSERT INTO billing_orders(owner_id,version_id) VALUES(%s,%s) RETURNING id",
        (owner, version),
    ).fetchone()["id"]
    policy.audit(conn, owner, "terms_accepted", oid)
    return owned_order(conn, owner, oid)


class Event(Fields):
    kind: Literal["checkout", "paid", "refund"]
    key: str = Field(min_length=1, max_length=150)
    owner: int = Field(gt=0)
    payload: str = Field(max_length=128)
    amount: int = Field(strict=True, ge=0)
    currency: str = Field(max_length=8)
    charge: str = Field(default="", max_length=256)
    date: int = Field(ge=0, le=253402300799)
    until: int | None = Field(default=None, ge=0, le=253402300799)
    recurring: bool = False
    first: bool = False


def note_event(conn, e):
    return conn.execute(
        "INSERT INTO billing_events(event_key,kind,payer,charge,order_id,amount,currency,"
        "at_time,until_at,recurring,first_recurring) VALUES(%s,%s,%s,%s,%s,%s,%s,"
        "to_timestamp(%s),to_timestamp(%s),%s,%s) ON CONFLICT DO NOTHING RETURNING "
        "event_key",
        (
            e.key,
            e.kind,
            e.owner,
            e.charge,
            e.payload,
            e.amount,
            e.currency,
            e.date,
            e.until,
            e.recurring,
            e.first,
        ),
    ).fetchone()


def outcome(conn, key, status):
    conn.execute("UPDATE billing_events SET status=%s WHERE event_key=%s", (status, key))
    return {"ok": status in ("approved", "applied", "duplicate"), "status": status}


def process(conn, e):
    policy.config(conn)
    lock(conn, e.owner)
    if not note_event(conn, e):
        old = conn.execute("SELECT * FROM billing_events WHERE event_key=%s", (e.key,)).fetchone()
        period = int(old["until_at"].timestamp()) if old["until_at"] else None
        changed_receipt = e.kind != "checkout" and (
            int(old["at_time"].timestamp()),
            period,
            old["recurring"],
            old["first_recurring"],
        ) != (e.date, e.until, e.recurring, e.first)
        if changed_receipt or (
            old["kind"],
            old["payer"],
            old["charge"],
            old["order_id"],
            old["amount"],
            old["currency"],
        ) != (e.kind, e.owner, e.charge, e.payload, e.amount, e.currency):
            policy.issue(conn, "event_conflict", e.key)
            return {"ok": False, "status": "conflict"}
        return {
            "ok": old["status"] in ("applied", "approved", "duplicate"),
            "status": old["status"],
        }
    try:
        oid = UUID(e.payload)
    except ValueError:
        oid = None
    order = conn.execute(ORDER + " FOR UPDATE OF o", (oid,)).fetchone() if oid else None
    if not order or (order["owner_id"], order["price"], order["currency"]) != (
        e.owner,
        e.amount,
        e.currency,
    ):
        if e.kind != "checkout":
            policy.issue(conn, "unmatched_" + e.kind, e.key)
        return outcome(conn, e.key, "rejected")
    if e.kind == "checkout":
        # A new pre-checkout query on the same link cannot identify a renewal.
        # Telegram confirms automatic renewals through recurring payment receipts.
        ok = (
            order["state"] == "pending"
            and order["expires_at"] > datetime.now(UTC)
            and purchasable(conn, order["version_id"])
            and not entitled_subscription(conn, e.owner)
        )
        if ok:
            conn.execute(
                "UPDATE billing_orders SET state='checked',checkout_id=%s WHERE id=%s",
                (e.key, oid),
            )
        return outcome(conn, e.key, "approved" if ok else "rejected")
    if not e.charge:
        policy.issue(conn, "missing_charge", e.key)
        return outcome(conn, e.key, "rejected")
    conn.execute("SELECT pg_advisory_xact_lock(130015,hashtext(%s))", (e.charge,))
    previous = conn.execute(
        "SELECT * FROM billing_payments WHERE charge=%s", (e.charge,)
    ).fetchone()
    if previous and previous["order_id"] != oid:
        policy.issue(conn, "charge_conflict", e.key)
        return outcome(conn, e.key, "rejected")
    if e.kind == "refund":
        if not previous:
            policy.issue(conn, "refund_before_payment", e.key)
            return outcome(conn, e.key, "waiting_payment")
        confirm_refund(conn, e.charge)
        return outcome(conn, e.key, "applied")
    if not e.recurring or not e.until or e.until <= e.date:
        policy.issue(conn, "period_unknown", e.key)
        return outcome(conn, e.key, "review")
    if previous:
        if previous["until_at"].timestamp() != e.until or previous["first_recurring"] != e.first:
            policy.issue(conn, "charge_terms_conflict", e.key)
            return outcome(conn, e.key, "review")
        return outcome(conn, e.key, "duplicate")
    active = entitled_subscription(conn, e.owner)
    conflict = bool(active and active["id"] != oid and e.until > datetime.now(UTC).timestamp())
    conn.execute(
        "INSERT INTO billing_subscriptions(id,owner_id,root_charge,revoked_at) VALUES(%s,"
        "%s,%s,CASE WHEN %s THEN now() END) ON CONFLICT(id) DO UPDATE SET "
        "root_charge=coalesce(billing_subscriptions.root_charge,excluded.root_charge)",
        (oid, e.owner, e.charge if e.first else None, conflict),
    )
    if conflict:
        policy.issue(conn, "overlapping_subscriptions", e.key)
    inserted = conn.execute(
        "INSERT INTO billing_payments(charge,order_id,amount,currency,paid_at,until_at,"
        "first_recurring,recurring) VALUES(%s,%s,%s,%s,to_timestamp(%s),to_timestamp(%s),"
        "%s,true) ON CONFLICT DO NOTHING RETURNING charge",
        (e.charge, oid, e.amount, e.currency, e.date, e.until, e.first),
    ).fetchone()
    if not inserted:
        raise policy.error("Конфликт транзакции. Повторите обработку.")
    conn.execute("UPDATE billing_orders SET state='paid' WHERE id=%s", (oid,))
    policy.audit(conn, None, "initial_payment" if e.first else "renewal", oid)
    waiting = conn.execute(
        "UPDATE billing_events SET status='applied' WHERE kind='refund' AND "
        "status='waiting_payment' AND order_id=%s AND payer=%s AND charge=%s AND "
        "currency=%s AND amount=%s RETURNING event_key",
        (e.payload, e.owner, e.charge, e.currency, e.amount),
    ).fetchall()
    if waiting:
        confirm_refund(conn, e.charge)
        for row in waiting:
            conn.execute(
                "DELETE FROM billing_discrepancies WHERE code='refund_before_payment' AND "
                "reference=%s",
                (row["event_key"],),
            )
    return outcome(conn, e.key, "applied")


def confirm_refund(conn, charge):
    updated = conn.execute(
        "INSERT INTO billing_refunds(charge,state,reason) VALUES(%s,'confirmed',"
        "'Подтверждение Telegram') ON CONFLICT(charge) DO UPDATE SET state='confirmed',"
        "updated_at=now() WHERE billing_refunds.state<>'confirmed' RETURNING charge",
        (charge,),
    ).fetchone()
    if updated:
        policy.audit(conn, None, "refund_confirmed", charge)
        conn.execute(
            "UPDATE billing_support SET status='answered',reply='Возврат подтверждён Telegram.' "
            "WHERE charge=%s AND topic='refund' AND status='open'",
            (charge,),
        )
        conn.execute(
            "DELETE FROM billing_discrepancies WHERE reference=%s AND "
            "code IN ('refund_uncertain','refund_interrupted','refund_declined')",
            (charge,),
        )
        sub = conn.execute(
            "SELECT s.id,s.cancellation FROM billing_subscriptions s JOIN billing_payments "
            "p ON p.order_id=s.id WHERE p.charge=%s",
            (charge,),
        ).fetchone()
        if sub["cancellation"] != "cancelled":
            policy.issue(conn, "review_future_renewal", sub["id"])
