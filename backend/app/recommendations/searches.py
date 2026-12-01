from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from psycopg.types.json import Jsonb
from pydantic import Field, field_validator, model_validator

from app.api.errors import ApiError
from app.billing import policy as billing
from app.core.fields import Fields
from app.discovery.models import OfferQuery, ResumeQuery
from app.discovery.search import catalog_scope, preferences
from app.trust.guards import allow

Frequency = Literal["off", "immediate", "daily", "weekly"]


class Preferences(Fields):
    work: Frequency = "daily"
    hire: Frequency = "daily"
    incoming: bool = True
    changes: bool = True
    moderation: bool = True
    telegram: bool = False
    timezone: str = Field(default="Europe/Moscow", max_length=80)
    quiet_from: int | None = Field(default=None, ge=0, le=23)
    quiet_to: int | None = Field(default=None, ge=0, le=23)

    @field_validator("timezone")
    @classmethod
    def iana(cls, value):
        try:
            ZoneInfo(value)
        except (ValueError, ZoneInfoNotFoundError) as exc:
            raise ValueError("Укажите часовой пояс IANA") from exc
        return value

    @model_validator(mode="after")
    def hours(self):
        if (self.quiet_from is None) != (self.quiet_to is None) or (
            self.quiet_from is not None and self.quiet_from == self.quiet_to
        ):
            raise ValueError("Укажите два разных часа")
        return self


class SearchInput(Fields):
    name: str = Field(min_length=1, max_length=100)
    mode: Literal["work", "hire"]
    filters: dict = Field(default_factory=dict)
    source: UUID | None = None
    active: bool = False
    notify: bool = False

    @model_validator(mode="after")
    def valid_filters(self):
        if set(self.filters) & {"source", "page", "size"}:
            raise ValueError("Пагинация и основа задаются отдельно")
        self.filters = query(self.mode, self.filters).model_dump(mode="json", exclude_defaults=True)
        return self


def query(mode, filters):
    model = OfferQuery if mode == "work" else ResumeQuery
    return model.model_validate(filters)


def missing():
    return ApiError(404, "recommendation_unavailable", "Материал недоступен.")


def owned(conn, owner, sid, lock=False):
    row = conn.execute(
        "SELECT * FROM saved_searches WHERE owner_id=%s AND id=%s"
        + (" FOR UPDATE" if lock else ""),
        (owner, sid),
    ).fetchone()
    if not row:
        raise missing()
    return row


SCOPE = (
    " FROM saved_searches s LEFT JOIN resumes r ON r.id=s.resume_id AND "
    "r.telegram_id=s.owner_id AND r.listed AND r.status IN ('draft','published') LEFT JOIN "
    "account_team_selection ts ON ts.owner_id=s.owner_id AND ts.team_id=s.team_id LEFT JOIN "
    "trust_public_teams t ON t.id=ts.team_id AND t.owner_id=s.owner_id LEFT JOIN active_offers "
    "a ON a.id=s.offer_id AND a.team_id=t.id WHERE (s.resume_id IS NULL OR r.id IS NOT NULL) "
    "AND (s.mode='work' OR t.id IS NOT NULL) AND (s.offer_id IS NULL OR a.id IS NOT NULL) AND "
    "NOT EXISTS(SELECT 1 FROM trust_active_limits l WHERE l.owner_id=s.owner_id AND "
    "l.kind='account')"
)


def valid_searches(conn, ids):
    return conn.execute(
        "SELECT s.*,coalesce(r.data,a.fields) AS basis" + SCOPE + " AND s.id=ANY(%s)", (ids,)
    ).fetchall()


def save(conn, owner, body, sid=None):
    old = owned(conn, owner, sid, True) if sid else None
    if (
        body.active
        and body.mode == "work"
        and body.filters.get("origin") not in (None, "", "internal")
    ):
        billing.require_monitoring(conn, owner)
    tid = None
    if body.mode == "hire":
        team = conn.execute(
            (
                "SELECT t.id FROM account_team_selection s JOIN trust_public_teams t ON "
                "t.id=s.team_id AND t.owner_id=s.owner_id WHERE s.owner_id=%s"
            ),
            (owner,),
        ).fetchone()
        if not team:
            raise ApiError(403, "team_required", "Выберите доступную опубликованную команду.")
        tid = team["id"]
        allow(conn, owner, "participation", tid)
    rid = body.source if body.mode == "work" else None
    oid = body.source if body.mode == "hire" else None
    if (
        rid
        and not conn.execute(
            (
                "SELECT 1 FROM resumes WHERE id=%s AND telegram_id=%s AND listed AND status IN "
                "('draft','published')"
            ),
            (rid, owner),
        ).fetchone()
    ):
        raise missing()
    if (
        oid
        and not conn.execute(
            "SELECT 1 FROM active_offers WHERE id=%s AND team_id=%s", (oid, tid)
        ).fetchone()
    ):
        raise missing()
    values = (body.name, body.mode, Jsonb(body.filters), rid, oid, tid, body.active, body.notify)
    if old:
        reset = (
            old["filters"],
            old["resume_id"],
            old["offer_id"],
            old["team_id"],
            old["mode"],
        ) != (body.filters, rid, oid, tid, body.mode)
        if reset:
            conn.execute("DELETE FROM search_matches WHERE search_id=%s", (sid,))
        return conn.execute(
            (
                "UPDATE saved_searches SET "
                "name=%s,mode=%s,filters=%s,resume_id=%s,offer_id=%s,team_id=%s,"
                "active=%s,notify=%s, "
                "since=CASE WHEN %s THEN clock_timestamp() ELSE since "
                "END,next_due=now(),cursor_id=CASE WHEN %s THEN coalesce((SELECT max(serial) "
                "FROM discovery_changes),0) ELSE cursor_id END WHERE id=%s RETURNING *"
            ),
            (
                *values,
                reset or not old["active"] and body.active,
                reset or not old["active"] and body.active,
                sid,
            ),
        ).fetchone()
    return conn.execute(
        (
            "INSERT INTO "
            "saved_searches(name,mode,filters,resume_id,offer_id,team_id,active,notify,"
            "owner_id,cursor_id) "
            "VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,coalesce((SELECT max(serial) FROM "
            "discovery_changes),0)) RETURNING *"
        ),
        (*values, owner),
    ).fetchone()


def eligible(conn, mode, filters, basis, targets):
    if not targets:
        return []
    q = query(mode, filters)
    args = q.model_dump() | {"targets": targets}
    # Restrict the shared M6 plan to this committed publication batch.
    tests = ["id=ANY(%(targets)s::uuid[])"]
    factors = preferences(mode == "work", basis, args)
    if factors:
        tests.append("(" + " OR ".join("(" + f + ")" for f in factors) + ")")
    columns = (
        (
            "id,fields->>'title' AS title,CASE WHEN external_source IS NULL THEN 'offer' "
            "ELSE 'external' END AS "
            "kind,coalesce('external:'||group_key,'offer:'||id::text) AS identity_key"
        )
        if mode == "work"
        else "id,data->>'position' AS title,'resume' AS kind,'resume:'||id::text AS identity_key"
    )
    return conn.execute("SELECT " + columns + catalog_scope(q, tests), args).fetchall()
