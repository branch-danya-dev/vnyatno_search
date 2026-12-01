from contextlib import contextmanager

import psycopg
from psycopg.rows import dict_row

from app.api.errors import ApiError
from app.discovery.models import OfferQuery
from app.discovery.search import MONTHS, queries
from app.trust.metrics import offer_cards


@contextmanager
def snapshot():
    try:
        with psycopg.connect(connect_timeout=5, row_factory=dict_row) as conn:
            conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            conn.execute("SET LOCAL jit=off")
            yield conn
    except psycopg.OperationalError:
        raise ApiError(503, "discovery_unavailable", "Каталог временно недоступен.") from None


OWN_RESUMES = " FROM resumes WHERE telegram_id=%s AND listed AND status IN ('draft','published')"
ACTIVE_TEAM = """ FROM active_offers a JOIN account_team_selection s ON s.team_id=a.team_id
                 WHERE s.owner_id=%s"""


def sources(owner):
    with snapshot() as conn:
        return {
            "resumes": conn.execute(
                "SELECT id, coalesce(data->>'position','') AS title"
                + OWN_RESUMES
                + " ORDER BY updated_at DESC,id",
                (owner,),
            ).fetchall(),
            "offers": conn.execute(
                "SELECT a.id, a.fields->>'title' AS title"
                + ACTIVE_TEAM
                + " ORDER BY a.published_at DESC,a.id",
                (owner,),
            ).fetchall(),
        }


def find(q, owner):
    with snapshot() as conn:
        source = None
        if q.source:
            sql = (
                "SELECT data" + OWN_RESUMES + " AND id=%s"
                if isinstance(q, OfferQuery)
                else "SELECT a.data" + ACTIVE_TEAM + " AND a.id=%s"
            )
            row = conn.execute(sql, (owner, q.source)).fetchone()
            if not row:
                raise ApiError(404, "source_unavailable", "Основа подборки больше недоступна.")
            source = row["data"]
        count, page, args = queries(q, source)
        total = conn.execute(count, args).fetchone()["total"]
        rows = conn.execute(page, args).fetchall() if total > (q.page - 1) * q.size else []
        if isinstance(q, OfferQuery):
            offer_cards(conn, rows)
        return {"total": total, "items": rows, "page": q.page, "size": q.size}


def public_resume(rid):
    with snapshot() as conn:
        row = conn.execute(
            "SELECT id,data,has_photo,published_at," + MONTHS + " AS experience_months "
            "FROM published_resumes WHERE id=%s",
            (rid,),
        ).fetchone()
        if not row:
            raise ApiError(404, "resume_unavailable", "Резюме недоступно.")
        return row


def public_photo(rid):
    with snapshot() as conn:
        row = conn.execute(
            "SELECT photo FROM resumes JOIN published_resumes p USING(id) "
            "WHERE id=%s AND p.has_photo",
            (rid,),
        ).fetchone()
        if not row:
            raise ApiError(404, "photo_unavailable", "Фотография недоступна.")
        return row["photo"]
