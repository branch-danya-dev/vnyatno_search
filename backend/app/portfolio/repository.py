from psycopg.types.json import Jsonb

from app.api.errors import ApiError
from app.db.creation import advance
from app.discovery.repository import snapshot
from app.interaction.repository import authorized
from app.portfolio.models import (
    MAX_DOCUMENT_CHARS,
    CaseData,
    Gallery,
    Measure,
    Movie,
    Picture,
    Stage,
    indexable,
    publishable,
)
from app.team.repository import BUMP, TRANSITIONS, transaction
from app.trust.guards import allow


def missing():
    return ApiError(404, "case_unavailable", "Кейс или материал недоступен.")


def conflict():
    return ApiError(
        409, "portfolio_changed", "Данные изменились. Откройте свежую версию перед сохранением."
    )


def card(data):
    nodes = list(data.nodes())
    cover = data.cover or next((a for a, mime in data.sources() if mime == "image/jpeg"), None)
    metric = next((b for b in nodes if isinstance(b, Measure)), None)
    return dict(
        author=data.author,
        title=data.title,
        summary=data.summary,
        direction=data.direction,
        skills=data.skills,
        work_state=data.work_state,
        cover=str(cover) if cover else None,
        stages=sum(isinstance(b, Stage) for b in nodes),
        visual=any(isinstance(b, (Picture, Gallery, Movie)) for b in nodes) or bool(cover),
        metric=metric.model_dump(mode="json") if metric else None,
    )


def owned(conn, owner, cid, version=None):
    row = conn.execute(
        "SELECT id,status,revision,data,published_at,updated_at FROM portfolio_cases "
        "WHERE id=%s AND owner_id=%s" + (" FOR UPDATE" if version is not None else ""),
        (cid, owner),
    ).fetchone()
    if not row:
        raise missing()
    if version is not None and row["revision"] != version:
        raise conflict()
    return row


def editable(row):
    if row["status"] == "archived":
        raise ApiError(409, "case_archived", "Сначала восстановите кейс из архива.")


def detail(conn, owner, cid, private):
    progress = (
        "coalesce((SELECT s.step FROM case_creation s WHERE s.record_id=portfolio_cases.id),0) "
        "AS creation_step,"
        if private
        else ""
    )
    row = conn.execute(
        "SELECT "
        + progress
        + "id,revision,status,data,published_at,updated_at,owner_id=%s AS own "
        "FROM portfolio_cases WHERE id=%s AND "
        + ("owner_id=%s" if private else "id IN (SELECT id FROM trust_public_cases)"),
        (owner, cid, owner) if private else (owner, cid),
    ).fetchone()
    if not row:
        raise missing()
    if private:
        row["attached"] = conn.execute(
            "SELECT count(*) AS n FROM resume_cases l JOIN resumes r ON r.id=l.resume_id "
            "WHERE l.case_id=%s AND r.telegram_id=%s AND r.listed",
            (cid, owner),
        ).fetchone()["n"]
    row["assets"] = conn.execute(
        "SELECT id,mime,size,in_use FROM portfolio_assets WHERE case_id=%s "
        + ("" if private else "AND in_use ")
        + "ORDER BY created_at,id",
        (cid,),
    ).fetchall()
    row["resumes"] = conn.execute(
        "SELECT r.id,r.data->>'position' AS title FROM resumes r "
        "JOIN portfolio_cases c ON r.telegram_id=c.owner_id WHERE c.id=%s "
        "AND r.id IN (SELECT id FROM published_resumes) ORDER BY r.published_at DESC,r.id",
        (cid,),
    ).fetchall()
    return row


def get(owner, cid, private=False):
    with snapshot() as conn:
        return detail(conn, owner, cid, private)


def create(owner):
    with transaction() as conn:
        name = conn.execute(
            "SELECT display_name FROM participant_accounts WHERE telegram_id=%s", (owner,)
        ).fetchone()
        data = CaseData(author=name["display_name"] or "")
        cid = conn.execute(
            "INSERT INTO portfolio_cases(owner_id,data,card) VALUES(%s,%s,%s) RETURNING id",
            (owner, Jsonb(data.model_dump(mode="json")), Jsonb(card(data))),
        ).fetchone()["id"]
        conn.execute("INSERT INTO case_creation VALUES (%s,1)", (cid,))
        return detail(conn, owner, cid, True)


def save(owner, cid, version, data, step=None):
    refs = data.sources()
    with transaction() as conn:
        row = owned(conn, owner, cid, version)
        editable(row)
        indexable(data)
        if row["status"] == "published" or step == 0:
            publishable(data)
        advance(conn, "case_creation", cid, step)
        assets = conn.execute(
            "SELECT id,mime FROM portfolio_assets WHERE case_id=%s", (cid,)
        ).fetchall()
        allowed = {(a["id"], a["mime"]) for a in assets}
        if not set(refs) <= allowed:
            raise ApiError(422, "invalid_media", "Выберите материал этого кейса подходящего типа.")
        ids = [a for a, _ in refs]
        conn.execute(
            "DELETE FROM portfolio_assets WHERE case_id=%s AND in_use AND NOT(id=ANY(%s::uuid[]))",
            (cid, ids),
        )
        conn.execute(
            "UPDATE portfolio_assets SET in_use=true WHERE case_id=%s AND id=ANY(%s::uuid[])",
            (cid, ids),
        )
        conn.execute(
            "UPDATE portfolio_cases SET data=%s,card=%s,search_text=%s," + BUMP + " WHERE id=%s",
            (Jsonb(data.model_dump(mode="json")), Jsonb(card(data)), data.document(), cid),
        )
        return detail(conn, owner, cid, True)


def act(owner, cid, version, action, confirmed):
    with transaction() as conn:
        row = owned(conn, owner, cid, version)
        target = TRANSITIONS.get((row["status"], action))
        if not target:
            raise conflict()
        if target == "published":
            allow(conn, owner, "publication")
            if not confirmed:
                raise ApiError(
                    422, "confirm_publication", "Подтвердите публикацию под указанным именем."
                )
            publishable(CaseData.model_validate(row["data"]))
            advance(conn, "case_creation", cid, 0)
        conn.execute(
            "UPDATE portfolio_cases SET status=%s,published_at=CASE WHEN %s THEN now() END,"
            + BUMP
            + " WHERE id=%s",
            (target, target == "published", cid),
        )
        return detail(conn, owner, cid, True)


def remove(owner, cid, version, confirm):
    with transaction() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(803,hashtext(%s))", (str(owner),))
        owned(conn, owner, cid, version)
        if not confirm:
            raise ApiError(422, "confirm_delete", "Подтвердите удаление кейса.")
        # Invalidate editors that selected this case before its deletion.
        conn.execute(
            "UPDATE resume_portfolio_state SET revision=revision+1 WHERE resume_id IN "
            "(SELECT resume_id FROM resume_cases WHERE case_id=%s)",
            (cid,),
        )
        conn.execute("DELETE FROM portfolio_cases WHERE id=%s", (cid,))


def links(owner, rid, body=None):
    with transaction() as conn:
        if body:
            conn.execute("SELECT pg_advisory_xact_lock(803,hashtext(%s))", (str(owner),))
        else:
            conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        row = conn.execute(
            "SELECT id FROM resumes WHERE id=%s AND telegram_id=%s AND listed"
            + (" FOR UPDATE" if body else ""),
            (rid, owner),
        ).fetchone()
        if not row:
            raise missing()
        state = conn.execute(
            "SELECT revision FROM resume_portfolio_state WHERE resume_id=%s", (rid,)
        ).fetchone()
        version = state["revision"] if state else 1
        if body:
            if body.version != version:
                raise conflict()
            found = conn.execute(
                "SELECT id FROM portfolio_cases WHERE owner_id=%s AND id=ANY(%s::uuid[]) "
                "ORDER BY id FOR KEY SHARE",
                (owner, body.ids),
            ).fetchall()
            if len(found) != len(body.ids):
                raise missing()
            conn.execute("DELETE FROM resume_cases WHERE resume_id=%s", (rid,))
            with conn.cursor() as cur:
                cur.executemany(
                    "INSERT INTO resume_cases(owner_id,resume_id,case_id,position) "
                    "VALUES(%s,%s,%s,%s)",
                    [(owner, rid, cid, i) for i, cid in enumerate(body.ids)],
                )
            conn.execute(
                "INSERT INTO resume_portfolio_state VALUES(%s,%s) ON CONFLICT(resume_id) "
                "DO UPDATE SET revision=EXCLUDED.revision",
                (rid, version + 1),
            )
            version += 1
        items = conn.execute(
            "SELECT c.id,c.data->>'title' AS title,c.status FROM resume_cases l JOIN "
            "portfolio_cases c ON c.id=l.case_id WHERE l.resume_id=%s ORDER BY l.position",
            (rid,),
        ).fetchall()
        return dict(version=version, items=items)


def listing(owner, q, scope="public", key=None):
    with snapshot() as conn:
        args = {"owner": owner, "size": q.size, "offset": (q.page - 1) * q.size}
        joins = ""
        where = [
            "c.owner_id=%(owner)s"
            if scope == "mine"
            else "c.id IN (SELECT id FROM trust_public_cases)"
        ]
        if scope in ("public", "author"):
            where.append("'p:'||c.owner_id NOT IN (SELECT scope FROM communication_unavailable)")
        ordering = []
        if scope == "author":
            author = conn.execute(
                "SELECT owner_id FROM trust_public_cases WHERE id=%s", (key,)
            ).fetchone()
            if not author:
                raise missing()
            args["author"] = author["owner_id"]
            where.append("c.owner_id=%(author)s")
        if scope in ("resume", "interaction"):
            if scope == "interaction":
                interaction = authorized(conn, owner, key)
                rid = interaction["resume_id"]
                candidate = interaction["candidate_id"]
            else:
                r = conn.execute(
                    "SELECT telegram_id FROM resumes WHERE id=%s AND id IN (SELECT id FROM "
                    "published_resumes)",
                    (key,),
                ).fetchone()
                if not r:
                    raise missing()
                candidate, rid = r["telegram_id"], key
            where.append("c.owner_id=%(candidate)s")
            args.update(candidate=candidate, rid=rid)
            joins = " LEFT JOIN resume_cases l ON l.resume_id=%(rid)s AND l.case_id=c.id"
            ordering.append("l.position ASC NULLS LAST")
        if q.q.strip():
            args["q"] = q.q
            match = "discovery_vector(c.search_text) @@ discovery_query(%(q)s)"
            if scope == "mine":
                # Drafts saved before the document limit may exceed tsvector capacity.
                # Match all prefixes without truncating those drafts or their search text.
                args["document_limit"] = MAX_DOCUMENT_CHARS
                match = (
                    "CASE WHEN char_length(c.search_text)>%(document_limit)s THEN "
                    "cardinality(discovery_words(%(q)s))>0 AND NOT EXISTS ("
                    "SELECT 1 FROM unnest(discovery_words(%(q)s)) AS term WHERE NOT EXISTS ("
                    "SELECT 1 FROM unnest(discovery_words(c.search_text)) AS token "
                    "WHERE starts_with(token,term))) ELSE " + match + " END"
                )
            where.append("(" + match + ")")
            if q.sort == "relevance":
                ordering.append(
                    "(2*(discovery_vector(c.card->>'title') @@ discovery_query(%(q)s))::int + "
                    "(discovery_vector(c.card->>'skills') @@ discovery_query(%(q)s))::int) DESC"
                )
        for field, value in (("direction", q.direction), ("skills", q.skill)):
            if value:
                args[field] = value
                where.append(f"discovery_words(c.card->>'{field}') @> discovery_words(%({field})s)")
        if q.state:
            args["state"] = q.state
            where.append("c.data->>'work_state'=%(state)s")
        if q.visual is not None:
            args["visual"] = q.visual
            where.append("(c.card->>'visual')::boolean=%(visual)s")
        for name, value, op in (("since", q.since, ">="), ("until", q.until, "<")):
            if value:
                args[name] = value
                where.append(
                    f"c.published_at {op} (%({name})s::date" + (" + 1)" if name == "until" else ")")
                )
        if q.source:
            source = conn.execute(
                "SELECT data FROM resumes WHERE id=%s AND telegram_id=%s AND listed "
                "AND status IN ('published','draft')",
                (q.source, owner),
            ).fetchone()
            if not source:
                raise missing()
            d = source["data"]
            args["interests"] = " ".join(
                [d.get("position", ""), d.get("specialization", ""), *d.get("skills", [])]
            )
            if args["interests"].strip() and q.sort == "relevance":
                ordering.append(
                    "(SELECT count(DISTINCT term) FROM unnest(discovery_words(%(interests)s)) "
                    "AS term WHERE term=ANY(discovery_words(c.search_text))) DESC"
                )
        ordering.extend(
            ["c.updated_at DESC" if scope == "mine" else "c.published_at DESC", "c.id DESC"]
        )
        tail = " FROM portfolio_cases c" + joins + " WHERE " + " AND ".join(where)
        total = conn.execute("SELECT count(*) AS n" + tail, args).fetchone()["n"]
        items = conn.execute(
            "SELECT c.id,c.status,c.revision,c.published_at,c.updated_at,c.card,"
            "c.owner_id=%(owner)s AS own"
            + (
                ",c.data->>'role' AS role,c.data->>'period' AS period,"
                "(SELECT count(*) FROM resume_cases l JOIN resumes r ON r.id=l.resume_id "
                "WHERE l.case_id=c.id AND r.telegram_id=c.owner_id AND r.listed) AS attached"
                if scope == "mine"
                else ""
            )
            + tail
            + " ORDER BY "
            + ",".join(ordering)
            + " LIMIT %(size)s OFFSET %(offset)s",
            args,
        ).fetchall()
        return dict(items=items, total=total, page=q.page, size=q.size)
