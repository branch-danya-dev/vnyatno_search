from app.api.errors import ApiError


def lock_owner(conn, owner, *, exclusive=False):
    function = "pg_advisory_xact_lock" if exclusive else "pg_advisory_xact_lock_shared"
    conn.execute("SELECT " + function + "(1010,hashtext(%s))", (str(owner),))


def allow(conn, owner, action, tid=None):
    lock_owner(conn, owner)
    blocked = conn.execute(
        "SELECT id FROM trust_active_limits WHERE owner_id=%s AND "
        "(kind=ANY(%s) OR (kind='suspend_team' AND target=%s)) LIMIT 1",
        (owner, [action, "account"], tid),
    ).fetchone()
    if blocked:
        raise ApiError(
            403, "action_restricted", "Действие ограничено. Основание доступно в настройках."
        )
