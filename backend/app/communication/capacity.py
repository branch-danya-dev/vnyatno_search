from app.api.errors import ApiError


def missing():
    return ApiError(404, "communication_missing", "Обращение недоступно.")


def conflict(message="Действие недоступно в текущем состоянии."):
    return ApiError(409, "communication_state", message)


def scope(owner, team=None):
    return "t:" + str(team) if team else "p:" + str(owner)


def selected(conn, owner):
    return conn.execute(
        "SELECT t.id,t.data->>'name' AS name FROM account_team_selection s JOIN teams t "
        "ON t.id=s.team_id AND t.owner_id=s.owner_id WHERE s.owner_id=%s",
        (owner,),
    ).fetchone()


def guard_pair(conn, a, b):
    pair = "/".join(map(str, sorted((a, b))))
    conn.execute("SELECT pg_advisory_xact_lock(1401,hashtext(%s))", (pair,))


def blocked(conn, a, b):
    return conn.execute(
        "SELECT 1 FROM communication_blocks WHERE (owner_id,other_id) IN ((%s,%s),(%s,%s))",
        (a, b, b, a),
    ).fetchone()


def lock(conn, key):
    conn.execute("SELECT pg_advisory_xact_lock(1402,hashtext(%s))", (key,))


def reserve(conn, key):
    lock(conn, key)
    if conn.execute("SELECT 1 FROM communication_unavailable WHERE scope=%s", (key,)).fetchone():
        raise conflict("Сейчас новые обращения недоступны")


def metrics(conn, key):
    return conn.execute(
        """
        SELECT (SELECT count(*) FROM communication_occupied WHERE recipient_scope=%(key)s) AS used,
        coalesce((SELECT slots FROM communication_capacity WHERE scope=%(key)s),
        default_slots) AS slots,
        coalesce((SELECT paused FROM communication_capacity WHERE scope=%(key)s),false) AS paused,
        min_slots,max_slots,
        (SELECT count(*) FROM professional_work w LEFT JOIN conversations c ON c.id=w.id
         LEFT JOIN interactions i ON i.id=w.m7_id WHERE recipient_scope=%(key)s
         AND NOT w.safety_closed AND
         (c.state IN ('pending','reconfirm') OR (i.ended_at IS NULL AND i.id IS NOT NULL AND
         w.m7_decision IS NULL))) AS pending,
        (SELECT count(*) FROM professional_work w LEFT JOIN conversations c ON c.id=w.id
         LEFT JOIN interactions i ON i.id=w.m7_id WHERE recipient_scope=%(key)s
         AND NOT w.safety_closed AND
         (c.state='active' OR (i.ended_at IS NULL AND w.m7_decision IS NOT NULL))) AS active,
        (SELECT count(*) FROM professional_work w LEFT JOIN conversations c ON c.id=w.id
         LEFT JOIN interactions i ON i.id=w.m7_id WHERE recipient_scope=%(key)s
         AND NOT w.safety_closed AND
         ((c.state IN ('pending','reconfirm') AND c.due<now()) OR (i.id IS NOT NULL AND
         i.ended_at IS NULL AND w.m7_decision IS NULL AND w.m7_due<now()))) AS overdue
        FROM communication_policy""",
        {"key": key},
    ).fetchone()


def outbound(conn, owner):
    rows = conn.execute(
        """
        WITH outgoing AS (
          SELECT w.id,least(c.opened,i.created_at) AS started,
            ((c.sender=%(owner)s AND c.state IN ('pending','reconfirm')) OR
             (w.m7_decision IS NULL AND i.ended_at IS NULL AND
              ((i.direction='application' AND i.candidate_id=%(owner)s) OR
               (i.direction='invitation' AND i.employer_id=%(owner)s)))) AS pending
          FROM professional_work w LEFT JOIN conversations c ON c.id=w.id
          LEFT JOIN interactions i ON i.id=w.m7_id WHERE NOT w.safety_closed AND
           (c.sender=%(owner)s OR (i.direction='application' AND i.candidate_id=%(owner)s)
            OR (i.direction='invitation' AND i.employer_id=%(owner)s))
        ) SELECT count(*) FILTER(WHERE started>now()-interval '1 hour') +
          (SELECT count(*) FROM communication_starts s JOIN conversations c ON c.id=s.room
           WHERE s.sender=%(owner)s AND s.new_request AND s.request_key<>c.request_key
             AND s.created>now()-interval '1 hour') AS recent,
          count(*) FILTER(WHERE pending) AS pending FROM outgoing""",
        {"owner": owner},
    ).fetchone()
    policy = conn.execute(
        "SELECT outbound_hourly,outbound_pending FROM communication_policy"
    ).fetchone()
    if rows["recent"] >= policy["outbound_hourly"] or rows["pending"] >= policy["outbound_pending"]:
        raise ApiError(429, "outbound_limit", "Достигнут лимит исходящих обращений.")


def m7_reserve(conn, candidate, employer, team, offer, resume, candidate_sends):
    guard_pair(conn, candidate, employer)
    if blocked(conn, candidate, employer):
        raise conflict("Сейчас новые обращения недоступны")
    sender, recipient = (candidate, employer) if candidate_sends else (employer, candidate)
    if conn.execute(
        "SELECT 1 FROM conversations WHERE sender=%s AND recipient=%s "
        "AND state IN ('declined','reported') AND ended>now()-make_interval("
        "days=>(SELECT repeat_days FROM communication_policy)) LIMIT 1",
        (sender, recipient),
    ).fetchone():
        raise conflict("Повторное обращение сейчас недоступно.")
    key = scope(employer, team) if candidate_sends else scope(candidate)
    # A formal action on the same origin joins an already occupied slot.
    previous = conn.execute(
        """SELECT w.id FROM professional_work w JOIN conversations c USING(id)
        WHERE w.m7_id IS NULL AND w.recipient_scope=%s AND c.state IN ('active','pending',
        'reconfirm')
        AND ((c.sender=%s AND c.recipient=%s) OR (c.sender=%s AND c.recipient=%s))
        AND ((c.kind='offer' AND c.target=%s) OR (c.kind='resume' AND c.target=%s))
        AND coalesce(c.sender_team,c.recipient_team)=%s ORDER BY c.opened LIMIT 1 FOR UPDATE
        OF w""",
        (key, candidate, employer, employer, candidate, offer, resume, team),
    ).fetchone()
    if not previous:
        outbound(conn, candidate if candidate_sends else employer)
        reserve(conn, key)
    return previous


def attach_m7(conn, prior, iid):
    if prior:
        # The insert trigger also covers old writers and the migration. Transfer its fields
        # while both rows are private to the transaction.
        seed = conn.execute(
            "DELETE FROM professional_work WHERE id=%s RETURNING m7_due", (iid,)
        ).fetchone()
        conn.execute(
            "UPDATE professional_work SET m7_id=%s,m7_due=%s WHERE id=%s",
            (iid, seed["m7_due"], prior["id"]),
        )


def m7_transition(conn, row, action):
    w = conn.execute(
        "SELECT *, now() AS at FROM professional_work WHERE m7_id=%s FOR UPDATE", (row["id"],)
    ).fetchone()
    if not w:
        return
    if w["safety_closed"] and action in ("accept", "review", "complete"):
        raise conflict()
    recipient = row["side"] == ("employer" if row["direction"] == "application" else "candidate")
    if w["m7_decision"] is None and w["m7_due"] < w["at"]:
        conn.execute(
            "UPDATE professional_work SET m7_missed=coalesce(m7_missed,m7_due) WHERE id=%s",
            (w["id"],),
        )
        if recipient and action == "accept" and not w["m7_resume_allowed"]:
            raise conflict("Срок истёк. Запросите согласие отправителя на продолжение.")
    if recipient and action in ("accept", "decline", "close", "complete"):
        conn.execute(
            "UPDATE professional_work SET m7_decision=coalesce(m7_decision,now()) WHERE id=%s",
            (w["id"],),
        )
