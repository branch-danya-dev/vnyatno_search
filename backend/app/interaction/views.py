from app.interaction.models import ACTIVE, actions
from app.interaction.repository import authorized, missing, offer_version
from app.team.repository import transaction

JOINS = """ FROM interactions i JOIN teams t ON i.team_id=t.id JOIN offers o ON o.id=i.offer_id
 LEFT JOIN resumes r ON r.id=i.resume_id AND r.id IN (SELECT id FROM published_resumes)
 AND i.status='pending' AND i.direction='invitation' """
FIELDS = """i.id,i.direction,i.offer_id,i.resume_id,i.team_id,i.status,i.version,i.message,
 i.created_at,i.updated_at,i.due_at,i.first_response_at,i.ended_at,i.candidate_confirmed,
 i.employer_confirmed,i.offer_snapshot->>'team_name' AS team_name,
 i.offer_snapshot#>>'{data,title}' AS title,i.offer_snapshot#>'{data,salary}' AS salary,
 i.offer_snapshot#>'{data,payments}' AS payments,i.offer_snapshot#>>'{data,kind}' AS kind,
 i.offer_snapshot#>>'{data,reply_time}' AS reply_time,
 coalesce(i.first_response_at,i.ended_at,clock_timestamp())>i.due_at AS overdue,
 CASE WHEN o.status='published' AND o.expires_at<=clock_timestamp() THEN 'expired'
      WHEN o.status='published' AND NOT EXISTS(SELECT 1 FROM active_offers a WHERE
        a.id=o.id) THEN 'paused'
      ELSE o.status END AS offer_status,
 (SELECT count(*) FROM interaction_events e WHERE e.interaction_id=i.id AND e.actor<>%(side)s
  AND e.seen_at IS NULL) AS unread """
CANDIDATE = "coalesce(i.resume_snapshot->'data',r.data)"
FIELDS += "".join(
    ", " + CANDIDATE + "->'" + key + "' AS " + key
    for key in (
        "first_name",
        "last_name",
        "salary_period",
        "currency",
        "tax",
        "skills",
        "no_experience",
    )
)
FIELDS += ", " + CANDIDATE + "->'salary' AS expected_salary"
FIELDS += ", coalesce(i.resume_snapshot#>>'{data,position}',i.resume_title) AS position"
FIELDS += """,coalesce((i.resume_snapshot->>'experience_months')::int,
 CASE WHEN r.id IS NOT NULL THEN discovery_experience(r.data,current_date) END)
 AS experience_months"""
BUCKETS = {
    "all": "TRUE",
    "applications": "i.direction='application' AND i.status IN ('pending','reviewing')",
    "invitations": "i.direction='invitation' AND i.status='pending'",
    "new": "i.direction='application' AND i.status='pending'",
    "reviewing": "i.status='reviewing'",
    "discussion": "i.status='discussion'",
    "history": "i.ended_at IS NOT NULL",
}


def list_rows(owner, bucket, page, size, tid=None, oid=None):
    side = "employer" if tid else "candidate"
    scope = (
        "t.owner_id=%(owner)s AND i.team_id=%(tid)s AND i.offer_id=%(oid)s"
        if tid
        else "i.candidate_id=%(owner)s"
    )
    where = " WHERE " + scope + " AND " + BUCKETS[bucket]
    args = dict(owner=owner, tid=tid, oid=oid, side=side, size=size, offset=(page - 1) * size)
    with transaction() as conn:
        conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        if (
            tid
            and not conn.execute(
                "SELECT o.id FROM offers o JOIN teams t ON t.id=o.team_id WHERE o.id=%s "
                "AND t.id=%s AND t.owner_id=%s",
                (oid, tid, owner),
            ).fetchone()
        ):
            raise missing()
        total = conn.execute("SELECT count(*) AS n" + JOINS + where, args).fetchone()["n"]
        rows = conn.execute(
            "SELECT "
            + FIELDS
            + JOINS
            + where
            + " ORDER BY i.updated_at DESC,i.id DESC LIMIT %(size)s OFFSET %(offset)s",
            args,
        ).fetchall()
        for row in rows:
            row["actions"] = actions(row, side)
        return {"items": rows, "page": page, "size": size, "total": total}


def detail(owner, iid):
    with transaction() as conn:
        conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        row = authorized(conn, owner, iid)
        side = row["side"]
        item = conn.execute(
            "SELECT " + FIELDS + JOINS + " WHERE i.id=%(iid)s", dict(side=side, iid=iid)
        ).fetchone()
        current = conn.execute(
            "SELECT o.*,t.data->>'name' AS team_name FROM active_offers a JOIN offers o "
            "ON o.id=a.id "
            "JOIN teams t ON t.id=o.team_id WHERE o.id=%s",
            (row["offer_id"],),
        ).fetchone()
        latest = offer_version(current) if current else None
        original = row["offer_snapshot"]
        changed = latest and (
            latest["data"] != original["data"] or latest["team_name"] != original["team_name"]
        )
        visible_resume = (
            row["resume_snapshot"] if row["status"] in ACTIVE or side == "candidate" else None
        )
        public = conn.execute(
            "SELECT id FROM published_resumes WHERE id=%s", (row["resume_id"],)
        ).fetchone()
        contacts = []
        if row["status"] == "discussion":
            contacts = conn.execute(
                "SELECT side,username FROM interaction_contacts WHERE interaction_id=%s "
                "ORDER BY side",
                (iid,),
            ).fetchall()
        history = conn.execute(
            "SELECT id,actor,kind,status,note,created_at FROM interaction_events WHERE "
            "interaction_id=%s ORDER BY id",
            (iid,),
        ).fetchall()
        return item | dict(
            side=side,
            actions=actions(row, side),
            original=original,
            current=latest if changed else None,
            resume=visible_resume,
            public_resume=bool(public),
            contacts=contacts,
            history=history,
        )


def seen(owner, iid, through):
    with transaction() as conn:
        row = authorized(conn, owner, iid)
        conn.execute(
            "UPDATE interaction_events SET seen_at=clock_timestamp() WHERE interaction_id=%s "
            "AND actor<>%s AND id<=%s AND seen_at IS NULL",
            (iid, row["side"], through),
        )
        return {"ok": True}


def counters(owner, tid=None):
    with transaction() as conn:
        if not tid:
            n = conn.execute(
                "SELECT count(*) AS n FROM interaction_events e JOIN interactions i "
                "ON i.id=e.interaction_id WHERE i.candidate_id=%s AND e.actor='employer' "
                "AND e.seen_at IS NULL",
                (owner,),
            ).fetchone()["n"]
            return {"unread": n}
        if not conn.execute(
            "SELECT id FROM teams WHERE id=%s AND owner_id=%s", (tid, owner)
        ).fetchone():
            raise missing()
        rows = conn.execute(
            """SELECT offer_id,
         count(*) FILTER(WHERE direction='application' AND status='pending') AS new,
         count(*) FILTER(WHERE status='reviewing') AS reviewing,
         count(*) FILTER(WHERE status='discussion') AS discussion,
         count(*) FILTER(WHERE direction='invitation') AS invitations,
         sum((SELECT count(*) FROM interaction_events e WHERE e.interaction_id=i.id
              AND e.actor='candidate' AND e.seen_at IS NULL))::bigint AS unread
         FROM interactions i WHERE team_id=%s GROUP BY offer_id""",
            (tid,),
        ).fetchall()
        return {"items": rows, "unread": sum(r["unread"] for r in rows)}
