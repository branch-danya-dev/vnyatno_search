from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import Field

from app.account.models import Owner
from app.api.errors import ApiError
from app.api.identity import current_owner
from app.core.fields import Fields
from app.team.repository import transaction
from app.trust import service
from app.trust.models import Reason

router = APIRouter(prefix="/api/v1", tags=["aggregation"])
Member = Annotated[Owner, Depends(current_owner)]


class Command(Fields):
    action: Literal["activate", "pause", "disable", "sync", "schedule"]
    hours: int | None = Field(default=None, ge=1, le=168)


@router.get("/vacancy-sources")
def sources(owner: Member):
    with transaction() as conn:
        return conn.execute(
            "SELECT code,name FROM vacancy_sources WHERE permission='confirmed' AND "
            "status IN ('active','error') ORDER BY name"
        ).fetchall()


@router.get("/external-vacancies/{vid}")
def vacancy(vid: UUID, owner: Member):
    with transaction() as conn:
        row = conn.execute(
            "SELECT e.id,e.employer AS team_name,e.source AS external_source,s.name AS source_name,"
            "e.fields,e.published_at,e.url,e.apply_url,e.group_key,e.checked_at FROM "
            "available_external e "
            "JOIN vacancy_sources s ON s.code=e.source WHERE e.id=%s",
            (vid,),
        ).fetchone()
        if not row:
            raise ApiError(404, "vacancy_unavailable", "Вакансия больше недоступна.")
        row["sources"] = conn.execute(
            "SELECT DISTINCT s.name,e.url FROM available_external e JOIN vacancy_sources s "
            "ON s.code=e.source WHERE e.group_key=%s ORDER BY s.name,e.url",
            (row.pop("group_key"),),
        ).fetchall()
        return row


@router.get("/trust/staff/vacancy-sources")
def registry(owner: Member):
    with transaction() as conn:
        service.staff(conn, owner.telegram_id)
        return {
            "role": service.role(conn, owner.telegram_id),
            "items": conn.execute("""
            SELECT s.*, (SELECT count(*) FROM available_external v WHERE v.source=s.code) AS
active_count,
            (SELECT to_jsonb(r) FROM vacancy_runs r WHERE r.source=s.code ORDER BY id DESC LIMIT
1) AS latest
            FROM vacancy_sources s ORDER BY s.name
        """).fetchall(),
        }


@router.get("/trust/staff/vacancy-sources/{code}/runs")
def history(code: str, owner: Member, page: int = 1):
    with transaction() as conn:
        service.staff(conn, owner.telegram_id)
        return conn.execute(
            "SELECT * FROM vacancy_runs WHERE source=%s ORDER BY id DESC LIMIT 30 OFFSET %s",
            (code, (min(max(1, page), 100000) - 1) * 30),
        ).fetchall()


@router.post("/trust/staff/vacancy-sources/{code}")
def control(code: str, body: Command, owner: Member):
    with transaction() as conn:
        service.staff(conn, owner.telegram_id)
        if (
            body.action not in ("pause", "disable")
            and service.role(conn, owner.telegram_id, True) != "admin"
        ):
            raise ApiError(403, "admin_only", "Требуются полномочия администратора.")
        row = conn.execute(
            "SELECT * FROM vacancy_sources WHERE code=%s FOR UPDATE", (code,)
        ).fetchone()
        if not row:
            raise service.missing()
        if body.action == "activate":
            if row["permission"] != "confirmed":
                raise service.bad("Условия использования источника не подтверждены.")
            conn.execute(
                "UPDATE vacancy_sources SET status='active',next_due=now() WHERE code=%s", (code,)
            )
        elif body.action == "schedule":
            if body.hours is None:
                raise service.bad("Укажите период в часах.")
            conn.execute(
                "UPDATE vacancy_sources SET "
                "interval_hours=%s,next_due=now()+make_interval(hours=>%s) WHERE code=%s",
                (body.hours, body.hours, code),
            )
        elif body.action == "sync":
            if conn.execute(
                "SELECT coalesce(retry_at>now(),false) AS cooling FROM vacancy_sources "
                "WHERE code=%s",
                (code,),
            ).fetchone()["cooling"]:
                raise ApiError(
                    429,
                    "vacancy_backoff",
                    "Источник временно ограничил запросы. Дождитесь следующей попытки.",
                )
            if row["status"] not in ("active", "error") or row["permission"] != "confirmed":
                raise service.conflict()
            conn.execute(
                "INSERT INTO vacancy_runs(source) VALUES(%s) ON CONFLICT DO NOTHING", (code,)
            )
        else:
            conn.execute(
                "UPDATE vacancy_sources SET status=%s WHERE code=%s",
                ("paused" if body.action == "pause" else "disabled", code),
            )
            conn.execute(
                "UPDATE vacancy_runs SET state='cancelled',ended_at=now() WHERE source=%s "
                "AND state IN ('queued','running')",
                (code,),
            )
        service.event(conn, owner.telegram_id, "source_" + body.action, reason=code)
        return {"ok": True}


@router.post("/trust/staff/requests/{rid}/remove-external")
def takedown(rid: UUID, owner: Member, body: Reason):
    with transaction() as conn:
        service.admin_write(conn)
        case = service.getrow(conn, rid, owner.telegram_id, True)
        if (
            case["kind"] != "report"
            or case["target_kind"] != "external"
            or case["category"] != "rights"
            or case["status"] != "confirmed"
        ):
            raise service.conflict()
        # Rare rights removals serialize with every source batch, including alias creation.
        conn.execute("SELECT code FROM vacancy_sources ORDER BY code FOR UPDATE").fetchall()
        rows = conn.execute(
            "SELECT id,source,external_id FROM external_vacancies WHERE group_key="
            "(SELECT group_key FROM external_vacancies WHERE id=%s) ORDER BY id FOR UPDATE",
            (case["target"],),
        ).fetchall()
        if not rows:
            raise service.missing()
        for row in rows:
            conn.execute(
                "INSERT INTO vacancy_takedowns "
                "VALUES(%s,encode(sha256(convert_to(%s,'UTF8')),'hex')) "
                "ON CONFLICT DO NOTHING",
                (row["source"], row["external_id"]),
            )
            conn.execute("DELETE FROM external_vacancies WHERE id=%s", (row["id"],))
        service.event(conn, owner.telegram_id, "external_removed", case, body.reason)
        return {"removed": len(rows)}
