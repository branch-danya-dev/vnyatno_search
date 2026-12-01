import psycopg
from psycopg.types.json import Jsonb

from app.api.errors import ApiError
from app.offer.models import Offer, OfferData, validate_publication
from app.team.repository import transaction
from app.trust.guards import allow

DETAIL = """
    SELECT o.id, o.team_id, coalesce(t.data->>'name', '') AS team_name, t.status AS team_status,
           o.status, o.revision, o.created_at, o.updated_at, o.published_at, o.expires_at,
           o.closed_at, (o.status='published' AND o.expires_at <= now()) AS expired,
           o.data || jsonb_build_object('kind', o.kind) AS data
    FROM offers o JOIN teams t ON t.id=o.team_id
"""
TARGETS = {
    "publish": ({"draft"}, "published"),
    "unpublish": ({"published", "paused"}, "draft"),
    "pause": ({"published"}, "paused"),
    "resume": ({"paused"}, "published"),
    "close": ({"published", "paused"}, "closed"),
    "archive": ({"draft", "published", "paused", "closed"}, "archived"),
    "restore": ({"archived"}, "draft"),
    "renew": ({"published"}, "published"),
}


def missing():
    return ApiError(404, "offer_not_found", "Предложение недоступно.")


def own_team(conn, owner, tid, lock=False):
    # All mutations lock the parent first, including team status changes in M4.
    row = conn.execute(
        "SELECT status FROM teams WHERE owner_id=%s AND id=%s" + (" FOR UPDATE" if lock else ""),
        (owner, tid),
    ).fetchone()
    if not row:
        raise ApiError(404, "team_not_found", "Команда недоступна.")
    return row["status"]


def record(conn, owner, tid, oid):
    row = conn.execute(
        DETAIL + " WHERE t.owner_id=%s AND t.id=%s AND o.id=%s", (owner, tid, oid)
    ).fetchone()
    if not row:
        raise missing()
    return Offer.model_validate(row)


def checked(conn, owner, tid, oid, version):
    own_team(conn, owner, tid, True)
    row = record(conn, owner, tid, oid)
    if row.revision != version:
        raise ApiError(409, "offer_changed", "Предложение изменилось. Откройте актуальную версию.")
    return row


def listing(owner, tid):
    with transaction() as conn:
        own_team(conn, owner, tid)
        return conn.execute(
            DETAIL + " WHERE t.owner_id=%s AND t.id=%s ORDER BY o.updated_at DESC, o.id",
            (owner, tid),
        ).fetchall()


def read(owner, tid, oid):
    with transaction() as conn:
        return record(conn, owner, tid, oid)


def create(owner, tid, kind):
    with transaction() as conn:
        own_team(conn, owner, tid, True)
        oid = conn.execute(
            "INSERT INTO offers(team_id,kind) VALUES (%s,%s) RETURNING id", (tid, kind)
        ).fetchone()["id"]
        return record(conn, owner, tid, oid)


def save(owner, tid, oid, version, data: OfferData):
    with transaction() as conn:
        row = checked(conn, owner, tid, oid, version)
        if row.status in {"closed", "archived"}:
            raise ApiError(
                409,
                "offer_readonly",
                "Для редактирования создайте копию или восстановите черновик.",
            )
        if data.kind != row.data.kind:
            raise ApiError(422, "offer_kind", "Тип предложения изменить нельзя.")
        if row.status == "published":
            validate_publication(data)
        conn.execute(
            "UPDATE offers SET data=%s, revision=revision+1, updated_at=clock_timestamp() "
            "WHERE id=%s",
            (Jsonb(data.model_dump(exclude={"kind"})), oid),
        )
        return record(conn, owner, tid, oid)


def act(owner, tid, oid, version, action):
    with transaction() as conn:
        row = checked(conn, owner, tid, oid, version)
        if action == "duplicate":
            copy = conn.execute(
                "INSERT INTO offers(team_id,kind,data) SELECT team_id,kind,data FROM offers "
                "WHERE id=%s RETURNING id",
                (oid,),
            ).fetchone()["id"]
            return record(conn, owner, tid, copy)
        allowed, target = TARGETS[action]
        if row.status not in allowed:
            raise ApiError(409, "invalid_transition", "Действие недоступно в этом статусе.")
        if target == "published":
            allow(conn, owner, "publication", tid)
            if row.team_status != "published":
                raise ApiError(409, "team_private", "Сначала опубликуйте страницу команды.")
            validate_publication(row.data)
        conn.execute(
            """UPDATE offers SET status=%s, revision=revision+1, updated_at=clock_timestamp(),
               published_at=CASE WHEN %s THEN now() ELSE published_at END,
               expires_at=CASE WHEN %s THEN now()+interval '30 days' ELSE expires_at END,
               closed_at=CASE WHEN %s THEN now() WHEN %s THEN NULL ELSE closed_at END
               WHERE id=%s""",
            (
                target,
                action == "publish",
                target == "published",
                action == "close",
                target == "draft",
                oid,
            ),
        )
        return record(conn, owner, tid, oid)


def remove(owner, tid, oid, version, confirm):
    with transaction() as conn:
        checked(conn, owner, tid, oid, version)
        if not confirm:
            raise ApiError(422, "confirm_delete", "Подтвердите удаление предложения.")
        try:
            conn.execute("DELETE FROM offers WHERE id=%s", (oid,))
        except (psycopg.errors.ForeignKeyViolation, psycopg.errors.RestrictViolation):
            raise ApiError(409, "offer_in_use", "У предложения есть связанные записи.") from None


def public(oid):
    with transaction() as conn:
        row = conn.execute(
            "SELECT team_id, team_name, published_at, expires_at, data "
            "FROM active_offers WHERE id=%s",
            (oid,),
        ).fetchone()
        if not row:
            raise missing()
        return row
