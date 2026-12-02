from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row
from test_interactions import actors as seed
from test_interactions import creation
from test_trust import schema as schema

from app.communication import retention
from app.communication.deadlines import sweep
from app.communication.statistics import employer
from app.db.migrate import migrate
from app.main import app

API = "/api/v1/communication"
M7 = "/api/v1/interactions"


@pytest.fixture
def people(schema):
    migrate()
    ids = [9201, 9202]
    headers, data = seed.__wrapped__(ids)
    with psycopg.connect() as conn:
        conn.execute(
            "INSERT INTO account_team_selection(owner_id,team_id) VALUES(%s,%s)",
            (ids[1], data["team_id"]),
        )
    return tuple(TestClient(app, headers=h) for h in headers), data


def start(d, **fields):
    return {
        "text": "Возможна удалённая работа?",
        "key": str(uuid4()),
        "kind": "offer",
        "target": d["offer_id"],
        "mode": "work",
    } | fields


def post(person, path, data, code=200):
    r = person.post(API + path, json=data)
    assert r.status_code == code, r.text
    return r.json()


def load(person, mode):
    return person.get(API + "/capacity/" + mode).json()["capacity"]


def test_consent_history_agreements_and_private_access(people):
    (worker, team, third), d = people
    body = start(d)
    room = post(worker, "/rooms", body, 201)["id"]
    assert post(worker, "/rooms", body, 201)["id"] == room
    alias = body | {"key": str(uuid4())}
    assert post(worker, "/rooms", alias, 201)["id"] == room
    path = "/rooms/" + room
    msg = {"text": "Рассмотрим график", "key": str(uuid4())}
    post(worker, path + "/messages", msg, 409)
    post(worker, path + "/actions", {"action": "accept"}, 409)
    assert third.get(API + path).status_code == 404
    post(third, path + "/messages", msg, 404)
    assert team.get(API + "/rooms?mode=hire&bucket=requests").json()["items"][0]["id"] == room
    post(team, path + "/actions", {"action": "accept"})
    assert load(team, "hire")["used"] == 1
    mid = post(worker, path + "/messages", msg, 201)["id"]
    assert post(worker, path + "/messages", msg, 201)["id"] == mid
    post(worker, path + "/messages", msg | {"text": "Другой текст"}, 409)
    post(team, path + "/messages", msg | {"key": str(uuid4())}, 201)
    messages = team.get(API + path + "/messages?after=0").json()["items"]
    assert [m["id"] for m in messages] == sorted({m["id"] for m in messages})
    post(team, path + "/read", {"through": messages[-1]["id"]})
    assert team.get(API + "/badge/hire").json()["badge"] == 0
    due = (datetime.now(UTC) + timedelta(days=2)).isoformat()
    aid = post(
        worker, path + "/agreements", {"title": "Встреча", "due": due, "responsible": "peer"}, 201
    )["id"]
    step = path + "/agreements/" + aid
    post(worker, step, {"action": "confirm", "revision": 1}, 409)
    post(team, step, {"action": "confirm", "revision": 1})
    post(
        team,
        step,
        {
            "action": "reschedule",
            "revision": 2,
            "due": (datetime.now(UTC) + timedelta(days=4)).isoformat(),
        },
    )
    assert (
        team.get(API + path).json()["agreements"][0]["due"]
        != team.get(API + path).json()["agreements"][0]["change_due"]
    )
    post(worker, step, {"action": "confirm", "revision": 3})
    post(team, step, {"action": "done", "revision": 4})
    post(worker, path + "/actions", {"action": "close"})
    for actor in (team, worker):
        post(actor, path + "/messages", msg | {"key": str(uuid4())}, 409)
    assert load(team, "hire")["used"] == 0
    assert post(worker, "/rooms", alias, 201)["id"] == room
    assert load(team, "hire")["used"] == 0


def test_capacity_race_visibility_deadline_and_once(people):
    (worker, team, third), d = people
    assert team.put(API + "/capacity/hire", json={"slots": 1, "paused": False}).is_success
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda p: p.post(API + "/rooms", json=start(d)), (worker, third)))
    assert sorted(x.status_code for x in results) == [201, 409]
    winner = (worker, third)[next(i for i, r in enumerate(results) if r.status_code == 201)]
    room = next(r.json()["id"] for r in results if r.status_code == 201)
    path = "/rooms/" + room

    def in_search():
        return d["offer_id"] in [
            r["id"] for r in worker.get("/api/v1/discovery/offers").json()["items"]
        ]

    assert not in_search()
    assert worker.get(API + "/source/offer/" + d["offer_id"]).status_code == 200
    due = (datetime.now(UTC) + timedelta(days=8)).isoformat()
    post(team, path + "/actions", {"action": "later", "due": due})
    post(team, path + "/actions", {"action": "later", "due": due}, 409)
    with psycopg.connect(autocommit=True, row_factory=dict_row) as conn:
        conn.execute("UPDATE conversations SET due=now()-interval '1 minute' WHERE id=%s", (room,))
        sweep(conn)
        sweep(conn)
        assert (
            conn.execute(
                "SELECT count(*) n FROM communication_messages WHERE room=%s AND kind='expired'",
                (room,),
            ).fetchone()["n"]
            == 1
        )
    assert winner.get(API + path).json()["overdue"] and load(team, "hire")["used"] == 1
    post(team, path + "/actions", {"action": "accept"})
    post(team, path + "/messages", {"text": "До согласия", "key": str(uuid4())}, 409)
    post(winner, path + "/actions", {"action": "accept"})
    post(team, path + "/actions", {"action": "close"})
    assert in_search()
    room = post((third if winner is worker else worker), "/rooms", start(d), 201)["id"]
    post(team, "/rooms/" + room + "/actions", {"action": "answer", "text": "Да, можно."})
    assert in_search() and load(team, "hire")["used"] == 0


def test_m7_shared_capacity_and_personal_scope(people):
    (worker, team, third), d = people
    assert worker.put(API + "/capacity/work", json={"slots": 1, "paused": False}).is_success
    formal = team.post(M7, json=creation(d, "invitation"))
    assert formal.status_code == 200, formal.text
    iid = formal.json()["id"]
    assert load(worker, "work")["used"] == 1
    assert d["public"] not in [
        r["id"] for r in team.get("/api/v1/discovery/resumes").json()["items"]
    ]
    room = post(
        team,
        "/rooms",
        start(d, kind="resume", target=d["public"], mode="hire", interaction=iid),
        201,
    )["id"]
    post(worker, "/rooms/" + room + "/actions", {"action": "accept"})
    post(team, "/rooms/" + room + "/actions", {"action": "close"})
    assert load(worker, "work")["used"] == 1
    assert team.get(M7 + "/" + iid).json()["status"] == "pending"
    inbox = worker.get(API + "/rooms?mode=work&bucket=requests&direction=in").json()["items"]
    assert inbox[0]["id"] == room and inbox[0]["formal_pending"]
    assert worker.get(API + "/badge/work").json()["badge"] >= 1
    with psycopg.connect() as conn:
        conn.execute(
            "UPDATE conversations SET ended=now()-interval '200 days' WHERE id=%s", (room,)
        )
    renewed = start(
        d, kind="resume", target=d["public"], mode="hire", interaction=iid, text="Новый вопрос"
    )
    assert post(team, "/rooms", renewed, 201)["id"] == room
    assert post(team, "/rooms", renewed, 201)["id"] == room
    thread = team.get(API + "/rooms/" + room + "/messages").json()["items"]
    assert [m["body"] for m in thread if m["kind"] == "message"] == ["Новый вопрос"]
    post(team, "/rooms/" + room + "/messages", {"text": "Рано", "key": str(uuid4())}, 409)
    post(worker, "/rooms/" + room + "/actions", {"action": "accept"})
    post(worker, "/rooms/" + room + "/actions", {"action": "close"})
    assert third.get(API + "/interactions/" + iid).status_code == 404
    assert worker.post(
        M7 + "/" + iid + "/actions", json={"version": 1, "action": "decline"}
    ).is_success
    assert load(worker, "work")["used"] == 0
    standalone = post(worker, "/rooms", start(d), 201)["id"]
    result = worker.post(M7, json=creation(d))
    assert result.status_code == 200, result.text
    assert worker.get(API + "/rooms/" + standalone).json()["interaction"] == result.json()["id"]
    assert load(team, "hire")["used"] == 1


def test_retention_hides_expired_history_while_sweeping_in_batches(people, monkeypatch):
    (worker, team, third), d = people
    monkeypatch.setattr(retention, "ROOM_BATCH", 1)
    expired = []
    for sender in (worker, third):
        room = post(sender, "/rooms", start(d), 201)["id"]
        path = "/rooms/" + room
        post(team, path + "/actions", {"action": "accept"})
        post(
            sender,
            path + "/agreements",
            {
                "title": "Встреча",
                "due": (datetime.now(UTC) + timedelta(days=1)).isoformat(),
                "responsible": "peer",
            },
            201,
        )
        post(team, path + "/actions", {"action": "close"})
        assert team.get(API + path).json()["agreements"]
        expired.append(room)
    live = post(worker, "/rooms", start(d), 201)["id"]
    with psycopg.connect(autocommit=True, row_factory=dict_row) as conn:
        conn.execute("UPDATE conversations SET ended=now()-interval '200 days' WHERE ended < now()")
        for room in expired:
            path = API + "/rooms/" + room
            assert team.get(path + "/messages").json()["items"] == []
            assert team.get(path).json()["agreements"] == []
        closed = team.get(API + "/rooms?mode=hire&bucket=closed").json()["items"]
        assert len(closed) == 2 and all(r["last_message"] is None for r in closed)
        for n in (1, 2, 2):
            sweep(conn)
            query = "SELECT count(*) n FROM conversations WHERE history_purged"
            assert conn.execute(query).fetchone()["n"] == n
            for table in ("communication_messages", "communication_agreements"):
                query = f"SELECT count(DISTINCT room) n FROM {table} WHERE room=ANY(%s::uuid[])"
                assert conn.execute(query, (expired,)).fetchone()["n"] == 2 - n
    assert team.get(API + "/rooms/" + live + "/messages").json()["items"]


def test_report_block_pause_and_redaction(people):
    (worker, team, third), d = people
    room = post(worker, "/rooms", start(d), 201)["id"]
    path = "/rooms/" + room
    post(team, path + "/actions", {"action": "report", "text": "Спам"})
    assert load(team, "hire")["used"] == 0
    with psycopg.connect() as conn:
        assert (
            conn.execute(
                "SELECT count(*) FROM trust_messages m JOIN trust_requests r ON "
                "m.request_id=r.id WHERE target=%s",
                (room,),
            ).fetchone()[0]
            == 1
        )
        conn.execute("UPDATE offers SET status='paused' WHERE id=%s", (d["offer_id"],))
    ctx = team.get(API + path).json()["context"]
    assert ctx["path"] is None and ctx["title"] == "Материал недоступен"
    post(team, path + "/actions", {"action": "block"})
    post(worker, "/rooms", start(d, kind="team", target=d["other"]), 409)
    team.put(API + "/capacity/hire", json={"slots": 1, "paused": True})
    post(third, "/rooms", start(d, kind="team", target=d["team_id"]), 409)


def test_late_formal_consent_and_outgoing_limits(people):
    (worker, team, third), d = people
    iid = worker.post(M7, json=creation(d)).json()["id"]
    path = "/interactions/" + iid
    with psycopg.connect() as conn:
        conn.execute(
            "UPDATE professional_work SET m7_due=now()-interval '1 minute' WHERE m7_id=%s", (iid,)
        )
        conn.execute("UPDATE communication_policy SET outbound_pending=1")
    post(worker, "/rooms", start(d, kind="team", target=d["team_id"]), 429)
    action = {"version": 1, "action": "accept"}
    assert team.post(M7 + "/" + iid + "/actions", json=action).status_code == 409
    post(worker, path, {"action": "resume"}, 409)
    post(team, path, {"action": "resume"})
    post(team, path, {"action": "agree"}, 409)
    post(worker, path, {"action": "agree"})
    accepted = team.post(M7 + "/" + iid + "/actions", json=action)
    assert accepted.is_success, accepted.text
    with psycopg.connect() as conn:
        conn.execute("UPDATE communication_policy SET outbound_hourly=1")
    post(worker, "/rooms", start(d, kind="team", target=d["team_id"]), 429)
    assert not third.get(API + path).is_success


def test_saved_undo_preserves_identity_ownership_and_order(people):
    (worker, _team, stranger), d = people
    root = "/api/v1/me/favorites/work"
    assert worker.put(root + "/offer/" + d["offer_id"]).is_success
    saved = worker.get(root).json()["items"][0]
    entry = root + "/entries/" + saved["id"]
    assert worker.delete(entry).status_code == 204
    assert stranger.post(entry + "/undo").status_code == 409
    assert worker.post(entry.replace("/work/", "/hire/") + "/undo").status_code == 409
    assert worker.post(entry + "/undo").status_code == 204
    assert worker.get(root).json()["items"][0] == saved
    assert worker.post(entry + "/undo").status_code == 409


def test_trust_distinguishes_read_response_and_formal_decision(people):
    (worker, team, _third), d = people
    iid = worker.post(M7, json=creation(d)).json()["id"]
    rid = post(worker, "/rooms", start(d, interaction=iid), 201)["id"]
    path = "/rooms/" + rid
    first = team.get(API + path + "/messages").json()["items"][0]
    post(team, path + "/read", {"through": first["id"]})
    with psycopg.connect(row_factory=dict_row) as conn:
        assert employer(conn, d["team_id"]) is None
        conn.execute("UPDATE communication_policy SET report_threshold=1")
        initial = employer(conn, d["team_id"])
        assert initial["total"] == 1 and initial["median_hours"] is None
        assert initial["decision_pct"] == 0 and initial["processed_pct"] == 0
        conn.execute(
            "UPDATE professional_work SET m7_due=now()-interval '1 minute' WHERE m7_id=%s", (iid,)
        )
    post(team, path + "/actions", {"action": "answer", "text": "Да, это возможно."})
    with psycopg.connect(row_factory=dict_row) as conn:
        stats = employer(conn, d["team_id"])
        assert stats["median_hours"] is not None
        assert stats["missed_pct"] == 100 and stats["decision_pct"] == 0
    result = team.post(M7 + "/" + iid + "/actions", json={"version": 1, "action": "decline"})
    assert result.is_success
    with psycopg.connect(row_factory=dict_row) as conn:
        stats = employer(conn, d["team_id"])
        assert stats["missed_pct"] == stats["decision_pct"] == stats["processed_pct"] == 100


def test_migration_preserves_over_capacity_legacy_work(schema):
    migrations = Path(__file__).parents[1] / "app" / "db" / "migrations"
    with psycopg.connect() as conn:
        conn.execute("CREATE TABLE schema_migrations(version text PRIMARY KEY)")
        for script in sorted(migrations.glob("*.sql")):
            if script.name >= "019_":
                break
            conn.execute(script.read_text(encoding="utf-8"))
            conn.execute("INSERT INTO schema_migrations VALUES(%s)", (script.stem,))
    _, d = seed.__wrapped__([9201, 9202])
    with psycopg.connect() as conn:
        conn.execute(
            "WITH legacy_offers AS (INSERT INTO offers(team_id,kind,status,data) "
            "SELECT %s,'job','draft','{}' FROM generate_series(1,11) RETURNING id) "
            "INSERT INTO interactions(candidate_id,employer_id,resume_id,offer_id,team_id,"
            "direction,offer_snapshot,resume_snapshot,resume_title,created_at) "
            "SELECT 9201,9202,%s,id,%s,'application',jsonb_build_object('offer',id),"
            "jsonb_build_object('revision',1),'Историческое резюме',now()-interval '8 days' "
            "FROM legacy_offers",
            (d["team_id"], d["resume_id"], d["team_id"]),
        )
        snapshot = (
            "SELECT id,version,status,offer_snapshot,resume_snapshot FROM interactions ORDER BY id"
        )
        before = conn.execute(snapshot).fetchall()
    migrate()
    migrate()
    with psycopg.connect() as conn:
        assert len(before) == 11 and conn.execute(snapshot).fetchall() == before
        key = "t:" + d["team_id"]
        hidden = "SELECT count(*) FROM communication_unavailable WHERE scope=%s"
        assert conn.execute(hidden, (key,)).fetchone()[0] == 1
        assert conn.execute("SELECT count(*) FROM communication_occupied").fetchone()[0] == 11
        assert conn.execute("SELECT count(*) FROM conversations").fetchone()[0] == 0
        missed = conn.execute("SELECT count(*) FROM professional_work WHERE m7_missed IS NOT NULL")
        assert missed.fetchone()[0] == 11
        for index, row in enumerate(before[:2]):
            conn.execute(
                "UPDATE interactions SET status='declined',ended_at=now() WHERE id=%s", (row[0],)
            )
            assert conn.execute(hidden, (key,)).fetchone()[0] == int(index == 0)


def test_chat_reply_before_formal_application_has_nonnegative_latency(people):
    (worker, team, _third), d = people
    rid = post(worker, "/rooms", start(d), 201)["id"]
    path = "/rooms/" + rid
    post(team, path + "/actions", {"action": "accept"})
    post(team, path + "/messages", {"text": "Расскажу об условиях.", "key": str(uuid4())}, 201)
    result = worker.post(M7, json=creation(d))
    assert result.is_success, result.text
    with psycopg.connect(row_factory=dict_row) as conn:
        conn.execute("UPDATE communication_policy SET report_threshold=1")
        stats = employer(conn, d["team_id"])
        assert stats["total"] == 1 and stats["decision_pct"] == 0
        assert stats["median_hours"] >= 0
