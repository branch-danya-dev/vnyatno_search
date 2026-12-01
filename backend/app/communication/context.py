from app.communication.capacity import missing

# Availability is checked again for each read. History carries a type and ID, never a
# private snapshot.
SOURCES = {
    "offer": (
        "active_offers a JOIN teams t ON t.id=a.team_id",
        "a.id",
        "t.owner_id",
        "t.id",
        "a.fields->>'title'",
        "concat_ws(' · ',a.team_name,a.fields->>'work_format')",
    ),
    "resume": (
        "published_resumes p JOIN resumes r ON r.id=p.id",
        "p.id",
        "r.telegram_id",
        "NULL::uuid",
        "p.data->>'position'",
        "p.data->>'city'",
    ),
    "case": (
        "trust_public_cases c",
        "c.id",
        "c.owner_id",
        "NULL::uuid",
        "c.data->>'title'",
        "c.data->>'direction'",
    ),
    "team": (
        "trust_public_teams t",
        "t.id",
        "t.owner_id",
        "t.id",
        "t.data->>'name'",
        "t.data->>'direction'",
    ),
}
PATHS = {"offer": "offers", "resume": "resumes", "team": "teams", "case": "portfolio"}


def lookup(conn, kind, target):
    table, pk, owner, team, title, summary = SOURCES[kind]
    return conn.execute(
        f"SELECT {owner} AS owner,{team} AS team,{title} AS title,{summary} AS summary FROM "
        f"{table} WHERE {pk}=%s",
        (target,),
    ).fetchone()


def public(conn, kind, target):
    r = lookup(conn, kind, target)
    return (
        {
            "kind": kind,
            "id": target,
            "title": r["title"],
            "summary": r["summary"],
            "path": f"/{PATHS[kind]}/{target}",
        }
        if r
        else dict(kind=kind, id=target, title="Материал недоступен", summary="", path=None)
    )


def party(conn, owner, room, lock=False):
    row = conn.execute(
        "SELECT c.*,w.m7_id,now() AS at FROM conversations c JOIN professional_work w USING(id) "
        "WHERE c.id=%s AND %s IN (c.sender,c.recipient) "
        "AND (c.sender_team IS NULL OR EXISTS(SELECT 1 FROM teams t WHERE t.id=c.sender_team "
        "AND t.owner_id=c.sender)) AND (c.recipient_team IS NULL OR EXISTS(SELECT 1 FROM teams t "
        "WHERE t.id=c.recipient_team AND t.owner_id=c.recipient)) "
        + ("FOR UPDATE OF c" if lock else ""),
        (room, owner),
    ).fetchone()
    if not row:
        raise missing()
    return row


def other(row, owner):
    return row["recipient"] if row["sender"] == owner else row["sender"]


def party_name(conn, owner, team=None):
    row = conn.execute(
        "SELECT a.display_name,t.data->>'name' AS team FROM participant_accounts a "
        "LEFT JOIN teams t ON t.id=%s AND t.owner_id=a.telegram_id WHERE a.telegram_id=%s",
        (team, owner),
    ).fetchone()
    return {"name": row["display_name"], "team": row["team"]}
