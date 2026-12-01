import hmac
import os
import time
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from pydantic import Field, ValidationError
from starlette.concurrency import run_in_threadpool

from app.account.models import Owner
from app.api.identity import current_owner
from app.billing import ledger, operations, policy
from app.core.fields import Fields
from app.team.repository import transaction


def private_response(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


router = APIRouter(prefix="/api/v1", tags=["billing"], dependencies=[Depends(private_response)])
internal = APIRouter()
Member = Annotated[Owner, Depends(current_owner)]
Page = Annotated[int, Query(ge=1, le=100000)]
BASE = "/billing"
ADMIN = "/trust/staff/billing"


class Purchase(Fields):
    version: UUID
    accept: Literal[True]


class Plan(Fields):
    price: int = Field(strict=True, ge=1, le=10000)
    terms: str = Field(min_length=10, max_length=4000)
    description: str = Field(min_length=3, max_length=255)


class Controls(Fields):
    sales: bool
    enforce: bool
    available: bool
    transition_at: datetime | None = None


class Ticket(Fields):
    topic: Literal["question", "refund"]
    charge: str | None = Field(default=None, max_length=256)
    body: str = Field(min_length=3, max_length=1500)


class Reason(Fields):
    reason: str = Field(min_length=3, max_length=1000)


def summary(conn, owner):
    cfg = policy.config(conn)
    plan = ledger.current_plan(conn)
    active = ledger.entitled_subscription(conn, owner)
    order = conn.execute(
        "SELECT o.id,o.state,o.expires_at,v.price,v.terms,v.id AS version,s.cancellation,"
        "s.revoked_at, (SELECT max(p.until_at) FROM billing_payments p WHERE "
        "p.order_id=o.id) AS last_until, EXISTS(SELECT 1 FROM billing_refunds r JOIN "
        "billing_payments p ON p.charge=r.charge WHERE p.order_id=o.id AND "
        "r.state='confirmed') AS refunded FROM billing_orders o JOIN billing_versions v ON "
        "v.id=o.version_id LEFT JOIN billing_subscriptions s ON s.id=o.id WHERE "
        "o.owner_id=%s ORDER BY (o.id IS NOT DISTINCT FROM %s::uuid) DESC,o.accepted_at "
        "DESC LIMIT 1",
        (owner, active["id"] if active else None),
    ).fetchone()
    if order:
        if order["revoked_at"]:
            state = "revoked"
        elif active:
            state = "active"
        elif (
            order["state"] != "paid"
            and order["expires_at"] > conn.execute("SELECT now() AS t").fetchone()["t"]
            and order["state"] != "expired"
        ):
            state = "pending"
        elif (
            order["refunded"]
            and not conn.execute(
                "SELECT 1 FROM billing_periods WHERE id=%s AND until_at>now()", (order["id"],)
            ).fetchone()
        ):
            state = "refunded"
        else:
            state = "expired"
        order["state"] = state
        order["paid_until"] = active["until_at"] if active else order["last_until"]
    grants = policy.access_map(conn, [owner])
    return {
        "plan": "plus" if active else "free",
        "offer": plan,
        "subscription": order,
        "features": list(policy.FEATURES) if grants is None else sorted(grants.get(owner, [])),
        "purchasable": bool(plan and ledger.purchasable(conn, plan["id"])),
        "test": cfg["realm"] != "production",
        "enforcing": policy.enforcing(conn),
        "transition_at": cfg["transition_at"] if cfg["enforce"] else None,
        "support_url": policy.https_env("BILLING_SUPPORT_URL"),
        "terms_url": policy.https_env("BILLING_TERMS_URL"),
        "finance": policy.administrator(conn, owner),
    }


@router.get(BASE)
def overview(member: Member):
    with transaction() as conn:
        return summary(conn, member.telegram_id)


@router.get(BASE + "/plans")
def plans(member: Member):
    with transaction() as conn:
        return conn.execute(
            "SELECT DISTINCT ON(p.code) p.code,p.title,p.available,v.id AS version,v.price,"
            "v.currency,v.description,v.terms,v.period,v.features FROM billing_plans p "
            "LEFT JOIN billing_versions v ON v.plan=p.code ORDER BY p.code,v.created_at "
            "DESC"
        ).fetchall()


@router.get(BASE + "/entitlements")
def entitlements(member: Member):
    with transaction() as conn:
        allowed = policy.access_map(conn, [member.telegram_id])
        return {
            "features": list(policy.FEATURES)
            if allowed is None
            else sorted(allowed.get(member.telegram_id, []))
        }


@router.post(BASE + "/orders", status_code=201)
def order(body: Purchase, member: Member):
    with transaction() as conn:
        row = ledger.create_order(conn, member.telegram_id, body.version)
        return {
            "id": row["id"],
            "state": row["state"],
            "version": row["version_id"],
            "price": row["price"],
            "currency": row["currency"],
        }


@router.get(BASE + "/orders/{oid}")
def order_status(oid: UUID, member: Member):
    with transaction() as conn:
        r = ledger.owned_order(conn, member.telegram_id, oid)
        return {"id": oid, "state": r["state"], "expires_at": r["expires_at"], "price": r["price"]}


@router.post(BASE + "/orders/{oid}/invoice")
def open_invoice(oid: UUID, member: Member):
    return operations.invoice(member.telegram_id, oid)


@router.post(BASE + "/subscriptions/{oid}/cancel")
def cancel(oid: UUID, member: Member):
    return operations.cancel(member.telegram_id, oid)


@router.get(BASE + "/payments")
def payments(member: Member, page: Page = 1):
    with transaction() as conn:
        return conn.execute(
            "SELECT p.*,r.state AS refund FROM billing_payments p JOIN "
            "billing_subscriptions s ON s.id=p.order_id LEFT JOIN billing_refunds r ON "
            "r.charge=p.charge WHERE s.owner_id=%s ORDER BY paid_at DESC,charge LIMIT 30 "
            "OFFSET %s",
            (member.telegram_id, (page - 1) * 30),
        ).fetchall()


@router.get(BASE + "/support")
def tickets(member: Member, page: Page = 1):
    with transaction() as conn:
        return conn.execute(
            "SELECT id,topic,charge,body,status,reply FROM billing_support WHERE "
            "owner_id=%s ORDER BY created_at DESC,id LIMIT 30 OFFSET %s",
            (member.telegram_id, (page - 1) * 30),
        ).fetchall()


@router.post(BASE + "/support", status_code=201)
def support(body: Ticket, member: Member):
    with transaction() as conn:
        if body.charge or body.topic == "refund":
            if not conn.execute(
                "SELECT 1 FROM billing_payments p JOIN billing_subscriptions s ON "
                "s.id=p.order_id WHERE p.charge=%s AND s.owner_id=%s",
                (body.charge, member.telegram_id),
            ).fetchone():
                raise policy.error("Платёж недоступен.", 404)
        return conn.execute(
            "INSERT INTO billing_support(owner_id,charge,topic,body) VALUES(%s,%s,%s,%s) "
            "RETURNING id",
            (member.telegram_id, body.charge, body.topic, body.body),
        ).fetchone()


@router.get(ADMIN)
def financial(member: Member, page: Page = 1):
    with transaction() as conn:
        policy.require_admin(conn, member.telegram_id)
        cfg = policy.config(conn)
        offset = ((page - 1) * 30,)
        return {
            "config": cfg,
            "version": ledger.current_plan(conn),
            "metrics": conn.execute(
                "SELECT (SELECT count(DISTINCT id) FROM billing_periods WHERE from_at<=now() "
                "AND until_at>now()) AS active, (SELECT count(*) FROM billing_payments WHERE "
                "first_recurring) AS initial,(SELECT count(*) FROM billing_payments WHERE NOT "
                "first_recurring) AS renewals, (SELECT count(*) FROM billing_subscriptions s "
                "WHERE NOT EXISTS(SELECT 1 FROM billing_periods p WHERE p.id=s.id AND "
                "p.until_at>now())) AS ended, coalesce(sum(p.amount),0) AS received,"
                "coalesce(sum(p.amount) FILTER(WHERE r.state='confirmed'),0) AS refunded, "
                "coalesce(sum(p.amount) FILTER(WHERE r.state IS DISTINCT FROM 'confirmed'),0) "
                "AS net FROM billing_payments p LEFT JOIN billing_refunds r ON "
                "r.charge=p.charge"
            ).fetchone(),
            "tickets": conn.execute(
                "SELECT t.*,p.amount,p.paid_at,r.state AS refund FROM billing_support t "
                "LEFT JOIN billing_payments p ON p.charge=t.charge LEFT JOIN billing_refunds r "
                "ON r.charge=t.charge ORDER BY t.created_at DESC,t.id LIMIT 30 OFFSET %s",
                offset,
            ).fetchall(),
            "payments": conn.execute(
                "SELECT p.*,r.state AS refund FROM billing_payments p LEFT JOIN "
                "billing_refunds r USING(charge) ORDER BY paid_at DESC,charge LIMIT 30 "
                "OFFSET %s",
                offset,
            ).fetchall(),
            "subscriptions": conn.execute(
                "SELECT s.id,s.owner_id,s.cancellation,s.revoked_at,max(p.until_at) AS "
                "until_at FROM billing_subscriptions s LEFT JOIN billing_payments p ON "
                "p.order_id=s.id GROUP BY s.id ORDER BY s.created_at DESC,s.id LIMIT 30 "
                "OFFSET %s",
                offset,
            ).fetchall(),
            "issues": conn.execute(
                "SELECT * FROM billing_discrepancies ORDER BY created_at DESC,reference "
                "LIMIT 30 OFFSET %s",
                offset,
            ).fetchall(),
            "audit": conn.execute(
                "SELECT * FROM billing_audit ORDER BY id DESC LIMIT 30 OFFSET %s", offset
            ).fetchall(),
        }


@router.post(ADMIN + "/versions", status_code=201)
def version(body: Plan, member: Member):
    with transaction() as conn:
        policy.require_admin(conn, member.telegram_id)
        row = conn.execute(
            "INSERT INTO billing_versions(plan,price,terms,description,features) "
            "VALUES('plus',%s,%s,%s,%s) RETURNING id",
            (body.price, body.terms, body.description, list(policy.FEATURES)),
        ).fetchone()
        policy.audit(conn, member.telegram_id, "version_created", row["id"])
        return row


@router.put(ADMIN + "/config")
def controls(body: Controls, member: Member):
    with transaction() as conn:
        policy.require_admin(conn, member.telegram_id)
        previous = conn.execute("SELECT * FROM billing_config FOR UPDATE").fetchone()
        if (
            body.sales and not previous["sales"] or body.enforce and not previous["enforce"]
        ) and not policy.release_ready(conn):
            raise policy.error(
                "Для запуска требуется отдельное разрешение владельца и готовность "
                "источников и поддержки."
            )
        when = body.transition_at
        if body.enforce:
            if when and when.tzinfo is None:
                raise policy.error("Укажите часовой пояс.")
            if (
                previous["realm"] == "production"
                and (not previous["enforce"] or previous["transition_at"] != when)
                and not conn.execute("SELECT %s::timestamptz>now() AS future", (when,)).fetchone()[
                    "future"
                ]
            ):
                raise policy.error(
                    "Назначьте дату перехода и заблаговременно уведомите участников."
                )
        conn.execute(
            "UPDATE billing_config SET sales=%s,enforce=%s,transition_at=CASE WHEN %s THEN "
            "coalesce(%s,now()) END",
            (body.sales, body.enforce, body.enforce, when),
        )
        conn.execute("UPDATE billing_plans SET available=%s WHERE code='plus'", (body.available,))
        policy.audit(
            conn,
            member.telegram_id,
            "settings_changed",
            reason=f"sales={body.sales},enforce={body.enforce},available={body.available},transition={when}",
        )
    return {"ok": True}


@router.post(ADMIN + "/support/{tid}/reply")
def reply(tid: UUID, body: Reason, member: Member):
    with transaction() as conn:
        policy.require_admin(conn, member.telegram_id)
        if not conn.execute(
            "UPDATE billing_support SET status='answered',reply=%s WHERE id=%s AND "
            "status='open' RETURNING id",
            (body.reason, tid),
        ).fetchone():
            raise policy.error("Обращение недоступно.", 404)
        policy.audit(conn, member.telegram_id, "ticket_answered", tid)
    return {"ok": True}


@router.post(ADMIN + "/support/{tid}/refund")
def refund(tid: UUID, body: Reason, member: Member):
    return operations.refund(member.telegram_id, tid, body.reason)


@router.post(ADMIN + "/reconcile")
def reconcile(member: Member):
    with transaction() as conn:
        policy.require_admin(conn, member.telegram_id)
        policy.audit(conn, member.telegram_id, "manual_reconciliation")
        return operations.reconcile(conn, True)


def accept(e):
    with transaction() as conn:
        return ledger.process(conn, e)


@internal.post("/internal/billing/events", include_in_schema=False)
async def bridge(
    request: Request,
    stamp: Annotated[str, Header(alias="X-Billing-Time")] = "",
    signature: Annotated[str, Header(alias="X-Billing-Signature")] = "",
):
    secret = os.getenv("BILLING_BRIDGE_KEY", "")
    raw = await request.body()
    if (
        len(raw) > 5000
        or len(secret) < 32
        or not stamp.isdecimal()
        or len(stamp) > 12
        or abs(time.time() - int(stamp)) > 60
    ):
        raise policy.error("Доступ закрыт.", 403)
    expected = hmac.digest(
        secret.encode(),
        policy.environment().encode() + b":" + stamp.encode() + b":" + raw,
        "sha256",
    ).hex()
    if not hmac.compare_digest(expected, signature):
        raise policy.error("Доступ закрыт.", 403)
    try:
        event = ledger.Event.model_validate_json(raw)
    except ValidationError:
        raise policy.error("Неверное событие.", 422) from None
    return await run_in_threadpool(accept, event)
