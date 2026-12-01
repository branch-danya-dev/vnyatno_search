from app.api.errors import ApiError
from app.discovery.repository import snapshot
from app.discovery.search import OFFER_FIELDS, RESUME_FIELDS
from app.favorites.models import check_mode
from app.team.repository import transaction
from app.trust.metrics import offer_cards

COLUMNS = {
    "external": "external_id",
    "offer": "offer_id",
    "resume": "resume_id",
    "portfolio_case": "case_id",
}
SCOPE = "owner_id=%s AND mode=%s AND entity_type=%s AND target_id=%s"


def visible_target(conn, kind, tid):
    if kind == "external":
        locked = conn.execute(
            "SELECT id FROM external_vacancies WHERE id=%s FOR SHARE", (tid,)
        ).fetchone()
        public = "SELECT id FROM available_external WHERE id=%s"
    elif kind == "offer":
        locked = conn.execute(
            "SELECT o.id FROM offers o JOIN teams t ON t.id=o.team_id WHERE o.id=%s FOR SHARE OF t",
            (tid,),
        ).fetchone()
        if locked:
            locked = conn.execute("SELECT id FROM offers WHERE id=%s FOR SHARE", (tid,)).fetchone()
        public = "SELECT id FROM active_offers WHERE id=%s"
    elif kind == "resume":
        locked = conn.execute("SELECT id FROM resumes WHERE id=%s FOR SHARE", (tid,)).fetchone()
        public = "SELECT id FROM published_resumes WHERE id=%s"
    else:
        locked = conn.execute(
            "SELECT id FROM portfolio_cases WHERE id=%s FOR SHARE", (tid,)
        ).fetchone()
        public = "SELECT id FROM trust_public_cases WHERE id=%s"
    if not locked or not conn.execute(public, (tid,)).fetchone():
        raise ApiError(404, "favorite_unavailable", "Материал больше недоступен.")


def change(owner, mode, kind, tid, save):
    check_mode(mode, kind)
    with transaction() as conn:
        key = (owner, mode, kind, tid)
        conn.execute(
            "SELECT pg_advisory_xact_lock(904,hashtext(%s))", (f"{owner}/{mode}/{kind}/{tid}",)
        )
        if save:
            visible_target(conn, kind, tid)
            conn.execute(
                "INSERT INTO favorites(owner_id,mode," + COLUMNS[kind] + ") VALUES(%s,%s,%s) "
                "ON CONFLICT(owner_id,mode,entity_type,target_id) DO NOTHING",
                (owner, mode, tid),
            )
        else:
            conn.execute("DELETE FROM favorites WHERE " + SCOPE, key)
        return {"saved": save}


def remove_entry(owner, mode, fid):
    with transaction() as conn:
        conn.execute(
            "WITH removed AS (DELETE FROM favorites WHERE owner_id=%s AND mode=%s AND id=%s "
            "RETURNING id,owner_id,mode,entity_type,target_id,saved_at) "
            "INSERT INTO favorite_undo(id,owner_id,mode,kind,target,saved_at) SELECT * "
            "FROM removed "
            "ON CONFLICT(id) DO UPDATE SET until_at=excluded.until_at",
            (owner, mode, fid),
        )


def undo(owner, mode, fid):
    with transaction() as conn:
        row = conn.execute(
            "DELETE FROM favorite_undo WHERE owner_id=%s AND mode=%s AND id=%s AND "
            "until_at>now() RETURNING *",
            (owner, mode, fid),
        ).fetchone()
        if not row:
            raise ApiError(409, "undo_expired", "Время отмены истекло.")
        table = {
            "resume": "resumes",
            "offer": "offers",
            "portfolio_case": "portfolio_cases",
            "external": "external_vacancies",
        }[row["kind"]]
        conn.execute(
            "INSERT INTO favorites(id,owner_id,mode,saved_at,"
            + COLUMNS[row["kind"]]
            + ") SELECT %s,%s,%s,%s,id FROM "
            + table
            + " WHERE id=%s ON CONFLICT DO NOTHING",
            (fid, owner, mode, row["saved_at"], row["target"]),
        )


def states(owner, mode, targets):
    for t in targets:
        check_mode(mode, t.kind)
    if not targets:
        return {"items": []}
    with snapshot() as conn:
        rows = conn.execute(
            "SELECT entity_type,target_id FROM favorites WHERE owner_id=%s AND mode=%s "
            "AND (entity_type,target_id) IN (SELECT * FROM unnest(%s::text[],%s::uuid[]))",
            (owner, mode, [t.kind for t in targets], [t.id for t in targets]),
        ).fetchall()
        found = {(r["entity_type"], r["target_id"]) for r in rows}
        return {
            "items": [
                {"kind": t.kind, "id": t.id, "saved": (t.kind, t.id) in found} for t in targets
            ]
        }


def page_cards(conn, rows, owner):
    ids = {kind: [] for kind in COLUMNS}
    for r in rows:
        ids[r["entity_type"]].append(r["target_id"])
    # Only hydrate the bounded page, always through the current public projection.
    cards = {}
    if ids["external"]:
        for r in conn.execute(
            "SELECT e.id,e.employer AS team_name,e.source AS external_source,s.name AS source_name,"
            "e.published_at,e.fields,e.valid_until AS expires_at FROM available_external e "
            "JOIN vacancy_sources s ON s.code=e.source WHERE e.id=ANY(%s)",
            (ids["external"],),
        ):
            fields = r.pop("fields")
            cards["external", r["id"]] = (
                r | fields | {"kind": "job", "payments": [], "assignment": {}, "step_count": 0}
            )
    if ids["offer"]:
        offers = conn.execute(
            "SELECT " + OFFER_FIELDS + ",expires_at,EXISTS(SELECT 1 FROM teams t WHERE "
            "t.id=a.team_id AND t.owner_id<>%s) AS can_apply FROM active_offers a WHERE id=ANY(%s)",
            (owner, ids["offer"]),
        ).fetchall()
        for r in offer_cards(conn, offers):
            cards["offer", r["id"]] = r
    if ids["resume"]:
        for r in conn.execute(
            "SELECT " + RESUME_FIELDS + " FROM published_resumes WHERE id=ANY(%s)", (ids["resume"],)
        ):
            cards["resume", r["id"]] = r
    if ids["portfolio_case"]:
        for r in conn.execute(
            "SELECT id,status,revision,published_at,updated_at,card,owner_id=%s AS own "
            "FROM trust_public_cases WHERE id=ANY(%s)",
            (owner, ids["portfolio_case"]),
        ):
            cards["portfolio_case", r["id"]] = r
    return [
        {
            "id": r["id"],
            "kind": r["entity_type"],
            "saved_at": r["saved_at"],
            "item": cards.get((r["entity_type"], r["target_id"])),
        }
        for r in rows
    ]


def listing(owner, mode, q):
    check_mode(mode, q.category)
    args = dict(
        owner=owner,
        mode=mode,
        category=q.category,
        q=q.q,
        size=q.size,
        offset=(q.page - 1) * q.size,
    )
    joins = []
    clauses = ["f.owner_id=%(owner)s", "f.mode=%(mode)s"]
    if q.category in ("job", "project"):
        # Offer kind is fixed by M5; a hidden card needs no private fields to stay in its tab.
        joins.append("LEFT JOIN offers kind_source ON kind_source.id=f.offer_id")
        clauses.append(
            "(kind_source.kind=%(category)s OR (f.external_id IS NOT NULL AND %(category)s='job'))"
        )
    elif q.category != "all":
        clauses.append("f.entity_type=%(category)s")
    if q.q:
        joins.extend(
            [
                "LEFT JOIN active_offers o ON o.id=f.offer_id",
                "LEFT JOIN available_external e ON e.id=f.external_id",
                "LEFT JOIN published_resumes r ON r.id=f.resume_id",
                "LEFT JOIN trust_public_cases c ON c.id=f.case_id",
            ]
        )
        clauses.append("""((o.search_doc || o.team_doc) @@ discovery_query(%(q)s)
            OR e.search_doc @@ discovery_query(%(q)s)
            OR (r.search_doc || discovery_vector(concat_ws(' ',r.data->>'first_name',
                r.data->>'last_name'))) @@ discovery_query(%(q)s)
            OR CASE WHEN c.status='published' THEN discovery_vector(c.search_text)
                @@ discovery_query(%(q)s) ELSE false END)""")
    scope = " FROM favorites f " + " ".join(joins) + " WHERE " + " AND ".join(clauses)
    order = "DESC" if q.sort == "new" else "ASC"
    with snapshot() as conn:
        summary = conn.execute("SELECT count(*) AS n, now() AS as_of" + scope, args).fetchone()
        rows = conn.execute(
            "SELECT f.id,f.entity_type,f.target_id,f.saved_at"
            + scope
            + f" ORDER BY f.saved_at {order},f.id {order} LIMIT %(size)s OFFSET %(offset)s",
            args,
        ).fetchall()
        return dict(
            total=summary["n"],
            as_of=summary["as_of"],
            page=q.page,
            size=q.size,
            items=page_cards(conn, rows, owner),
        )
