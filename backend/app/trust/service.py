from psycopg.errors import ForeignKeyViolation

from app.api.errors import ApiError
from app.communication.statistics import employer
from app.interaction.repository import authorized
from app.team.repository import transaction
from app.trust.guards import lock_owner
from app.trust.metrics import EMPTY, for_teams
from app.trust.models import Categories

SOURCES = {
    "offer": ("active_offers a JOIN teams t ON a.team_id=t.id", "a.id", "t.owner_id", "offer_id"),
    "team": ("trust_public_teams", "id", "owner_id", "team_id"),
    "resume": (
        "resumes r JOIN published_resumes p ON r.id=p.id",
        "r.id",
        "r.telegram_id",
        "resume_id",
    ),
    "portfolio_case": ("trust_public_cases", "id", "owner_id", "case_id"),
}
SUMMARY = "id,kind,target_kind,target,category,status,revision,scope,created_at,updated_at"
LIMIT = "id,kind,target_kind,target,reason,starts_at,ends_at,cancelled_at"
OPEN = {"submitted", "awaiting_information", "reviewing"}
TERMS = (
    "title",
    "kind",
    "salary",
    "payments",
    "steps",
    "assignment",
    "reply_time",
    "brief",
    "employment",
    "work_format",
)


def missing():
    return ApiError(404, "trust_unavailable", "Запись недоступна.")


def conflict():
    return ApiError(
        409, "trust_conflict", "Статус изменился или действие уже выполнено. Обновите страницу."
    )


def bad(message):
    return ApiError(422, "trust_input", message)


def role(conn, owner, protect=False):
    row = conn.execute(
        "SELECT role FROM trust_roles WHERE owner_id=%s" + (" FOR SHARE" if protect else ""),
        (owner,),
    ).fetchone()
    return row["role"] if row else "member"


def staff(conn, owner):
    if role(conn, owner, True) == "member":
        raise ApiError(403, "staff_only", "Доступ ограничен.")


def event(conn, owner, action, row=None, reason="", limit=None, role_subject=None):
    conn.execute(
        "INSERT INTO trust_events(actor,action,request_id,status,reason,limit_id,role_subject) "
        "VALUES(%s,%s,%s,%s,%s,%s,%s)",
        (
            owner,
            action,
            row["id"] if row else None,
            row["status"] if row else None,
            reason,
            limit,
            role_subject,
        ),
    )


def rules(owner, version=None):
    with transaction() as conn:
        r = conn.execute("SELECT * FROM trust_rules ORDER BY version DESC LIMIT 1").fetchone()
        if version is not None:
            if r["version"] != version:
                raise conflict()
            conn.execute(
                "INSERT INTO trust_acknowledgements VALUES(%s,%s,now()) ON CONFLICT DO NOTHING",
                (owner, version),
            )
        r["acknowledged"] = bool(
            conn.execute(
                "SELECT 1 FROM trust_acknowledgements WHERE owner_id=%s AND version>=%s LIMIT 1",
                (owner, r["acknowledgement"]),
            ).fetchone()
        )
        return r


def throttle(conn, owner, kind):
    lock_owner(conn, owner, exclusive=True)
    count = conn.execute(
        "SELECT count(*) AS day,count(*) FILTER(WHERE created_at>now()-interval '10 minutes') "
        "AS recent "
        "FROM trust_requests WHERE applicant=%s AND kind=%s AND created_at>now()-interval '1 day'",
        (owner, kind),
    ).fetchone()
    if count["day"] >= 20 or count["recent"] >= 5:
        raise ApiError(429, "trust_rate", "Лимит обращений достигнут. Попробуйте позже.")


def new(conn, owner, subject, kind, target_kind, target, category, text, refs):
    throttle(conn, owner, kind)
    columns = list(refs)
    try:
        row = conn.execute(
            "INSERT INTO trust_requests(applicant,subject,kind,target_kind,target,category,"
            + ",".join(columns)
            + ") "
            "VALUES("
            + ",".join(["%s"] * (6 + len(columns)))
            + ") ON CONFLICT DO NOTHING RETURNING "
            + SUMMARY,
            (owner, subject, kind, target_kind, target, category, *refs.values()),
        ).fetchone()
    except ForeignKeyViolation:
        raise missing() from None
    if not row:
        raise conflict()
    if text:
        conn.execute("INSERT INTO trust_messages(request_id,body) VALUES(%s,%s)", (row["id"], text))
    event(conn, owner, "submitted", row)
    return row


def report(owner, body):
    if body.category not in Categories[body.kind]:
        raise bad("Выберите причину для этого материала.")
    with transaction() as conn:
        refs = {}
        iid = body.interaction_id
        if body.kind in ("interaction", "participant"):
            if iid and iid != body.target:
                raise missing()
            iid = body.target
        interaction = authorized(conn, owner, iid) if iid else None
        if interaction:
            refs["interaction_id"] = iid
        if body.kind == "external":
            if (
                iid
                or not conn.execute(
                    "SELECT 1 FROM available_external WHERE id=%s", (body.target,)
                ).fetchone()
            ):
                raise missing()
            return new(
                conn,
                owner,
                None,
                "report",
                "external",
                body.target,
                body.category,
                body.description,
                {"external_id": body.target},
            )
        if body.kind in SOURCES:
            table, key, field, col = SOURCES[body.kind]
            source = conn.execute(
                f"SELECT {field} AS owner FROM {table} WHERE {key}=%s", (body.target,)
            ).fetchone()
            if not source:
                raise missing()
            subject = source["owner"]
            if interaction and (
                subject not in (interaction["candidate_id"], interaction["employer_id"])
                or (col in ("team_id", "resume_id", "offer_id") and interaction[col] != body.target)
            ):
                raise missing()
            if (
                interaction
                and col == "case_id"
                and not conn.execute(
                    "SELECT 1 FROM resume_cases WHERE case_id=%s AND resume_id=%s",
                    (body.target, interaction["resume_id"]),
                ).fetchone()
            ):
                raise missing()
            refs[col] = body.target
        else:
            subject = (
                interaction["employer_id"]
                if owner == interaction["candidate_id"]
                else interaction["candidate_id"]
            )
        if subject == owner:
            raise bad("Нельзя подать жалобу на собственный материал.")
        return new(
            conn,
            owner,
            subject,
            "report",
            body.kind,
            body.target,
            body.category,
            body.description,
            refs,
        )


def verification(owner, tid, evidence):
    with transaction() as conn:
        if not conn.execute(
            "SELECT id FROM teams WHERE id=%s AND owner_id=%s", (tid, owner)
        ).fetchone():
            raise missing()
        return new(
            conn,
            owner,
            owner,
            "verification",
            "team",
            tid,
            "verification",
            evidence,
            {"team_id": tid},
        )


def appeal(owner, lid, text):
    with transaction() as conn:
        row = conn.execute(
            "SELECT owner_id FROM trust_limits WHERE id=%s AND owner_id=%s AND cancelled_at IS "
            "NULL",
            (lid, owner),
        ).fetchone()
        if not row:
            raise missing()
        return new(
            conn,
            owner,
            owner,
            "appeal",
            "restriction",
            lid,
            "appeal",
            text,
            {"restriction_id": lid},
        )


def home(owner):
    with transaction() as conn:
        return {
            "role": role(conn, owner),
            "limits": conn.execute(
                "SELECT "
                + LIMIT
                + " FROM trust_active_limits WHERE owner_id=%s ORDER BY starts_at DESC",
                (owner,),
            ).fetchall(),
        }


def listing(owner, admin, kind=None, status=None, q="", page=1):
    with transaction() as conn:
        if admin:
            staff(conn, owner)
        where = (
            [
                "NOT EXISTS (SELECT 1 FROM trust_request_parties p WHERE "
                "p.request_id=trust_requests.id AND p.party=%(owner)s)"
            ]
            if admin
            else ["applicant=%(owner)s"]
        )
        if kind:
            where.append("kind=%(kind)s")
        if status:
            where.append("status=%(status)s")
        if q:
            where.append("(left(id::text,length(%(q)s))=%(q)s OR category=%(q)s)")
        clause = " FROM trust_requests WHERE " + (" AND ".join(where) or "true")
        args = dict(owner=owner, kind=kind, status=status, q=q, offset=(page - 1) * 25)
        rows = conn.execute(
            "SELECT "
            + SUMMARY
            + clause
            + " ORDER BY updated_at DESC,id LIMIT 26 OFFSET %(offset)s",
            args,
        ).fetchall()
        return {"items": rows[:25], "more": len(rows) > 25, "page": page}


def getrow(conn, rid, owner, admin, version=None):
    if admin:
        staff(conn, owner)
    row = conn.execute(
        "SELECT * FROM trust_requests WHERE id=%s "
        + ("" if admin else "AND applicant=%s ")
        + ("FOR UPDATE" if version is not None else ""),
        (rid,) if admin else (rid, owner),
    ).fetchone()
    if not row:
        raise missing()
    if admin:
        independent(conn, owner, rid)
    if version is not None and row["revision"] != version:
        raise conflict()
    return row


def independent(conn, owner, rid):
    if conn.execute(
        "SELECT 1 FROM trust_request_parties WHERE party=%s AND request_id=%s", (owner, rid)
    ).fetchone():
        raise ApiError(
            403, "trust_conflict_interest", "Это обращение должен рассмотреть другой модератор."
        )


def conditions(data):
    return {k: data[k] for k in TERMS if k in data}


def detail(owner, rid, admin):
    with transaction() as conn:
        row = getrow(conn, rid, owner, admin)
        result = {k: row[k] for k in SUMMARY.split(",")}
        result["messages"] = conn.execute(
            "SELECT body,created_at FROM trust_messages WHERE request_id=%s AND request_id "
            "NOT IN (SELECT id FROM trust_expired_private) ORDER BY id",
            (rid,),
        ).fetchall()
        result["history"] = conn.execute(
            "SELECT e.action,e.status,e.reason,e.occurred_at,CASE WHEN %s AND e.action NOT IN "
            "('submitted','clarified') THEN a.id END AS actor FROM trust_events e "
            "JOIN participant_accounts a ON a.telegram_id=e.actor WHERE e.request_id=%s "
            "ORDER BY e.id",
            (admin, rid),
        ).fetchall()
        if not admin:
            return result
        result["measures"] = conn.execute(
            "SELECT " + LIMIT + " FROM trust_limits WHERE request_id=%s ORDER BY starts_at", (rid,)
        ).fetchall()
        if row["interaction_id"]:
            i = conn.execute(
                "SELECT i.id,i.direction,i.offer_snapshot->'data' AS original,o.data AS current "
                "FROM interactions i JOIN offers o ON o.id=i.offer_id WHERE i.id=%s",
                (row["interaction_id"],),
            ).fetchone()
            result["evidence"] = {
                "original": conditions(i["original"]),
                "current": conditions(i["current"]),
                "events": conn.execute(
                    "SELECT kind,actor,status,created_at FROM interaction_events WHERE "
                    "interaction_id=%s ORDER BY id",
                    (i["id"],),
                ).fetchall(),
            }
        if row["kind"] == "appeal":
            result["restriction"] = conn.execute(
                "SELECT " + LIMIT + " FROM trust_limits WHERE id=%s", (row["restriction_id"],)
            ).fetchone()
        if row["kind"] == "verification":
            result["team"] = conn.execute(
                "SELECT kind,data->>'name' AS name FROM teams WHERE id=%s", (row["team_id"],)
            ).fetchone()
        if row["target_kind"] == "external":
            result["material"] = conn.execute(
                "SELECT fields->>'title' AS title,employer,source,url "
                "FROM external_vacancies WHERE id=%s",
                (row["target"],),
            ).fetchone()
        if row["kind"] == "report" and row["target_kind"] in SOURCES:
            # Evidence is scoped to the reported record.
            table, fields = {
                "offer": ("offers", TERMS),
                "team": ("teams", ("name", "description")),
                "resume": ("resumes", ("position", "specialization", "salary", "skills")),
                "portfolio_case": ("portfolio_cases", ("title", "summary", "direction")),
            }[row["target_kind"]]
            source = conn.execute(
                "SELECT data FROM " + table + " WHERE id=%s", (row["target"],)
            ).fetchone()
            result["material"] = (
                {k: source["data"][k] for k in fields if k in source["data"]} if source else None
            )
        return result


def update(conn, row, status):
    return conn.execute(
        "UPDATE trust_requests SET status=%s,revision=revision+1,updated_at=clock_timestamp() "
        "WHERE id=%s RETURNING " + SUMMARY,
        (status, row["id"]),
    ).fetchone()


def reply(owner, rid, text):
    with transaction() as conn:
        row = conn.execute(
            "SELECT * FROM trust_requests WHERE id=%s AND applicant=%s FOR UPDATE", (rid, owner)
        ).fetchone()
        if not row:
            raise missing()
        if row["status"] != "awaiting_information":
            raise conflict()
        conn.execute("INSERT INTO trust_messages(request_id,body) VALUES(%s,%s)", (rid, text))
        row = update(conn, row, "submitted")
        event(conn, owner, "clarified", row)
        return row


def decision(owner, rid, body):
    with transaction() as conn:
        admin_write(conn)
        row = getrow(conn, rid, owner, True, body.version)
        action = body.action
        allowed = {
            "report": {"confirmed", "rejected"},
            "verification": {"verified", "rejected"},
            "appeal": {"upheld", "overturned"},
        }[row["kind"]]
        permitted = (
            (row["status"] in OPEN and action in allowed | {"reviewing", "awaiting_information"})
            or (
                row["kind"] == "report"
                and row["status"] in ("confirmed", "rejected")
                and action == "closed"
            )
            or (row["status"] == "verified" and action == "revoked")
        )
        if not permitted or action == row["status"]:
            raise conflict()
        if action == "verified":
            team = conn.execute("SELECT kind FROM teams WHERE id=%s", (row["team_id"],)).fetchone()
            if not team:
                raise missing()
            if not body.scope or (body.scope == "organization" and team["kind"] != "organization"):
                raise bad("Укажите подтверждённый факт с учётом типа команды.")
            conn.execute("UPDATE trust_requests SET scope=%s WHERE id=%s", (body.scope, rid))
        elif body.scope:
            raise bad("Объём подтверждения указывается при верификации.")
        if action == "overturned":
            cancel_in(conn, owner, row["restriction_id"], body.reason, allow_cancelled=True)
        row = update(conn, row, action)
        event(conn, owner, action, row, body.reason)
        return row


def measure(owner, rid, body):
    with transaction() as conn:
        admin_write(conn)
        row = getrow(conn, rid, owner, True, body.version)
        if row["kind"] != "report" or row["status"] != "confirmed":
            raise conflict()
        if row["target_kind"] == "external" and body.kind != "hide":
            raise bad("Для внешней вакансии доступно только скрытие публикации.")
        if row["target_kind"] == "external":
            # Keep the listing identities and group consistent with concurrent source batches.
            conn.execute("SELECT code FROM vacancy_sources ORDER BY code FOR UPDATE").fetchall()
        if row["subject"] is not None:
            lock_owner(conn, row["subject"], exclusive=True)
        kind = body.kind
        target_kind, target = "account", None
        if kind in ("hide", "suspend_team"):
            target_kind, target = row["target_kind"], row["target"]
            if row["interaction_id"] and target_kind in ("participant", "interaction"):
                i = conn.execute(
                    "SELECT * FROM interactions WHERE id=%s", (row["interaction_id"],)
                ).fetchone()
                target_kind, target = (
                    (("team", i["team_id"]) if kind == "suspend_team" else ("offer", i["offer_id"]))
                    if i["employer_id"] == row["subject"]
                    else ("resume", i["resume_id"])
                )
            if kind == "suspend_team" and target_kind == "offer":
                team = conn.execute(
                    "SELECT team_id FROM offers WHERE id=%s AND team_id IN (SELECT id FROM "
                    "teams WHERE owner_id=%s)",
                    (target, row["subject"]),
                ).fetchone()
                if not team:
                    raise missing()
                target_kind, target = "team", team["team_id"]
            if target_kind not in {*SOURCES, "external"} or (
                kind == "suspend_team" and target_kind != "team"
            ):
                raise bad("Мера не относится к объекту обращения.")
        if (
            kind in ("publication", "applications", "invitations", "account") and not body.ends_at
        ) or (
            body.ends_at
            and (
                body.ends_at.tzinfo is None
                or not conn.execute(
                    "SELECT %s::timestamptz>clock_timestamp() AS future", (body.ends_at,)
                ).fetchone()["future"]
            )
        ):
            raise bad("Укажите дату окончания в будущем.")
        result = conn.execute(
            "INSERT INTO trust_limits(request_id,owner_id,moderator,kind,target_kind,target,"
            "reason,ends_at) VALUES(%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING "
            + LIMIT,
            (rid, row["subject"], owner, kind, target_kind, target, body.reason, body.ends_at),
        ).fetchone()
        if not result:
            raise conflict()
        row = update(conn, row, row["status"])
        if target_kind == "external":
            conn.execute(
                """INSERT INTO external_limit_listings
                SELECT %s,v.source,encode(sha256(convert_to(v.external_id,'UTF8')),'hex')
                FROM external_vacancies v WHERE v.group_key=(SELECT group_key FROM
external_vacancies WHERE id=%s)
                ON CONFLICT DO NOTHING""",
                (result["id"], target),
            )
            conn.execute(
                "INSERT INTO external_limit_groups SELECT %s,group_key FROM "
                "external_vacancies WHERE id=%s",
                (result["id"], target),
            )
        event(conn, owner, "measure", row, body.reason, result["id"])
        return result


def cancel_in(conn, owner, lid, reason, allow_cancelled=False):
    row = conn.execute("SELECT * FROM trust_limits WHERE id=%s FOR UPDATE", (lid,)).fetchone()
    if not row:
        raise missing()
    independent(conn, owner, row["request_id"])
    if row["cancelled_at"]:
        # A separate staff action may already have granted the requested relief.
        # Resolve the open appeal without duplicating or rewriting the cancellation.
        if allow_cancelled:
            return
        raise conflict()
    if row["owner_id"] is not None:
        lock_owner(conn, row["owner_id"], exclusive=True)
    conn.execute("UPDATE trust_limits SET cancelled_at=clock_timestamp() WHERE id=%s", (lid,))
    event(conn, owner, "cancelled", {"id": row["request_id"], "status": None}, reason, lid)


def cancel(owner, lid, reason):
    with transaction() as conn:
        admin_write(conn)
        staff(conn, owner)
        cancel_in(conn, owner, lid, reason)


def admin_write(conn):
    # Low-volume human decisions and role changes share a fixed lock order.
    conn.execute("SELECT pg_advisory_xact_lock(1010010)")


def assign(owner, account_id, value):
    with transaction() as conn:
        admin_write(conn)
        if role(conn, owner, True) != "admin":
            raise ApiError(403, "admin_only", "Требуются полномочия администратора.")
        row = conn.execute(
            "SELECT telegram_id FROM participant_accounts WHERE id=%s", (account_id,)
        ).fetchone()
        if not row:
            raise missing()
        target = row["telegram_id"]
        old = role(conn, target)
        if old == value:
            return {"role": value}
        if (
            old == "admin"
            and value != "admin"
            and conn.execute("SELECT count(*) AS n FROM trust_roles WHERE role='admin'").fetchone()[
                "n"
            ]
            <= 1
        ):
            raise conflict()
        if value == "member":
            conn.execute("DELETE FROM trust_roles WHERE owner_id=%s", (target,))
        else:
            conn.execute(
                "INSERT INTO trust_roles VALUES(%s,%s) ON CONFLICT(owner_id) "
                "DO UPDATE SET role=excluded.role",
                (target, value),
            )
        event(conn, owner, "role_" + value, role_subject=target)
        return {"role": value}


def ledger(owner, page, limits):
    with transaction() as conn:
        staff(conn, owner)
        query = (
            "SELECT " + LIMIT + ",request_id FROM trust_active_limits l WHERE NOT EXISTS (SELECT "
            "1 FROM trust_request_parties p WHERE p.request_id=l.request_id AND p.party=%s) "
            "ORDER BY starts_at DESC,id"
            if limits
            else "SELECT e.id,a.id AS actor,e.action,e.status,e.request_id, "
            "e.limit_id,e.occurred_at "
            "FROM trust_events e JOIN participant_accounts a ON a.telegram_id=e.actor "
            "WHERE e.action NOT IN ('submitted','clarified') AND NOT EXISTS (SELECT 1 FROM "
            "trust_request_parties p WHERE p.request_id=e.request_id AND p.party=%s) "
            "ORDER BY e.id DESC"
        )
        rows = conn.execute(query + " LIMIT 26 OFFSET %s", (owner, (page - 1) * 25)).fetchall()
        return dict(items=rows[:25], more=len(rows) > 25, page=page)


def team_info(owner, tid):
    with transaction() as conn:
        team = conn.execute(
            "SELECT owner_id=%s AS own FROM teams WHERE id=%s AND (owner_id=%s OR id IN (SELECT "
            "id FROM trust_public_teams))",
            (owner, tid, owner),
        ).fetchone()
        if not team:
            raise missing()
        verify = conn.execute(
            "SELECT id,status,scope,revision FROM trust_requests WHERE kind='verification' AND "
            "target=%s ORDER BY created_at DESC LIMIT 1",
            (tid,),
        ).fetchone()
        status = (verify or {}).get("status")
        public = (
            {"status": "verified", "scope": verify["scope"]}
            if status == "verified"
            else {"status": "unverified"}
        )
        if team["own"] and verify:
            public = {**verify, "status": "pending" if status in OPEN else status}
        limits = []
        if team["own"]:
            limits = conn.execute(
                "SELECT " + LIMIT + " FROM trust_active_limits WHERE owner_id=%s AND "
                "((target_kind='team' AND target=%s) OR (target_kind='offer' AND target IN "
                "(SELECT id FROM offers WHERE team_id=%s)) OR kind IN "
                "('account','publication','invitations')) "
                "ORDER BY starts_at DESC",
                (owner, tid, tid),
            ).fetchall()
        return {
            "limits": limits,
            "verification": public,
            "own": team["own"],
            "metrics": for_teams(conn, [tid]).get(tid, EMPTY),
            "communication": employer(conn, tid),
        }
