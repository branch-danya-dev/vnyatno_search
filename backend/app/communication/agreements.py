from app.communication import capacity as cap
from app.communication import context
from app.communication.rooms import append, notice
from app.team.repository import transaction
from app.trust.guards import allow


def change(owner, rid, b, aid=None):
    with transaction() as conn:
        r = context.party(conn, owner, rid, True)
        peer = context.other(r, owner)
        if r["state"] != "active" or cap.blocked(conn, owner, peer):
            raise cap.conflict()
        allow(
            conn,
            owner,
            "participation",
            r["sender_team"] if owner == r["sender"] else r["recipient_team"],
        )
        if not aid:
            if not b.title or not b.due or b.due <= r["at"]:
                raise cap.conflict("Укажите название и будущий срок.")
            aid = conn.execute(
                "INSERT INTO communication_agreements(room,title,description,responsible,"
                "proposed_by,due,state) VALUES(%s,%s,%s,%s,%s,%s,'proposed') RETURNING id",
                (
                    rid,
                    b.title,
                    b.description,
                    owner if b.responsible == "me" else peer,
                    owner,
                    b.due,
                ),
            ).fetchone()["id"]
            action = "proposed"
        else:
            a = conn.execute(
                "SELECT * FROM communication_agreements WHERE room=%s AND id=%s FOR UPDATE",
                (rid, aid),
            ).fetchone()
            if not a:
                raise cap.missing()
            if a["revision"] != b.revision or a["state"] in ("done", "cancelled"):
                raise cap.conflict()
            action = b.action
            if action == "reschedule" and b.due and b.due > r["at"]:
                conn.execute(
                    "UPDATE communication_agreements SET change_due=%s,change_by=%s WHERE id=%s",
                    (b.due, owner, aid),
                )
            elif (
                action == "confirm"
                and (a["change_by"] or a["proposed_by"]) != owner
                and (a["state"] == "proposed" or a["change_due"])
            ):
                conn.execute(
                    "UPDATE communication_agreements SET state='confirmed',confirmed=now(),"
                    "due=coalesce(change_due,due),change_due=NULL,change_by=NULL,"
                    "reminded=NULL WHERE id=%s",
                    (aid,),
                )
            elif action == "done" and a["state"] == "confirmed" and a["responsible"] == owner:
                conn.execute(
                    "UPDATE communication_agreements SET state='done',completed=now() WHERE id=%s",
                    (aid,),
                )
            elif action == "cancel":
                conn.execute(
                    "UPDATE communication_agreements SET state='cancelled' WHERE id=%s", (aid,)
                )
            else:
                raise cap.conflict()
            conn.execute(
                "UPDATE communication_agreements SET revision=revision+1 WHERE id=%s", (aid,)
            )
        append(conn, rid, "agreement_" + action)
        notice(conn, peer, rid, "agreement_" + action)
        return {"id": aid}
