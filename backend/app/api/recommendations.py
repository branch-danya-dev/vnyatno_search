import hashlib
import hmac
import os
import time
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query
from pydantic import Field

from app.account.models import Owner
from app.api.errors import ApiError
from app.api.identity import current_owner
from app.core.fields import Fields
from app.discovery import repository
from app.recommendations import searches
from app.recommendations.delivery import detail, title
from app.team.repository import transaction
from app.trust import service

router = APIRouter(prefix="/api/v1", tags=["recommendations"])
Member = Annotated[Owner, Depends(current_owner)]
Page = Annotated[int, Query(ge=1, le=1000000)]


class Contact(Fields):
    owner_id: int = Field(gt=0, lt=2**52)
    timestamp: int


@router.post("/bot/private-start")
def register(body: Contact, signature: Annotated[str, Header(alias="X-Start-Signature")] = ""):
    token = os.getenv("BOT_TOKEN", "")
    data = f"private-start:{body.owner_id}:{body.timestamp}".encode()
    if (
        not token
        or abs(time.time() - body.timestamp) > 90
        or not hmac.compare_digest(
            signature, hmac.new(token.encode(), data, hashlib.sha256).hexdigest()
        )
    ):
        raise searches.missing()
    with transaction() as conn:
        conn.execute(
            (
                "INSERT INTO bot_private_chats(owner_id) VALUES(%s) ON CONFLICT(owner_id) DO "
                "UPDATE SET verified_at=now()"
            ),
            (body.owner_id,),
        )
    return {"ok": True}


@router.get("/me/searches")
def listing(owner: Member, page: Page = 1, mode: Literal["work", "hire"] | None = None):
    with transaction() as conn:
        return conn.execute(
            (
                "SELECT * FROM saved_searches WHERE owner_id=%s AND (%s::text IS NULL OR "
                "mode=%s) ORDER BY created_at DESC,id LIMIT 30 OFFSET %s"
            ),
            (owner.telegram_id, mode, mode, (page - 1) * 30),
        ).fetchall()


@router.post("/me/searches", status_code=201)
def create(body: searches.SearchInput, owner: Member):
    with transaction() as conn:
        return searches.save(conn, owner.telegram_id, body)


@router.put("/me/searches/{sid}")
def update(sid: UUID, body: searches.SearchInput, owner: Member):
    with transaction() as conn:
        return searches.save(conn, owner.telegram_id, body, sid)


@router.get("/me/searches/{sid}")
def search(sid: UUID, owner: Member):
    with transaction() as conn:
        return searches.owned(conn, owner.telegram_id, sid)


@router.delete("/me/searches/{sid}")
def delete(sid: UUID, owner: Member):
    with transaction() as conn:
        searches.owned(conn, owner.telegram_id, sid, True)
        conn.execute("DELETE FROM saved_searches WHERE id=%s", (sid,))
    return {"ok": True}


@router.get("/me/searches/{sid}/results")
def results(sid: UUID, owner: Member, page: Page = 1):
    with transaction() as conn:
        searches.owned(conn, owner.telegram_id, sid)
        rows = searches.valid_searches(conn, [sid])
        if not rows:
            raise searches.missing()
        row = rows[0]
    q = searches.query(
        row["mode"], row["filters"] | {"page": page, "source": row["resume_id"] or row["offer_id"]}
    )
    return repository.find(q, owner.telegram_id)


def prefs(conn, owner):
    conn.execute(
        "INSERT INTO notification_preferences(owner_id) VALUES(%s) ON CONFLICT DO NOTHING", (owner,)
    )
    return conn.execute(
        (
            "SELECT p.*,EXISTS(SELECT 1 FROM bot_private_chats WHERE owner_id=p.owner_id) AS "
            "reachable FROM notification_preferences p WHERE owner_id=%s"
        ),
        (owner,),
    ).fetchone()


@router.get("/me/notification-preferences")
def settings(owner: Member):
    with transaction() as conn:
        return prefs(conn, owner.telegram_id)


@router.put("/me/notification-preferences")
def settings_save(body: searches.Preferences, owner: Member):
    with transaction() as conn:
        prev = prefs(conn, owner.telegram_id)
        if body.telegram and not prev["reachable"]:
            raise ApiError(409, "bot_start_required", "Откройте личный чат бота и нажмите /start.")
        args = body.model_dump()
        conn.execute(
            "UPDATE notification_preferences SET "
            + ",".join(f"{key}=%({key})s" for key in args)
            + " WHERE owner_id=%(owner)s",
            args | {"owner": owner.telegram_id},
        )
        if (body.work, body.hire, body.timezone) != (prev["work"], prev["hire"], prev["timezone"]):
            conn.execute(
                (
                    "UPDATE recommendation_items i SET due_at=digest_due(CASE WHEN mode='work' "
                    "THEN %s ELSE %s END,%s) WHERE owner_id=%s AND NOT announced AND "
                    "EXISTS(SELECT 1 FROM search_matches m JOIN saved_searches s ON "
                    "s.id=m.search_id WHERE m.item_id=i.id AND s.active AND s.notify)"
                ),
                (body.work, body.hire, body.timezone, owner.telegram_id),
            )
            conn.execute(
                "WITH schedule AS (SELECT d.id,digest_due(CASE WHEN n.category='work' "
                "THEN %s ELSE %s END,%s) AS due FROM notification_deliveries d "
                "JOIN notifications n ON n.id=d.notification_id WHERE n.owner_id=%s "
                "AND n.kind='digest' AND d.state='queued' AND "
                "((n.category='work' AND %s) OR (n.category='hire' AND %s))) "
                "UPDATE notification_deliveries d SET state=CASE WHEN s.due IS NULL "
                "THEN 'cancelled' ELSE 'queued' END,next_due=CASE WHEN s.due IS NULL "
                "THEN d.next_due WHEN d.error IN ('rate_limit','connection','upstream') "
                "THEN greatest(d.next_due,s.due) ELSE s.due END FROM schedule s WHERE d.id=s.id",
                (
                    body.work,
                    body.hire,
                    body.timezone,
                    owner.telegram_id,
                    (body.work, body.timezone) != (prev["work"], prev["timezone"]),
                    (body.hire, body.timezone) != (prev["hire"], prev["timezone"]),
                ),
            )
        if not body.telegram:
            conn.execute(
                (
                    "UPDATE notification_deliveries d SET state='cancelled' FROM notifications "
                    "n WHERE d.notification_id=n.id AND n.owner_id=%s AND state='queued'"
                ),
                (owner.telegram_id,),
            )
        return prefs(conn, owner.telegram_id)


def seen(conn, owner, nid=None):
    args = (owner, nid, nid)
    conn.execute(
        (
            "UPDATE interaction_events e SET seen_at=now() FROM notifications n WHERE "
            "n.event_id=e.id AND e.seen_at IS NULL AND n.owner_id=%s AND (%s::uuid IS NULL OR "
            "n.id=%s)"
        ),
        args,
    )
    conn.execute(
        (
            "UPDATE notifications SET read_at=now() WHERE owner_id=%s AND read_at IS NULL AND "
            "(%s::uuid IS NULL OR id=%s)"
        ),
        args,
    )


@router.get("/me/notifications/count")
def count(owner: Member):
    with transaction() as conn:
        return conn.execute(
            "SELECT count(*) AS unread FROM notifications WHERE owner_id=%s AND read_at IS NULL",
            (owner.telegram_id,),
        ).fetchone()


@router.get("/me/notifications")
def notices(owner: Member, page: Page = 1, state: Literal["all", "read", "unread"] = "all"):
    with transaction() as conn:
        clause = {"all": "", "read": " AND read_at IS NOT NULL", "unread": " AND read_at IS NULL"}[
            state
        ]
        rows = conn.execute(
            "SELECT id,kind,category,created_at,read_at FROM notifications WHERE owner_id=%s"
            + clause
            + " ORDER BY created_at DESC,id DESC LIMIT 30 OFFSET %s",
            (owner.telegram_id, (page - 1) * 30),
        ).fetchall()
        return [r | {"title": title(r)} for r in rows]


@router.post("/me/notifications/read")
def read_all(owner: Member):
    with transaction() as conn:
        seen(conn, owner.telegram_id)
    return {"ok": True}


@router.post("/me/notifications/{nid}/read")
def read_one(nid: UUID, owner: Member):
    with transaction() as conn:
        if not conn.execute(
            "SELECT 1 FROM notifications WHERE owner_id=%s AND id=%s", (owner.telegram_id, nid)
        ).fetchone():
            raise searches.missing()
        seen(conn, owner.telegram_id, nid)
    return {"ok": True}


@router.get("/me/notifications/{nid}")
def notice(nid: UUID, owner: Member):
    with transaction() as conn:
        note = conn.execute(
            "SELECT * FROM notifications WHERE owner_id=%s AND id=%s", (owner.telegram_id, nid)
        ).fetchone()
        if not note:
            raise searches.missing()
        return {"id": nid, "title": title(note), "kind": note["kind"], "items": detail(conn, note)}


@router.get("/trust/staff/notifications")
def monitor(owner: Member):
    with transaction() as conn:
        service.staff(conn, owner.telegram_id)
        return conn.execute(
            "SELECT r.*, (SELECT count(*) FROM saved_searches WHERE active) AS active, (SELECT "
            "count(*) FROM notification_deliveries WHERE state IN ('queued','sending')) AS "
            "queued, (SELECT count(*) FROM notification_deliveries WHERE state='sent') AS "
            "sent, (SELECT count(*) FROM notification_deliveries WHERE state IN "
            "('failed','uncertain')) AS errors FROM recommendation_runtime r"
        ).fetchone() | {
            "failures": conn.execute(
                "SELECT id,state,error,attempts FROM notification_deliveries WHERE state "
                "IN ('failed','uncertain') ORDER BY updated_at DESC LIMIT 30"
            ).fetchall(),
            "role": service.role(conn, owner.telegram_id),
        }


class AdminCommand(Fields):
    action: Literal["pause", "resume", "retry"]
    delivery: int | None = None


@router.post("/trust/staff/notifications")
def control(body: AdminCommand, owner: Member):
    with transaction() as conn:
        if service.role(conn, owner.telegram_id, True) != "admin":
            raise ApiError(403, "admin_only", "Требуются полномочия администратора.")
        if body.action in ("pause", "resume"):
            conn.execute("UPDATE recommendation_runtime SET paused=%s", (body.action == "pause",))
        elif not conn.execute(
            (
                "UPDATE notification_deliveries SET "
                "state='queued',next_due=now(),attempts=0,error=NULL WHERE id=%s AND "
                "state='failed' AND error IN "
                "('rate_limit','connection','upstream','configuration') RETURNING id"
            ),
            (body.delivery,),
        ).fetchone():
            raise searches.missing()
    return {"ok": True}
