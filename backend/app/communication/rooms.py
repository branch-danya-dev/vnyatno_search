from hashlib import sha256
from uuid import uuid4

from app.communication import capacity as cap
from app.communication import context
from app.communication.retention import purge_rooms
from app.team.repository import transaction
from app.trust.guards import allow

CHAT_NOTICE_EXISTS = (
    "SELECT 1 FROM notifications WHERE owner_id=%s AND kind='chat_message' AND "
    "target=%s AND (read_at IS NULL OR created_at>now()-interval '5 minutes') LIMIT 1"
)


def notice(conn, owner, room, kind, token=None):
    if conn.execute(
        "SELECT 1 FROM communication_reads WHERE room=%s AND owner_id=%s AND muted", (room, owner)
    ).fetchone():
        return
    if kind == "message" and conn.execute(CHAT_NOTICE_EXISTS, (owner, room)).fetchone():
        return
    if (
        token
        and not conn.execute(
            "INSERT INTO communication_notices(key) VALUES(%s) ON CONFLICT DO NOTHING "
            "RETURNING key",
            (token,),
        ).fetchone()
    ):
        return
    conn.execute(
        "INSERT INTO notifications(owner_id,category,kind,target) VALUES(%s,%s,%s,%s)",
        (owner, "incoming" if kind == "request" else "changes", "chat_" + kind, room),
    )


def append(conn, room, kind, owner=None, body="", key=None):
    row = conn.execute(
        "INSERT INTO communication_messages(room,author,kind,body,request_key) VALUES(%s,"
        "%s,%s,%s,%s) RETURNING id",
        (room, owner, kind, body, key),
    ).fetchone()
    conn.execute("UPDATE conversations SET updated=clock_timestamp() WHERE id=%s", (room,))
    return row["id"]


def start(owner, b):
    signature = sha256(b.model_dump_json(exclude={"key"}).encode()).hexdigest()
    with transaction() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(701,hashtext(%s))", (str(owner),))
        old = conn.execute(
            "SELECT room AS id,signature FROM communication_starts "
            "WHERE sender=%s AND request_key=%s",
            (owner, b.key),
        ).fetchone()
        if old:
            if old["signature"] != signature:
                raise cap.conflict()
            return {"id": old["id"]}
        source = context.lookup(conn, b.kind, b.target)
        if not source or owner == source["owner"]:
            raise cap.missing()
        peer = source["owner"]
        cap.guard_pair(conn, owner, peer)
        if cap.blocked(conn, owner, peer):
            raise cap.conflict("Сейчас новые обращения недоступны")
        team = cap.selected(conn, owner) if b.mode == "hire" else None
        if b.mode == "hire" and not team:
            raise cap.conflict("Выберите команду, от имени которой обращаетесь.")
        sender_team = team["id"] if team else None
        allow(conn, owner, "invitations" if team else "applications", sender_team)
        allow(conn, peer, "participation", source["team"])
        key = cap.scope(peer, source["team"])
        linked = None
        if b.interaction:
            linked = conn.execute(
                """SELECT w.id FROM professional_work w JOIN interactions i ON i.id=w.m7_id
                WHERE i.id=%s AND i.ended_at IS NULL AND (i.candidate_id,i.employer_id) IN
                ((%s,%s),(%s,%s))
                AND ((%s='offer' AND i.offer_id=%s AND i.candidate_id=%s AND %s::uuid IS NULL)
                 OR (%s='resume' AND i.resume_id=%s AND i.employer_id=%s AND i.team_id=%s))""",
                (
                    b.interaction,
                    owner,
                    peer,
                    peer,
                    owner,
                    b.kind,
                    b.target,
                    owner,
                    sender_team,
                    b.kind,
                    b.target,
                    owner,
                    sender_team,
                ),
            ).fetchone()
            if not linked:
                raise cap.missing()
        else:
            linked = conn.execute(
                """SELECT w.id FROM professional_work w JOIN interactions i ON i.id=w.m7_id
                WHERE i.ended_at IS NULL AND ((%s='offer' AND i.offer_id=%s AND
                i.candidate_id=%s AND %s::uuid IS NULL)
                OR (%s='resume' AND i.resume_id=%s AND i.employer_id=%s AND i.team_id=%s))
                ORDER BY i.created_at DESC LIMIT 1""",
                (b.kind, b.target, owner, sender_team, b.kind, b.target, owner, sender_team),
            ).fetchone()
        prior = conn.execute(
            """SELECT id,state FROM conversations WHERE ((sender=%s AND recipient=%s) OR
            (sender=%s AND recipient=%s)) AND (((kind=%s AND target=%s)
             AND (CASE WHEN sender=%s THEN sender_team ELSE recipient_team END)
             IS NOT DISTINCT FROM %s::uuid) OR id=%s OR (sender=%s
            AND state IN ('declined','reported','blocked')))
            AND (state IN ('active','pending','reconfirm') OR
            (state IN ('declined','answered','reported','blocked','withdrawn') AND sender=%s
             AND ended>now()-make_interval(days=>(SELECT repeat_days FROM communication_policy))))
            ORDER BY opened DESC LIMIT 1""",
            (
                owner,
                peer,
                peer,
                owner,
                b.kind,
                b.target,
                owner,
                sender_team,
                linked["id"] if linked else None,
                owner,
                owner,
            ),
        ).fetchone()
        if prior:
            if prior["state"] in ("pending", "active", "reconfirm"):
                conn.execute(
                    "INSERT INTO communication_starts(sender,request_key,room,signature,"
                    "new_request) "
                    "VALUES(%s,%s,%s,%s,false)",
                    (owner, b.key, prior["id"], signature),
                )
                return {"id": prior["id"]}
            raise cap.conflict("Повторное обращение сейчас недоступно.")
        previous = None
        if linked:
            rid = linked["id"]
            previous = conn.execute(
                "SELECT *,ended < (SELECT communication_history_cutoff()) AS expired "
                "FROM conversations WHERE id=%s FOR UPDATE",
                (rid,),
            ).fetchone()
        else:
            cap.reserve(conn, key)
            rid = uuid4()
            conn.execute(
                "INSERT INTO professional_work(id,recipient_scope) VALUES(%s,%s)", (rid, key)
            )
        if previous:
            if (
                previous["state"] not in ("closed", "answered", "declined", "withdrawn")
                or previous["sender"] != owner
                or previous["sender_team"] != sender_team
                or previous["recipient_team"] != source["team"]
            ):
                raise cap.conflict("Обсуждение этого обращения уже завершено.")
            cap.outbound(conn, owner)
            if previous["expired"] and not previous["history_purged"]:
                purge_rooms(conn, [rid])
            conn.execute(
                "UPDATE conversations SET state='pending',due=communication_due(now()), "
                "first_answer=NULL,extended=false,ended=NULL,history_purged=false,"
                "reminded=NULL,missed=NULL "
                "WHERE id=%s",
                (rid,),
            )
            append(conn, rid, "renewed")
        else:
            if not linked:
                cap.outbound(conn, owner)
            conn.execute(
                "INSERT INTO conversations(id,sender,recipient,sender_team,recipient_team,kind,"
                "target,request_key,signature) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                (rid, owner, peer, sender_team, source["team"], b.kind, b.target, b.key, signature),
            )
        conn.execute(
            "INSERT INTO communication_starts(sender,request_key,room,signature) "
            "VALUES(%s,%s,%s,%s)",
            (owner, b.key, rid, signature),
        )
        append(conn, rid, "message", owner, b.text, b.key)
        notice(conn, peer, rid, "request")
        return {"id": rid}


def send(owner, rid, b):
    with transaction() as conn:
        r = context.party(conn, owner, rid, True)
        prior = conn.execute(
            "SELECT id,body FROM communication_visible_messages WHERE room=%s AND author=%s AND "
            "request_key=%s",
            (rid, owner, b.key),
        ).fetchone()
        if prior:
            if prior["body"] != b.text:
                raise cap.conflict()
            return {"id": prior["id"]}
        if r["state"] != "active" or cap.blocked(conn, owner, context.other(r, owner)):
            raise cap.conflict()
        allow(
            conn,
            owner,
            "participation",
            r["sender_team"] if owner == r["sender"] else r["recipient_team"],
        )
        mid = append(conn, rid, "message", owner, b.text, b.key)
        notice(conn, context.other(r, owner), rid, "message")
        return {"id": mid}


def transition(owner, rid, b):
    with transaction() as conn:
        first = context.party(conn, owner, rid)
        peer = context.other(first, owner)
        cap.guard_pair(conn, owner, peer)
        r = context.party(conn, owner, rid, True)
        recipient = r["recipient"] == owner
        state = r["state"]
        if b.action == "mute":
            conn.execute(
                "INSERT INTO communication_reads(room,owner_id,muted) VALUES(%s,%s,%s) ON "
                "CONFLICT(room,owner_id) DO UPDATE SET muted=excluded.muted",
                (rid, owner, b.muted),
            )
            return {"id": rid}
        if b.action in ("block", "report"):
            return protect(conn, owner, peer, r, b)
        if cap.blocked(conn, owner, peer):
            raise cap.conflict()
        if (
            b.action == "later"
            and recipient
            and state == "pending"
            and not r["extended"]
            and r["due"] > r["at"]
        ):
            if (
                not b.due
                or not conn.execute(
                    "SELECT %s::timestamptz>%s AND "
                    "%s::timestamptz<=now()+make_interval(days=>max_extension_days) AS ok "
                    "FROM communication_policy",
                    (b.due, r["due"], b.due),
                ).fetchone()["ok"]
            ):
                raise cap.conflict("Выберите более позднюю дату в допустимых пределах.")
            conn.execute(
                "UPDATE conversations SET due=%s,extended=true,reminded=NULL WHERE id=%s",
                (b.due, rid),
            )
            append(conn, rid, "later")
            notice(conn, peer, rid, "later")
            return {"id": rid}
        new = None
        if recipient and state == "pending":
            new = {
                "accept": "active" if r["due"] > r["at"] else "reconfirm",
                "answer": "answered",
                "decline": "declined",
            }.get(b.action)
        if not recipient and state == "reconfirm" and b.action == "accept":
            new = "active"
        if not recipient and state in ("pending", "reconfirm") and b.action == "withdraw":
            new = "withdrawn"
        if state == "active" and b.action == "close":
            new = "closed"
        if not new:
            raise cap.conflict()
        if new in ("active", "reconfirm", "answered"):
            allow(
                conn, owner, "participation", r["recipient_team"] if recipient else r["sender_team"]
            )
        if new == "answered":
            if not b.text:
                raise cap.conflict("Введите ответ.")
            append(conn, rid, "message", owner, b.text)
        conn.execute(
            """UPDATE conversations SET state=%s,ended=CASE WHEN %s THEN now() END,
            missed=CASE WHEN first_answer IS NULL AND due<=now() THEN coalesce(missed,due)
            ELSE missed END,
            first_answer=CASE WHEN %s THEN coalesce(first_answer,now()) ELSE first_answer END
            WHERE id=%s""",
            (new, new not in ("active", "reconfirm"), recipient and state == "pending", rid),
        )
        append(conn, rid, new)
        notice(conn, peer, rid, new)
        return {"id": rid}


def protect(conn, owner, peer, r, b):
    if b.action == "report":
        if not b.text:
            raise cap.conflict("Опишите причину жалобы.")
        target = r["id"]
        report = conn.execute(
            """INSERT INTO trust_requests(kind,applicant,subject,target_kind,target,category,scope)
          VALUES('report',%s,%s,'participant',%s,'spam','communication') ON CONFLICT DO
          NOTHING RETURNING id""",
            (owner, peer, target),
        ).fetchone()
        if not report:
            report = conn.execute(
                "SELECT id FROM trust_requests WHERE applicant=%s AND target=%s AND "
                "category='spam' AND status IN ('submitted','reviewing',"
                "'awaiting_information')",
                (owner, target),
            ).fetchone()
        evidence = conn.execute(
            "SELECT body FROM communication_visible_messages WHERE room=%s AND author=%s AND "
            "(%s::bigint IS NULL OR id=%s) ORDER BY id DESC LIMIT 1",
            (r["id"], peer, b.message_id, b.message_id),
        ).fetchone()
        conn.execute(
            "INSERT INTO trust_messages(request_id,body) VALUES(%s,%s)",
            (report["id"], b.text + ("\nСообщение: " + evidence["body"] if evidence else "")),
        )
        conn.execute(
            "INSERT INTO trust_events(actor,action,request_id,status) VALUES(%s,"
            "'submitted',%s,'submitted')",
            (owner, report["id"]),
        )
    else:
        conn.execute(
            "INSERT INTO communication_blocks(owner_id,other_id) VALUES(%s,%s) ON CONFLICT "
            "DO NOTHING",
            (owner, peer),
        )
    affected = conn.execute(
        """UPDATE conversations SET state=%s,ended=now(),updated=now()
        WHERE state IN ('pending','reconfirm','active') AND ((sender=%s AND recipient=%s) OR
        (sender=%s AND recipient=%s))
        AND (%s OR id=%s) RETURNING id""",
        (
            "blocked" if b.action == "block" else "reported",
            owner,
            peer,
            peer,
            owner,
            b.action == "block",
            r["id"],
        ),
    ).fetchall()
    for a in affected:
        append(conn, a["id"], "closed")
    conn.execute(
        "UPDATE professional_work SET safety_closed=true WHERE id=%s OR (%s AND m7_id IN "
        "(SELECT id FROM interactions WHERE (candidate_id,employer_id) IN ((%s,%s),(%s,"
        "%s))))",
        (r["id"], b.action == "block", owner, peer, peer, owner),
    )
    return {"id": r["id"]}
