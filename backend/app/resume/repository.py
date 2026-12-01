from contextlib import contextmanager
from datetime import date
from uuid import UUID

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.api.errors import ApiError
from app.resume.models import Action, Resume, ResumeData, ensure_publishable, experience_months
from app.trust.guards import allow

SUMMARY = (
    "id, status, revision, created_at, updated_at, published_at, "
    "COALESCE(data->>'position','') AS position, photo IS NOT NULL AS has_photo"
)
DETAIL = SUMMARY + ", data"
BUMP = "revision=revision+1, updated_at=clock_timestamp()"
TRANSITIONS = {
    ("draft", "publish"): "published",
    ("published", "unpublish"): "draft",
    ("draft", "archive"): "archived",
    ("published", "archive"): "archived",
    ("archived", "restore"): "draft",
}


@contextmanager
def transaction():
    try:
        with psycopg.connect(connect_timeout=5, row_factory=dict_row) as conn:
            yield conn
    except psycopg.OperationalError:
        raise ApiError(503, "resume_unavailable", "Сервис резюме временно недоступен.") from None


def full(row) -> Resume:
    data = ResumeData.model_validate(row["data"])
    return Resume(
        **(row | {"data": data}), experience_months=experience_months(data.experience, date.today())
    )


def not_found():
    return ApiError(404, "resume_not_found", "Резюме не найдено.")


def find(conn, owner, rid, revision=None):
    query = "SELECT " + DETAIL + " FROM resumes WHERE telegram_id=%s AND id=%s AND listed"
    row = conn.execute(
        query + (" FOR UPDATE" if revision is not None else ""), (owner, rid)
    ).fetchone()
    if row is None:
        raise not_found()
    if revision is not None and revision != row["revision"]:
        raise ApiError(
            409, "resume_changed", "Резюме изменилось. Заново откройте актуальную версию."
        )
    return row


def editable(row):
    if row["status"] == "archived":
        raise ApiError(409, "resume_archived", "Для редактирования восстановите резюме из архива.")


def list_own(owner):
    with transaction() as conn:
        return conn.execute(
            "SELECT " + SUMMARY + " FROM resumes WHERE telegram_id=%s AND listed "
            "ORDER BY updated_at DESC, id",
            (owner,),
        ).fetchall()


def create(owner, name):
    with transaction() as conn:
        return full(
            conn.execute(
                "INSERT INTO resumes (telegram_id, data) VALUES (%s,%s) RETURNING " + DETAIL,
                (owner, Jsonb({"first_name": name})),
            ).fetchone()
        )


def read(owner, rid):
    with transaction() as conn:
        return full(find(conn, owner, rid))


def save(owner, rid: UUID, revision: int, data: ResumeData):
    with transaction() as conn:
        row = find(conn, owner, rid, revision)
        editable(row)
        if row["status"] == "published":
            ensure_publishable(data)
        return full(
            conn.execute(
                "UPDATE resumes SET data=%s, " + BUMP + " WHERE id=%s RETURNING " + DETAIL,
                (Jsonb(data.model_dump()), rid),
            ).fetchone()
        )


def transition(owner, rid, revision, action: Action):
    with transaction() as conn:
        row = find(conn, owner, rid, revision)
        if action == "duplicate":
            return full(
                conn.execute(
                    "INSERT INTO resumes (telegram_id, data, photo) "
                    "SELECT telegram_id, data, photo FROM resumes WHERE id=%s "
                    "RETURNING " + DETAIL,
                    (rid,),
                ).fetchone()
            )
        target = TRANSITIONS.get((row["status"], action))
        if target is None:
            raise ApiError(409, "invalid_transition", "Действие недоступно в этом статусе.")
        if target == "published":
            allow(conn, owner, "publication")
            ensure_publishable(ResumeData.model_validate(row["data"]))
        return full(
            conn.execute(
                "UPDATE resumes SET status=%s, "
                "published_at=CASE WHEN %s THEN clock_timestamp() END, "
                + BUMP
                + " WHERE id=%s RETURNING "
                + DETAIL,
                (target, target == "published", rid),
            ).fetchone()
        )


def remove(owner, rid, revision, confirm):
    with transaction() as conn:
        find(conn, owner, rid, revision)
        if not confirm:
            raise ApiError(422, "confirm_delete", "Подтвердите удаление резюме.")
        try:
            conn.execute("DELETE FROM resumes WHERE id=%s", (rid,))
        except (psycopg.errors.ForeignKeyViolation, psycopg.errors.RestrictViolation):
            raise ApiError(
                409,
                "resume_in_use",
                "Резюме связано с откликом или приглашением. Его можно архивировать.",
            ) from None


def get_photo(owner, rid):
    with transaction() as conn:
        row = conn.execute(
            "SELECT photo FROM resumes WHERE telegram_id=%s AND id=%s AND listed", (owner, rid)
        ).fetchone()
        if not row or row["photo"] is None:
            raise ApiError(404, "photo_not_found", "Фотография не найдена.")
        return row["photo"]


def set_photo(owner, rid, revision, image):
    with transaction() as conn:
        editable(find(conn, owner, rid, revision))
        return full(
            conn.execute(
                "UPDATE resumes SET photo=%s, " + BUMP + " WHERE id=%s RETURNING " + DETAIL,
                (image, rid),
            ).fetchone()
        )
