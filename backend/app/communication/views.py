from app.communication import capacity as cap
from app.communication import context
from app.team.repository import transaction


def work_scope(conn, owner, mode):
    team = cap.selected(conn, owner) if mode == "hire" else None
    if mode == "hire" and not team:
        return None, None
    return cap.scope(owner, team["id"] if team else None), team


def availability(owner, mode, body=None):
    with transaction() as conn:
        key, team = work_scope(conn, owner, mode)
        if not key:
            if body:
                raise cap.missing()
            return {"team": None, "capacity": None}
        if body:
            cap.lock(conn, key)
            cfg = conn.execute("SELECT min_slots,max_slots FROM communication_policy").fetchone()
            if not cfg["min_slots"] <= body.slots <= cfg["max_slots"]:
                raise cap.conflict("Значение вне допустимого диапазона.")
            conn.execute(
                "INSERT INTO communication_capacity(scope,slots,paused) VALUES(%s,%s,%s) "
                "ON CONFLICT(scope) DO UPDATE SET slots=excluded.slots,"
                "paused=excluded.paused",
                (key, body.slots, body.paused),
            )
        return {"team": team, "capacity": cap.metrics(conn, key)}


def messages(conn, rid, owner, after, before):
    order = "ASC" if after is not None else "DESC"
    rows = conn.execute(
        "SELECT id,kind,body,created,coalesce(author=%s,false) AS mine FROM "
        "communication_visible_messages WHERE room=%s "
        "AND (%s::bigint IS NULL OR id>%s) AND (%s::bigint IS NULL OR id<%s) ORDER BY id "
        + order
        + " LIMIT 51",
        (owner, rid, after, after, before, before),
    ).fetchall()
    batch = rows[:50]
    return {"items": batch if after is not None else batch[::-1], "more": len(rows) > 50}


def detail(owner, rid):
    with transaction() as conn:
        r = context.party(conn, owner, rid)
        incoming = owner == r["recipient"]
        other = context.other(r, owner)
        read = conn.execute(
            "SELECT last_read,muted FROM communication_reads WHERE room=%s AND owner_id=%s",
            (rid, owner),
        ).fetchone()
        agreements = conn.execute(
            "SELECT id,title,description,due,state,revision,change_due,change_by=%s AS "
            "proposed_change,proposed_by=%s AS mine,responsible=%s AS responsible,"
            "confirmed,completed,due<now() AS overdue FROM communication_visible_agreements WHERE "
            "room=%s ORDER BY id",
            (owner, owner, owner, rid),
        ).fetchall()
        return dict(
            id=rid,
            incoming=incoming,
            state=r["state"],
            due=r["due"],
            extended=r["extended"],
            overdue=r["due"] <= r["at"] and r["first_answer"] is None,
            context=context.public(conn, r["kind"], r["target"]),
            peer=context.party_name(
                conn, other, r["sender_team"] if incoming else r["recipient_team"]
            ),
            interaction=r["m7_id"],
            agreements=agreements,
            last_read=read["last_read"] if read else 0,
            muted=read["muted"] if read else False,
            mode="hire" if (r["recipient_team"] if incoming else r["sender_team"]) else "work",
        )


def timeline(owner, rid, after, before):
    with transaction() as conn:
        context.party(conn, owner, rid)
        return messages(conn, rid, owner, after, before)


def mark(owner, rid, mid):
    with transaction() as conn:
        context.party(conn, owner, rid)
        if not conn.execute(
            "SELECT 1 FROM communication_visible_messages WHERE id=%s AND room=%s", (mid, rid)
        ).fetchone():
            raise cap.missing()
        conn.execute(
            "INSERT INTO communication_reads(room,owner_id,last_read) VALUES(%s,%s,%s) ON "
            "CONFLICT(room,owner_id) DO UPDATE SET "
            "last_read=greatest(communication_reads.last_read,excluded.last_read)",
            (rid, owner, mid),
        )
        conn.execute(
            "UPDATE notifications SET read_at=now() WHERE owner_id=%s AND target=%s AND "
            "kind LIKE 'chat_%%' AND read_at IS NULL AND created_at<=(SELECT created FROM "
            "communication_visible_messages WHERE id=%s)",
            (owner, rid, mid),
        )


def badge(owner, mode):
    with transaction() as conn:
        key, team = work_scope(conn, owner, mode)
        if not key:
            return {"badge": 0}
        return conn.execute(
            """
            WITH rooms AS (
              SELECT c.id,c.state,c.recipient=%(owner)s AS incoming,coalesce(r.last_read,0) last
                ,(w.recipient_scope=%(key)s AND NOT w.safety_closed AND i.id IS NOT NULL
                  AND i.ended_at IS NULL AND w.m7_decision IS NULL) AS formal_waiting
              FROM conversations c JOIN professional_work w USING(id)
              LEFT JOIN interactions i ON i.id=w.m7_id
              LEFT JOIN communication_reads r ON r.room=c.id AND
              r.owner_id=%(owner)s
              WHERE (c.sender=%(owner)s AND c.sender_team IS NOT DISTINCT FROM %(team)s::uuid)
                 OR (c.recipient=%(owner)s AND c.recipient_team IS NOT DISTINCT FROM %(team)s::uuid)
            ), counts AS (
              SELECT greatest(((incoming AND state='pending') OR
                (NOT incoming AND state='reconfirm') OR formal_waiting)::int,
                (SELECT count(*) FROM communication_visible_messages m WHERE m.room=rooms.id
                  AND m.author<>%(owner)s AND m.id>rooms.last)) AS n FROM rooms
              UNION ALL SELECT count(*) FROM professional_work w JOIN interactions i ON i.id=w.m7_id
                WHERE w.recipient_scope=%(key)s AND NOT w.safety_closed AND i.ended_at IS NULL
                AND w.m7_decision IS NULL AND NOT EXISTS(SELECT 1 FROM conversations c WHERE
                c.id=w.id)
            ) SELECT coalesce(sum(n),0)::bigint AS badge FROM counts
            """,
            {"owner": owner, "team": team["id"] if team else None, "key": key},
        ).fetchone()


def listing(owner, mode, bucket, direction, query, page):
    with transaction() as conn:
        key, team = work_scope(conn, owner, mode)
        if not key:
            return {"items": [], "more": False, "badge": 0}
        args = {
            "owner": owner,
            "team": team["id"] if team else None,
            "bucket": bucket,
            "direction": direction,
            "q": query,
            "key": key,
            "off": (page - 1) * 25,
        }
        # Search only public titles. The participant can still open existing history after
        # withdrawal.
        rows = conn.execute(
            """WITH personal AS (
        SELECT c.id,c.state,c.due,c.updated,c.recipient=%(owner)s AS incoming,false AS formal,
        w.m7_id AS interaction,
          (NOT w.safety_closed AND i.id IS NOT NULL AND i.ended_at IS NULL
           AND w.m7_decision IS NULL) AS formal_pending,
          (NOT w.safety_closed AND i.id IS NOT NULL AND i.ended_at IS NULL
           AND w.m7_decision IS NOT NULL) AS formal_active,
          (w.recipient_scope=%(key)s) AS formal_incoming,
          coalesce(t.data->>'name',a.display_name) AS peer, a.display_name AS representative,
          coalesce(o.fields->>'title',r.data->>'position',k.card->>'title',org.data->>'name',
          'Материал недоступен') AS title,
          msg.body AS last_message, coalesce(unread.n,0) AS unread
        FROM conversations c JOIN professional_work w USING(id)
        LEFT JOIN interactions i ON i.id=w.m7_id
        JOIN participant_accounts a ON a.telegram_id=CASE WHEN c.sender=%(owner)s THEN
        c.recipient ELSE c.sender END
        LEFT JOIN teams t ON t.id=CASE WHEN c.sender=%(owner)s THEN c.recipient_team ELSE
        c.sender_team END
        LEFT JOIN active_offers o ON c.kind='offer' AND o.id=c.target
        LEFT JOIN published_resumes r ON c.kind='resume' AND r.id=c.target
        LEFT JOIN trust_public_cases k ON c.kind='case' AND k.id=c.target
        LEFT JOIN trust_public_teams org ON c.kind='team' AND org.id=c.target
        LEFT JOIN communication_reads seen ON seen.room=c.id AND seen.owner_id=%(owner)s
        LEFT JOIN LATERAL(SELECT body FROM communication_visible_messages WHERE room=c.id AND author
        IS NOT NULL ORDER BY id DESC LIMIT 1) msg ON true
        LEFT JOIN LATERAL(SELECT count(*) n FROM communication_visible_messages WHERE room=c.id AND
        author=a.telegram_id AND id>coalesce(seen.last_read,0)) unread ON true
        WHERE (c.sender=%(owner)s AND c.sender_team IS NOT DISTINCT FROM %(team)s::uuid) OR
              (c.recipient=%(owner)s AND c.recipient_team IS NOT DISTINCT FROM %(team)s::uuid)
        UNION ALL
        SELECT w.id,CASE WHEN i.ended_at IS NOT NULL OR w.safety_closed THEN 'closed'
          WHEN w.m7_decision IS NULL
        THEN 'pending' ELSE 'active' END,
          w.m7_due,i.updated_at,(i.direction='application')=(i.employer_id=%(owner)s),true,i.id,
          false,false,(w.recipient_scope=%(key)s),
          CASE WHEN i.candidate_id=%(owner)s THEN i.offer_snapshot->>'team_name' ELSE
          a.display_name END,a.display_name,
          coalesce(i.offer_snapshot#>>'{data,title}',i.resume_title),i.message,0
        FROM interactions i JOIN professional_work w ON w.m7_id=i.id JOIN
        participant_accounts a ON a.telegram_id=i.candidate_id
        WHERE NOT EXISTS(SELECT 1 FROM conversations c WHERE c.id=w.id)
        AND ((i.candidate_id=%(owner)s AND %(team)s::uuid IS NULL) OR
        (i.employer_id=%(owner)s AND i.team_id=%(team)s))
        ), flags AS (SELECT *,state IN ('pending','reconfirm') AS chat_pending,
          state IN ('pending','reconfirm') OR formal_pending AS pending,
          state='active' OR formal_active AS active FROM personal)
        SELECT *
        FROM flags WHERE (%(bucket)s='all' OR (%(bucket)s='requests' AND pending) OR
        (%(bucket)s='active' AND active)
        OR (%(bucket)s='closed' AND NOT pending AND NOT active))
        AND (%(direction)s='all' OR (chat_pending AND incoming=(%(direction)s='in'))
          OR (formal_pending AND formal_incoming=(%(direction)s='in')))
        AND (position(lower(%(q)s) IN lower(concat_ws(' ',peer,representative,title)))>0 OR
        %(q)s='')
        ORDER BY updated DESC,id DESC LIMIT 26 OFFSET %(off)s""",
            args,
        ).fetchall()
        return {
            "items": rows[:25],
            "more": len(rows) > 25,
        }
