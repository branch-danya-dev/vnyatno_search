from hashlib import sha256

from psycopg.types.json import Jsonb

from app.api.errors import ApiError
from app.communication import capacity
from app.interaction.models import ACTIVE, actions, deadline
from app.resume.models import ResumeData, ensure_publishable, experience_months
from app.team.repository import transaction
from app.trust.guards import allow


def missing():
    return ApiError(404, "interaction_unavailable", "Запись недоступна.")


def changed():
    return ApiError(409, "interaction_changed", "Данные изменились. Обновите страницу.")


def resume_version(row, today):
    data = ResumeData.model_validate(row["data"])
    ensure_publishable(data)
    return {
        "id": str(row["id"]),
        "revision": row["revision"],
        "data": data.model_dump(mode="json"),
        "experience_months": experience_months(data.experience, today),
        "has_photo": False,
    }


def offer_version(row):
    return {
        "id": str(row["id"]),
        "team_id": str(row["team_id"]),
        "team_name": row["team_name"],
        "revision": row["revision"],
        "published_at": row["published_at"].isoformat(),
        "expires_at": row["expires_at"].isoformat(),
        "data": row["data"] | {"kind": row["kind"]},
    }


OFFER = """SELECT o.*, t.data->>'name' AS team_name,t.owner_id
 FROM offers o JOIN teams t ON t.id=o.team_id
 WHERE o.id IN (SELECT id FROM active_offers) AND o.expires_at>clock_timestamp()"""


def options(owner, oid=None, rid=None, availability_only=False):
    if (oid is None) == (rid is None):
        raise ApiError(422, "choose_target", "Выберите предложение или резюме.")
    with transaction() as conn:
        if oid:
            row = conn.execute(OFFER + " AND o.id=%s", (oid,)).fetchone()
            if not row:
                raise missing()
            if availability_only or row["owner_id"] == owner:
                return {"own": row["owner_id"] == owner}
            resumes = conn.execute(
                "SELECT id, revision, status, data FROM resumes WHERE telegram_id=%s AND listed "
                "AND status IN ('draft','published') ORDER BY updated_at DESC,id",
                (owner,),
            ).fetchall()
            choices = []
            for item in resumes:
                data = ResumeData.model_validate(item["data"])
                try:
                    ensure_publishable(data)
                except ApiError:
                    continue
                choices.append(
                    {
                        "id": item["id"],
                        "revision": item["revision"],
                        "status": item["status"],
                        "position": data.position,
                        "salary": data.salary,
                        "currency": data.currency,
                        "tax": data.tax,
                        "salary_period": data.salary_period,
                    }
                )
            return {"own": False, "offer": offer_version(row), "resumes": choices}
        target = conn.execute(
            "SELECT id, telegram_id, revision FROM resumes WHERE id=%s AND listed "
            "AND id IN (SELECT id FROM published_resumes)",
            (rid,),
        ).fetchone()
        if not target:
            raise missing()
        if availability_only or target["telegram_id"] == owner:
            return {"own": target["telegram_id"] == owner}
        rows = conn.execute(
            OFFER + " AND t.owner_id=%s ORDER BY team_name,o.published_at DESC,o.id", (owner,)
        ).fetchall()
        teams = conn.execute(
            "SELECT t.id,t.data->>'name' AS name,s.team_id IS NOT NULL AS selected "
            "FROM teams t LEFT JOIN account_team_selection s ON s.owner_id=t.owner_id "
            "AND s.team_id=t.id WHERE t.owner_id=%s AND (t.status='published' "
            "OR s.team_id IS NOT NULL) ORDER BY name,t.id",
            (owner,),
        ).fetchall()
        return {
            "own": False,
            "resume_revision": target["revision"],
            "offers": [offer_version(r) for r in rows],
            "teams": teams,
            "active_team": next((t["id"] for t in teams if t["selected"]), None),
        }


def event(conn, iid, actor, kind, status, note=""):
    conn.execute(
        "INSERT INTO interaction_events(interaction_id,actor,kind,status,note) VALUES "
        "(%s,%s,%s,%s,%s)",
        (iid, actor, kind, status, note),
    )


def create(owner, body):
    signature = sha256(body.model_dump_json(exclude={"request_id"}).encode()).hexdigest()
    candidate_sends = body.direction == "application"
    side = "candidate" if candidate_sends else "employer"
    with transaction() as conn:
        # One rate window per initiating account across every team and both directions.
        conn.execute("SELECT pg_advisory_xact_lock(701,hashtext(%s))", (str(owner),))
        receipt = conn.execute(
            "SELECT interaction_id,signature FROM interaction_requests WHERE "
            "actor_id=%s AND request_id=%s",
            (owner, body.request_id),
        ).fetchone()
        if receipt:
            if signature != receipt["signature"]:
                raise changed()
            return {"id": receipt["interaction_id"], "existing": True}
        allow(conn, owner, "applications" if candidate_sends else "invitations", body.team_id)
        team = conn.execute(
            "SELECT id,owner_id FROM teams WHERE id=%s AND status='published' FOR SHARE",
            (body.team_id,),
        ).fetchone()
        if not team or (not candidate_sends and team["owner_id"] != owner):
            raise missing()
        offer = conn.execute(
            OFFER + " AND o.team_id=%s AND o.id=%s FOR SHARE OF o", (body.team_id, body.offer_id)
        ).fetchone()
        if not offer:
            raise missing()
        resume = conn.execute(
            "SELECT id,telegram_id,status,revision,data FROM resumes WHERE id=%s AND listed "
            "AND NOT EXISTS(SELECT 1 FROM trust_hidden h WHERE h.target_kind='resume' AND "
            "h.target=resumes.id) AND "
            + (
                "telegram_id=%s AND status IN ('draft','published')"
                if candidate_sends
                else "status='published'"
            )
            + " FOR SHARE",
            (body.resume_id, owner) if candidate_sends else (body.resume_id,),
        ).fetchone()
        if not resume:
            raise missing()
        candidate = resume["telegram_id"]
        if candidate == team["owner_id"]:
            raise ApiError(409, "same_party", "Нельзя взаимодействовать со своим предложением.")
        if offer["revision"] != body.offer_revision or resume["revision"] != body.resume_revision:
            raise changed()
        conn.execute(
            "SELECT pg_advisory_xact_lock(702,hashtext(%s))", (f"{candidate}/{body.offer_id}",)
        )
        prior = conn.execute(
            "SELECT id FROM interactions WHERE candidate_id=%s AND offer_id=%s AND status=ANY(%s)",
            (candidate, body.offer_id, list(ACTIVE)),
        ).fetchone()
        counts = conn.execute(
            "SELECT count(*) AS day, count(*) FILTER(WHERE created_at>now()-interval '10 minutes') "
            "AS recent FROM interaction_requests WHERE actor_id=%s AND "
            "created_at>now()-interval '1 day'",
            (owner,),
        ).fetchone()
        if counts["recent"] >= 12 or counts["day"] >= 60:
            raise ApiError(429, "send_limit", "Достигнут лимит отправок. Попробуйте позже.")
        if prior:
            iid = prior["id"]
        else:
            linked = capacity.m7_reserve(
                conn,
                candidate,
                team["owner_id"],
                body.team_id,
                body.offer_id,
                body.resume_id,
                candidate_sends,
            )
            now = conn.execute("SELECT clock_timestamp() AS ts").fetchone()["ts"]
            if offer["expires_at"] <= now:
                raise missing()
            snapshot = resume_version(resume, now.date()) if candidate_sends else None
            due = deadline(offer["data"].get("reply_time", ""), now) if candidate_sends else None
            iid = conn.execute(
                "INSERT INTO interactions(candidate_id,employer_id,resume_id,offer_id,team_id,"
                "direction,offer_snapshot,resume_snapshot,resume_title,message,due_at,created_at) "
                "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id",
                (
                    candidate,
                    team["owner_id"],
                    body.resume_id,
                    body.offer_id,
                    body.team_id,
                    body.direction,
                    Jsonb(offer_version(offer)),
                    Jsonb(snapshot) if snapshot else None,
                    resume["data"].get("position", ""),
                    body.message,
                    due,
                    now,
                ),
            ).fetchone()["id"]
            capacity.attach_m7(conn, linked, iid)
            event(conn, iid, side, "sent", "pending")
        conn.execute(
            "INSERT INTO interaction_requests(actor_id,request_id,signature,"
            "interaction_id) VALUES (%s,%s,%s,%s)",
            (owner, body.request_id, signature, iid),
        )
        return {"id": iid, "existing": prior is not None}


def authorized(conn, owner, iid, lock=False):
    row = conn.execute(
        "SELECT i.*,CASE WHEN i.candidate_id=%s THEN 'candidate' ELSE 'employer' END AS side "
        "FROM interactions i JOIN teams t ON t.id=i.team_id WHERE i.id=%s "
        "AND (i.candidate_id=%s OR t.owner_id=%s)" + (" FOR UPDATE OF i" if lock else ""),
        (owner, iid, owner, owner),
    ).fetchone()
    if not row:
        raise missing()
    return row


def transition(owner, iid, body):
    with transaction() as conn:
        row = authorized(conn, owner, iid, True)
        side, action = row["side"], body.action
        if row["version"] != body.version:
            raise changed()
        if action not in actions(row, side):
            raise ApiError(409, "invalid_transition", "Действие недоступно в текущем статусе.")
        capacity.m7_transition(conn, row, action)
        targets = {
            "review": "reviewing",
            "accept": "discussion",
            "decline": "declined",
            "withdraw": "withdrawn",
            "close": "closed",
            "complete": "discussion",
        }
        if action in ("accept", "review", "complete"):
            allow(conn, owner, "participation", row["team_id"])
            if (
                action == "accept"
                and conn.execute(
                    "SELECT 1 FROM trust_hidden WHERE (target_kind,target) IN "
                    "(('offer',%s),('team',%s),('resume',%s))",
                    (row["offer_id"], row["team_id"], row["resume_id"]),
                ).fetchone()
            ):
                raise missing()
        status = targets[action]
        candidate_ok, employer_ok = row["candidate_confirmed"], row["employer_confirmed"]
        shared = None
        if action == "accept" and row["direction"] == "invitation":
            resume = conn.execute(
                "SELECT id,data,revision FROM resumes WHERE id=%s AND telegram_id=%s AND listed "
                "AND status IN ('draft','published') FOR SHARE",
                (row["resume_id"], owner),
            ).fetchone()
            if not resume or body.share_resume_revision != resume["revision"]:
                raise changed()
            today = conn.execute("SELECT current_date AS d").fetchone()["d"]
            shared = resume_version(resume, today)
        if action == "complete":
            candidate_ok |= side == "candidate"
            employer_ok |= side == "employer"
            if candidate_ok and employer_ok:
                status = "completed"
        terminal = status not in ACTIVE
        conn.execute(
            "UPDATE interactions SET status=%s,version=version+1,updated_at=clock_timestamp(),"
            "first_response_at=CASE WHEN %s THEN coalesce(first_response_at,clock_timestamp()) "
            "ELSE first_response_at END, ended_at=CASE WHEN %s THEN clock_timestamp() END,"
            "candidate_confirmed=%s,employer_confirmed=%s,resume_snapshot=coalesce(%s,"
            "resume_snapshot) "
            "WHERE id=%s",
            (
                status,
                action in ("accept", "decline", "review"),
                terminal,
                candidate_ok,
                employer_ok,
                Jsonb(shared) if shared else None,
                iid,
            ),
        )
        if terminal:
            conn.execute("DELETE FROM interaction_contacts WHERE interaction_id=%s", (iid,))
        conn.execute(
            "UPDATE interaction_events SET seen_at=clock_timestamp() WHERE interaction_id=%s "
            "AND actor<>%s AND seen_at IS NULL",
            (iid, side),
        )
        event(conn, iid, side, action, status, body.note if action in ("decline", "close") else "")
        return {"id": iid, "status": status}


def contact(owner, iid, body):
    with transaction() as conn:
        if body.username:
            allow(conn, owner, "participation")
        row = authorized(conn, owner, iid, True)
        if row["version"] != body.version:
            raise changed()
        if row["status"] != "discussion":
            raise ApiError(409, "contacts_closed", "Контакты доступны только в обсуждении.")
        side = row["side"]
        if body.username:
            result = conn.execute(
                "INSERT INTO interaction_contacts(interaction_id,side,username) VALUES (%s,%s,%s) "
                "ON CONFLICT(interaction_id,side) DO UPDATE SET username=EXCLUDED.username,"
                "shared_at=clock_timestamp() WHERE "
                "interaction_contacts.username<>EXCLUDED.username",
                (iid, side, body.username),
            )
        else:
            result = conn.execute(
                "DELETE FROM interaction_contacts WHERE interaction_id=%s AND side=%s",
                (iid, side),
            )
        if result.rowcount:
            conn.execute(
                "UPDATE interactions SET version=version+1,updated_at=clock_timestamp() "
                "WHERE id=%s",
                (iid,),
            )
            event(
                conn,
                iid,
                side,
                "contact_shared" if body.username else "contact_revoked",
                "discussion",
            )
        return {"id": iid}
