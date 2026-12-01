from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from test_discovery import catalog as catalog
from test_trust import owners as owners
from test_trust import schema as schema

from app.main import app
from app.recommendations import worker
from app.recommendations.delivery import deliver, quiet_end


def db():
    return psycopg.connect(row_factory=dict_row, autocommit=True)


def api(auth):
    return TestClient(app, headers=auth)


def new_external(conn, key, group="canonical", salary=None):
    conn.execute("UPDATE vacancy_sources SET status='active' WHERE code='jobicy'")
    data = {"title": "Инженер", "work_format": "remote"}
    if salary:
        data["salary"] = salary
    return conn.execute(
        (
            "INSERT INTO "
            "external_vacancies(source,external_id,employer,fields,url,group_key,state,"
            "valid_until,has_peers) "
            "VALUES('jobicy',%s,'Команда',%s,'https://jobicy.com/jobs/test',%s,'active',"
            "now()+interval "
            "'1 day',true) RETURNING id"
        ),
        (key, Jsonb(data), group),
    ).fetchone()["id"]


def saved(a, **patch):
    body = {
        "name": "Работа",
        "mode": "work",
        "filters": {"q": "Инженер", "work_format": "remote"},
        "active": True,
        "notify": True,
    } | patch
    r = a.post("/api/v1/me/searches", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def run_search(conn):
    conn.execute("UPDATE saved_searches SET next_due=now()")
    worker.dispatch(conn)
    worker.match_batch(conn)
    while worker.form_digest(conn):
        pass


def test_consent_ownership_and_personal_sources(catalog):
    a = api(catalog["auth"])
    b = api(catalog["other"])
    base = "/api/v1/me/searches"
    draft = catalog["draft"]
    s = saved(a, source=draft, active=False, notify=False)
    assert not s["active"] and not s["notify"]
    path = base + "/" + s["id"]
    assert a.get(path + "/results").status_code == 200
    assert b.get(path).status_code == b.delete(path).status_code == 404
    assert b.get(path + "/results").status_code == 404
    assert b.post(base, json={"mode": "work", "name": "Работа", "source": draft}).status_code == 404
    assert b.post(base, json={"mode": "hire", "name": "Команда"}).status_code == 403
    assert b.post(base, json={"mode": "work", "name": "Нет", "owner_id": 101}).status_code == 422
    assert (
        a.post(
            base, json={"name": "Оплата", "mode": "work", "filters": {"salary": 70000}}
        ).status_code
        == 422
    )
    assert a.put("/api/v1/me/notification-preferences", json={"telegram": True}).status_code == 409
    assert (
        a.put("/api/v1/me/notification-preferences", json={"timezone": "unknown"}).status_code
        == 422
    )
    assert (
        a.post("/api/v1/bot/private-start", json={"owner_id": 101, "timestamp": 1}).status_code
        == 404
    )
    hire = saved(a, mode="hire", source=catalog["top"], filters={"skills": "SQL"})
    assert a.get(base + "/" + hire["id"] + "/results").status_code == 200
    with db() as c:
        assert (
            c.execute("SELECT status FROM resumes WHERE id=%s", (draft,)).fetchone()["status"]
            == "draft"
        )
        c.execute("DELETE FROM account_team_selection WHERE owner_id=101")
    assert a.get(base + "/" + hire["id"] + "/results").status_code == 404


def test_canonical_matches_privacy_and_delivery(catalog):
    a = api(catalog["other"])
    b = api(catalog["auth"])
    with db() as c:
        new_external(c, "past", "past")
        first = saved(a)
        saved(a, name="Удалённая работа")
        c.execute("INSERT INTO bot_private_chats(owner_id) VALUES(102)")
        assert (
            a.put(
                "/api/v1/me/notification-preferences", json={"work": "immediate", "telegram": True}
            ).status_code
            == 200
        )
        active = new_external(c, "a")
        new_external(c, "b")
        run_search(c)
        assert c.execute("SELECT count(*) AS n FROM search_matches").fetchone()["n"] == 2
        inbox = a.get("/api/v1/me/notifications").json()
        assert len(inbox) == 1
        nid = inbox[0]["id"]
        path = "/api/v1/me/notifications/" + nid
        objects = a.get(path).json()["items"]
        assert len(objects) == 1 and len(objects[0]["searches"]) == 2
        assert b.get(path).status_code == b.post(path + "/read").status_code == 404
        assert a.post(path + "/read").status_code == 200
        assert a.get("/api/v1/me/notifications/count").json()["unread"] == 0
        attempts = []

        def sender(*args):
            attempts.append(args)
            return "retry", "rate_limit", 45

        assert deliver(c, sender)
        row = c.execute("SELECT * FROM notification_deliveries").fetchone()
        assert row["state"] == "queued" and row["next_due"] > datetime.now(UTC) + timedelta(
            seconds=40
        )
        c.execute("UPDATE notification_deliveries SET next_due=now()")

        def concurrent(_):
            with db() as other:
                return deliver(other, lambda *args: ("sent", None, 123))

        with ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(concurrent, range(2)))
        assert c.execute("SELECT attempts,state FROM notification_deliveries").fetchone() == {
            "state": "sent",
            "attempts": 2,
        }
        run_search(c)
        assert len(a.get("/api/v1/me/notifications").json()) == 1
        c.execute("UPDATE vacancy_sources SET status='disabled' WHERE code='jobicy'")
        assert a.get(path).json()["items"] == []
        assert active
        assert a.delete("/api/v1/me/searches/" + first["id"]).is_success


def test_moderation_before_delivery_and_weekly_clock(catalog):
    a = api(catalog["other"])
    with db() as c:
        saved(a)
        c.execute("INSERT INTO bot_private_chats(owner_id) VALUES(102)")
        assert a.put(
            "/api/v1/me/notification-preferences", json={"work": "immediate", "telegram": True}
        ).is_success
        target = new_external(c, "hidden")
        run_search(c)
        c.execute("UPDATE external_vacancies SET state='removed' WHERE id=%s", (target,))
        assert deliver(c, lambda *_: pytest.fail("Hidden vacancy reached the transport"))
        assert (
            c.execute("SELECT state FROM notification_deliveries").fetchone()["state"]
            == "cancelled"
        )
        assert c.execute(
            "SELECT digest_due('weekly','Europe/Moscow','2026-12-01 10:00+00') AS d"
        ).fetchone()["d"] == datetime(2026, 12, 7, 6, tzinfo=UTC)
        assert c.execute(
            "SELECT digest_due('daily','Europe/Moscow','2026-12-01 10:00+00') AS d"
        ).fetchone()["d"] == datetime(2026, 12, 2, 6, tzinfo=UTC)
        assert c.execute("SELECT digest_due('off','UTC') AS d").fetchone()["d"] is None
    p = {"timezone": "Europe/Moscow", "quiet_from": 22, "quiet_to": 8}
    assert quiet_end(p, datetime(2026, 12, 1, 20, tzinfo=UTC)) == datetime(
        2026, 12, 2, 5, tzinfo=UTC
    )
    assert quiet_end(p, datetime(2026, 12, 1, 12, tzinfo=UTC)) is None


def test_edit_pause_finances_and_failed_channel(catalog):
    a = api(catalog["other"])
    with db() as c:
        c.execute("INSERT INTO bot_private_chats(owner_id) VALUES(102)")
        assert a.put(
            "/api/v1/me/notification-preferences", json={"work": "immediate", "telegram": True}
        ).is_success
        filters = {
            "salary": 100,
            "salary_mode": "guaranteed",
            "currency": "RUB",
            "tax": "gross",
            "period": "месяц",
            "origin": "jobicy",
        }
        s = saved(a, filters=filters)
        new_external(c, "unknown", "unknown")
        salary = {
            "minimum": "90",
            "maximum": "200",
            "unit": "месяц",
            "currency": "RUB",
            "tax": "gross",
        }
        new_external(c, "possible", "possible", salary)
        new_external(c, "good", "good", salary | {"minimum": "110"})
        run_search(c)
        assert c.execute("SELECT count(*) AS n FROM recommendation_items").fetchone()["n"] == 1
        assert deliver(c, lambda *_: ("blocked", "unavailable", None))
        assert not a.get("/api/v1/me/notification-preferences").json()["telegram"]
        body = {"mode": "work", "name": "Исправлен", "active": False, "filters": {}}
        url = "/api/v1/me/searches/" + s["id"]
        assert a.put(url, json=body).is_success
        new_external(c, str(uuid4()), "paused")
        run_search(c)
        assert a.put(url, json=body | {"active": True}).is_success
        run_search(c)
        assert c.execute("SELECT count(*) AS n FROM notifications").fetchone()["n"] == 1
