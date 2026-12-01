from contextlib import contextmanager

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.api.errors import ApiError
from app.team.models import Team, TeamData, TeamPage, Workspace, require_publication
from app.trust.guards import allow

DETAIL = (
    "id, status, revision, created_at, updated_at, published_at, logo IS NOT NULL AS has_logo, "
    "data || jsonb_build_object('kind', kind) AS data"
)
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
        raise ApiError(503, "team_unavailable", "Команды временно недоступны.") from None


def missing():
    return ApiError(404, "team_not_found", "Команда недоступна.")


def owned(conn, owner, tid, version=None):
    query = "SELECT " + DETAIL + " FROM teams WHERE owner_id=%s AND id=%s"
    row = conn.execute(
        query + (" FOR UPDATE" if version is not None else ""), (owner, tid)
    ).fetchone()
    if not row:
        raise missing()
    if version is not None and row["revision"] != version:
        raise ApiError(409, "team_changed", "Команда изменилась. Откройте актуальную версию.")
    return Team.model_validate(row)


def editable(team):
    if team.status == "archived":
        raise ApiError(409, "team_archived", "Сначала восстановите команду из архива.")


def lock_context(conn, owner):
    conn.execute("SELECT id FROM participant_accounts WHERE telegram_id=%s FOR UPDATE", (owner,))


def select_team(conn, owner, tid):
    conn.execute(
        "INSERT INTO account_team_selection (owner_id, team_id) VALUES (%s,%s) "
        "ON CONFLICT (owner_id) DO UPDATE SET team_id=EXCLUDED.team_id",
        (owner, tid),
    )


def workspace(conn, owner):
    rows = conn.execute(
        "SELECT t.id, kind, COALESCE(data->>'name','') AS name, "
        "COALESCE(data->>'brief','') AS brief, status, revision, logo IS NOT NULL AS has_logo, "
        "s.team_id=t.id AS selected FROM teams t "
        "LEFT JOIN account_team_selection s USING(owner_id) "
        "WHERE t.owner_id=%s ORDER BY (status='archived'), created_at, id",
        (owner,),
    ).fetchall()
    selected = None
    for row in rows:
        if row.pop("selected"):
            selected = row["id"]
    return Workspace(teams=rows, active_id=selected or (rows[0]["id"] if rows else None))


def list_own(owner):
    with transaction() as conn:
        return workspace(conn, owner)


def activate(owner, tid):
    with transaction() as conn:
        lock_context(conn, owner)
        if not conn.execute(
            "SELECT id FROM teams WHERE id=%s AND owner_id=%s", (tid, owner)
        ).fetchone():
            raise missing()
        select_team(conn, owner, tid)
        return workspace(conn, owner)


def create(owner, kind):
    with transaction() as conn:
        lock_context(conn, owner)
        row = conn.execute(
            "INSERT INTO teams (owner_id, kind) VALUES (%s,%s) RETURNING " + DETAIL, (owner, kind)
        ).fetchone()
        select_team(conn, owner, row["id"])
        return row


def read(owner, tid):
    with transaction() as conn:
        return owned(conn, owner, tid)


def public_page(tid):
    with transaction() as conn:
        row = conn.execute(
            "SELECT data || jsonb_build_object('kind', kind) AS data, "
            "logo IS NOT NULL AS has_logo FROM trust_public_teams WHERE id=%s",
            (tid,),
        ).fetchone()
        if not row:
            raise missing()
        return TeamPage.model_validate(row)


def save(owner, tid, version, data: TeamData):
    with transaction() as conn:
        team = owned(conn, owner, tid, version)
        editable(team)
        if team.data.kind != data.kind:
            raise ApiError(422, "team_kind", "Тип созданной команды изменить нельзя.")
        if team.status == "published":
            require_publication(data)
        return conn.execute(
            "UPDATE teams SET data=%s, " + BUMP + " WHERE id=%s RETURNING " + DETAIL,
            (Jsonb(data.model_dump(exclude={"kind"})), tid),
        ).fetchone()


def transition(owner, tid, version, action):
    with transaction() as conn:
        team = owned(conn, owner, tid, version)
        target = TRANSITIONS.get((team.status, action))
        if not target:
            raise ApiError(409, "invalid_transition", "Действие недоступно в этом статусе.")
        if target == "published":
            allow(conn, owner, "publication", tid)
            require_publication(team.data)
        return conn.execute(
            "UPDATE teams SET status=%s, published_at=CASE WHEN %s "
            "THEN clock_timestamp() END, " + BUMP + " WHERE id=%s RETURNING " + DETAIL,
            (target, target == "published", tid),
        ).fetchone()


def delete(owner, tid, version, confirm):
    with transaction() as conn:
        lock_context(conn, owner)
        owned(conn, owner, tid, version)
        if not confirm:
            raise ApiError(422, "confirm_delete", "Подтвердите удаление команды.")
        try:
            conn.execute("DELETE FROM teams WHERE id=%s", (tid,))
        except (psycopg.errors.ForeignKeyViolation, psycopg.errors.RestrictViolation):
            raise ApiError(409, "team_in_use", "У команды есть связанные записи.") from None
        # The selection FK clears the deleted row. Pin the replacement in the same transaction.
        state = workspace(conn, owner)
        if state.active_id:
            select_team(conn, owner, state.active_id)
        return state


def logo(tid, owner=None):
    with transaction() as conn:
        if owner is None:
            row = conn.execute("SELECT logo FROM trust_public_teams WHERE id=%s", (tid,)).fetchone()
        else:
            row = conn.execute(
                "SELECT logo FROM teams WHERE id=%s AND owner_id=%s", (tid, owner)
            ).fetchone()
        if not row or row["logo"] is None:
            raise ApiError(404, "logo_not_found", "Логотип недоступен.")
        return row["logo"]


def check_logo_upload(owner, tid, version):
    with transaction() as conn:
        editable(owned(conn, owner, tid, version))


def set_logo(owner, tid, version, image):
    with transaction() as conn:
        editable(owned(conn, owner, tid, version))
        return conn.execute(
            "UPDATE teams SET logo=%s, " + BUMP + " WHERE id=%s RETURNING " + DETAIL, (image, tid)
        ).fetchone()
