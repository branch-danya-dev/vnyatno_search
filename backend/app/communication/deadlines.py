from app.communication import capacity as cap
from app.communication.rooms import append, notice
from app.interaction.repository import authorized
from app.team.repository import transaction


def formal_notice(conn, owner, iid, kind):
    conn.execute(
        "INSERT INTO notifications(owner_id,category,kind,target) VALUES(%s,'changes',%s,%s)",
        (owner, "review_" + kind, iid),
    )


def formal(owner, iid, b=None):
    with transaction() as conn:
        i = authorized(conn, owner, iid, True)
        w = conn.execute(
            "SELECT *,now() AS at FROM professional_work WHERE m7_id=%s FOR UPDATE", (iid,)
        ).fetchone()
        incoming = (i["direction"] == "application") == (i["side"] == "employer")
        peer = i["employer_id"] if i["side"] == "candidate" else i["candidate_id"]
        if b:
            if i["ended_at"] or w["m7_decision"] or cap.blocked(conn, owner, peer):
                raise cap.conflict()
            if (
                b.action == "later"
                and incoming
                and not w["m7_extended"]
                and w["m7_due"] > w["at"]
                and b.due
                and conn.execute(
                    "SELECT %s::timestamptz>%s AND "
                    "%s::timestamptz<=now()+make_interval(days=>max_extension_days) AS ok "
                    "FROM communication_policy",
                    (b.due, w["m7_due"], b.due),
                ).fetchone()["ok"]
            ):
                conn.execute(
                    "UPDATE professional_work SET m7_due=%s,m7_extended=true,"
                    "m7_reminded=NULL WHERE id=%s",
                    (b.due, w["id"]),
                )
            elif (
                b.action == "resume"
                and incoming
                and w["m7_due"] <= w["at"]
                and not w["m7_resume_offer"]
            ):
                conn.execute(
                    "UPDATE professional_work SET m7_resume_offer=true,"
                    "m7_missed=coalesce(m7_missed,m7_due) WHERE id=%s",
                    (w["id"],),
                )
            elif (
                b.action == "agree"
                and not incoming
                and w["m7_resume_offer"]
                and not w["m7_resume_allowed"]
            ):
                conn.execute(
                    "UPDATE professional_work SET m7_resume_allowed=true WHERE id=%s", (w["id"],)
                )
            else:
                raise cap.conflict()
            formal_notice(conn, peer, iid, b.action)
            return {"id": iid}
        return dict(
            id=iid,
            due=w["m7_due"],
            incoming=incoming,
            extended=w["m7_extended"],
            pending=not i["ended_at"] and not w["m7_decision"],
            overdue=w["m7_due"] <= w["at"] and not w["m7_decision"],
            offered=w["m7_resume_offer"],
            agreed=w["m7_resume_allowed"],
            kind="resume" if i["side"] == "employer" else "offer",
            target=i["resume_id"] if i["side"] == "employer" else i["offer_id"],
            mode="hire" if i["side"] == "employer" else "work",
        )


def sweep(conn):
    with conn.transaction():
        if not conn.execute("SELECT pg_try_advisory_xact_lock(140003) AS ok").fetchone()["ok"]:
            return
        conn.execute("DELETE FROM favorite_undo WHERE until_at<=now()")
        conn.execute("""DELETE FROM communication_messages m USING conversations c,
            communication_policy p
            WHERE m.room=c.id AND c.ended<now()-make_interval(days=>p.history_days)""")
        conn.execute("""DELETE FROM communication_agreements a USING conversations c,
            communication_policy p
            WHERE a.room=c.id AND c.ended<now()-make_interval(days=>p.history_days)""")
        rooms = conn.execute("""SELECT c.*,now()>=due AS late FROM conversations c,
           communication_policy p
           WHERE state='pending' AND ((due<=now() AND missed IS NULL) OR
           (now()<due AND due<=now()+make_interval(hours=>reminder_hours) AND reminded IS NULL))
           ORDER BY due LIMIT 100 FOR UPDATE OF c SKIP LOCKED""").fetchall()
        for r in rooms:
            event = "expired" if r["late"] else "reminder"
            field = "missed=due" if r["late"] else "reminded=now()"
            conn.execute("UPDATE conversations SET " + field + " WHERE id=%s", (r["id"],))
            append(conn, r["id"], event)
            notice(conn, r["recipient"], r["id"], event)
            if r["late"]:
                notice(conn, r["sender"], r["id"], event)
        rows = conn.execute("""SELECT w.id,i.id AS iid,i.candidate_id,i.employer_id,i.direction,
         w.m7_due<=now() AS late
         FROM professional_work w JOIN interactions i ON i.id=w.m7_id CROSS JOIN
         communication_policy p WHERE i.ended_at IS NULL
         AND NOT w.safety_closed AND w.m7_decision IS NULL AND ((w.m7_due<=now() AND
         w.m7_missed IS NULL) OR
         (now()<w.m7_due AND w.m7_due<=now()+make_interval(hours=>reminder_hours) AND
         w.m7_reminded IS NULL))
         ORDER BY w.m7_due LIMIT 100 FOR UPDATE OF w SKIP LOCKED""").fetchall()
        for r in rows:
            field = "m7_missed=m7_due" if r["late"] else "m7_reminded=now()"
            conn.execute("UPDATE professional_work SET " + field + " WHERE id=%s", (r["id"],))
            for person in (
                (r["candidate_id"], r["employer_id"])
                if r["late"]
                else (r["employer_id"] if r["direction"] == "application" else r["candidate_id"],)
            ):
                formal_notice(conn, person, r["iid"], "expired" if r["late"] else "reminder")
        steps = conn.execute("""SELECT a.id,a.room,c.sender,c.recipient
          FROM communication_agreements a
          JOIN conversations c ON c.id=a.room
          CROSS JOIN communication_policy p WHERE c.state='active' AND a.state='confirmed'
          AND a.reminded IS NULL AND a.due>now()
          AND a.due<=now()+make_interval(hours=>p.reminder_hours) LIMIT 100 FOR UPDATE OF a
          SKIP LOCKED""").fetchall()
        for a in steps:
            conn.execute(
                "UPDATE communication_agreements SET reminded=now() WHERE id=%s", (a["id"],)
            )
            for person in (a["sender"], a["recipient"]):
                notice(conn, person, a["room"], "agreement_reminder")
