import json
import socket
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import psycopg
import pytest
from psycopg.rows import dict_row
from test_trust import schema as schema

from app.account.models import TelegramUser
from app.account.repository import start_session
from app.aggregation import adapters, network
from app.aggregation.normalize import normalize
from app.aggregation.partner import Feed, parse
from app.aggregation.worker import maintain, process
from app.db.migrate import migrate

HOST = "jobs.example.org"
URL = "https://" + HOST + "/opening/"
BASE = "/api/v1"


def raw(key="abc", **fields):
    return {
        "id": key,
        "employer": "Студия",
        "title": "Инженер",
        "url": URL + key,
        "location": "Пермь",
        **fields,
    }


def test_normalization_and_reviewed_formats(monkeypatch):
    x = normalize(
        raw(brief="<b>Команда</b>", minimum="1 300,50", currency="руб", unit="час"), "x", [HOST]
    )
    assert x["fields"]["brief"] == "Команда"
    assert x["fields"]["salary"] == {
        "minimum": "1300.50",
        "maximum": None,
        "unit": "час",
        "currency": "RUB",
        "tax": None,
    }
    assert "work_format" not in x["fields"]
    for lower, upper in [(10, None), (None, 20), (11, 11), (12, 26), (None, None)]:
        f = normalize(raw(minimum=lower, maximum=upper), "x", [HOST])["fields"]
        assert bool(f.get("salary")) == (lower is not None or upper is not None)
    for k in ("minimum", "maximum"):
        with pytest.raises(network.SourceError):
            normalize(raw(**{k: "not money"}), "x", [HOST])
    assert (
        normalize(raw(canonical=URL + "1"), "x", [HOST])["group"]
        != normalize(raw(canonical=URL + "1", minimum=1), "y", [HOST])["group"]
    )
    assert normalize(raw(), "x", [HOST])["group"] != normalize(raw(), "y", [HOST])["group"]
    fields = (("id", "guid"), ("title", "title"), ("employer", "company"), ("url", "link"))
    for fmt, payload in [
        ("xml", b"<vacancies><vacancy><guid>1</guid><title>Role</title></vacancy></vacancies>"),
        ("rss", b"<rss><channel><item><guid>1</guid><title>Role</title></item></channel></rss>"),
        ("json", b'{"items":[{"guid":"1","title":"Role"}],"watermark":"w"}'),
    ]:
        spec = Feed(URL, (HOST,), fmt, fields)
        rows, more, _ = parse(payload, spec)
        assert not more and rows[0]["id"] == "1"
    with pytest.raises(network.SourceError):
        parse(b"<unknown/>", Feed(URL, (HOST,), "xml", fields))
    assert network.link("https://elsewhere.example/a", [HOST]) is None
    assert network.link("http://" + HOST + "/", [HOST]) is None
    assert network.retry_delay("120") == 120
    monkeypatch.setattr(socket, "getaddrinfo", lambda *a, **k: [(0, 0, 0, "", ("127.0.0.1", 443))])
    with pytest.raises(network.SourceError, match="address"):
        network.fetch(URL, [HOST])


def test_api_adapters_use_reviewed_schemas_and_opaque_tokens(monkeypatch):
    visits = []

    def page(url, hosts):
        visits.append(url)
        if hosts == ["opendata.trudvsem.ru"]:
            return {
                "status": "200",
                "meta": {"total": 150},
                "results": {
                    "vacancies": [
                        {
                            "vacancy": {
                                "id": "a",
                                "job-name": "Специалист",
                                "company": {"name": "Организация"},
                                "vac_url": "https://trudvsem.ru/v/a",
                                "salary_min": 0,
                                "salary_max": 0,
                                "contact_list": [{"unused": "private"}],
                            }
                        }
                    ]
                },
            }
        return {
            "success": True,
            "jobs": [
                {
                    "id": 123,
                    "jobTitle": "Role",
                    "companyName": "Company",
                    "url": "https://jobicy.com/jobs/123",
                    "jobGeo": "Only Canada",
                    "jobTypeSlugs": ["full-time"],
                    "salaryMin": 100,
                    "salaryPeriod": "yearly",
                    "pubDate": "2026-01-03T08:00:00Z",
                }
            ],
            "jobCount": 1,
            "hasMore": True,
            "nextCursor": "next token",
        }

    monkeypatch.setattr(adapters, "fetch", page)
    russian = adapters.trudvsem("trudvsem", 0, "full", None)
    assert (
        russian.more
        and "contact_list" not in russian.rows[0]
        and russian.rows[0]["minimum"] is None
    )
    international = adapters.jobicy("jobicy", 1, "full", "previous token")
    assert (
        international.more
        and international.next_cursor == "next token"
        and "cursor=previous+token" in visits[-1]
    )
    result = normalize(international.rows[0], "jobicy", ["jobicy.com"])
    assert (
        result["fields"]["location"] == "Only Canada"
        and result["fields"]["salary"]["unit"] == "год"
    )


@pytest.fixture
def feed_db(schema, monkeypatch, tmp_path):
    migrate()
    monkeypatch.setenv("AGGREGATION_FIXTURES", "1")
    monkeypatch.setenv("AGGREGATION_FIXTURE_DIR", str(tmp_path))

    def write(code, pages, **extra):
        (tmp_path / (code + ".json")).write_text(json.dumps({"pages": pages, **extra}), "utf-8")

    with psycopg.connect(autocommit=True, row_factory=dict_row) as conn:
        for code in ("fixture-a", "fixture-b"):
            conn.execute(
                "INSERT INTO "
                "vacancy_sources(code,name,kind,official_url,adapter,domains,terms_url,"
                "material_scope,permission,status,gap_seconds) "
                "VALUES(%s,%s,'json',%s,'fixture',%s,'','Стенд','confirmed','active',0)",
                (code, code, URL, [HOST]),
            )
        yield conn, write


def test_parallel_publishers_converge_on_one_preferred_copy(feed_db):
    conn, write = feed_db
    gate = Barrier(2)
    for code in ("fixture-a", "fixture-b"):
        write(code, [[raw(code, canonical=URL + "original", original=code == "fixture-b")]])

    def load(code):
        with psycopg.connect(autocommit=True, row_factory=dict_row) as worker:
            gate.wait(timeout=10)
            return process(worker, code, "full")

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert all(pool.map(load, ("fixture-a", "fixture-b")))
    assert conn.execute("SELECT source FROM external_catalog").fetchall() == [
        {"source": "fixture-b"}
    ]


def test_partial_delta_expiry_lock_and_restart(feed_db):
    conn, write = feed_db
    code = "fixture-a"

    def count():
        return conn.execute("SELECT count(*) AS n FROM available_external").fetchone()["n"]

    write(code, [[raw("a"), raw("b")]], watermark="w1")
    assert process(conn, code, "full") and count() == 2
    write(code, [[raw("a")], [{}]])
    assert not process(conn, code, "full") and count() == 2
    assert not process(conn, code, "full")
    conn.execute("UPDATE vacancy_sources SET retry_at=now() WHERE code=%s", (code,))
    write(code, [[]], changes=[[raw("b", minimum=20)]], watermark="w2")
    assert process(conn, code, "delta") and count() == 2
    assert (
        conn.execute("SELECT checkpoint FROM vacancy_sources WHERE code=%s", (code,)).fetchone()[
            "checkpoint"
        ]
        == "w2"
    )
    with psycopg.connect(autocommit=True) as other:
        other.execute("SELECT pg_advisory_lock(1101,hashtext(%s))", (code,))
        assert not process(conn, code, "full")
    # Simulate the durable state after page zero committed and the worker exited.
    rid = conn.execute(
        "INSERT INTO vacancy_runs(source,state,cursor) VALUES(%s,'running',1) RETURNING id", (code,)
    ).fetchone()["id"]
    conn.execute("UPDATE external_vacancies SET seen_run=%s WHERE external_id='a'", (rid,))
    write(code, [[{}], [raw("b")]])
    assert process(conn, code) and count() == 2
    write(code, [[raw("b")]])
    assert process(conn, code, "full") and count() == 1
    conn.execute("UPDATE external_vacancies SET valid_until=now()-interval '1 minute'")
    assert count() == 0
    maintain(conn)
    assert (
        conn.execute(
            "SELECT count(*) AS n FROM external_vacancies WHERE state='expired'"
        ).fetchone()["n"]
        == 2
    )


@pytest.mark.anyio
async def test_unified_search_favorites_moderation_and_takedown(feed_db, client):
    conn, write = feed_db

    def headers(uid):
        return {
            "Authorization": "Bearer "
            + start_session(TelegramUser(id=uid, first_name="Стенд"), 600).access_token
        }

    people = [headers(n) for n in (101, 102, 103)]
    conn.execute("INSERT INTO trust_roles VALUES(102,'moderator'),(103,'admin')")

    async def api(method, path, who=0, body=None, status=200):
        r = await client.request(method, BASE + path, headers=people[who], json=body)
        assert r.status_code == status, (path, r.text)
        return r.json() if r.content else None

    term = dict(minimum=100, currency="USD", tax="gross", unit="час", canonical=URL + "original")
    write(
        "fixture-a",
        [
            [
                raw("a", **term),
                raw("b"),
                raw("c", minimum=40, currency="EUR", tax="net", unit="месяц"),
            ]
        ],
    )
    write("fixture-b", [[raw("alternate", **term, original=True)]])
    assert process(conn, "fixture-a", "full") and process(conn, "fixture-b", "full")
    path = "/discovery/offers?"
    assert (await api("GET", path + "origin=internal"))["total"] == 0
    assert (await api("GET", path + "kind=project"))["total"] == 0
    assert (await api("GET", path + "min_steps=0"))["total"] == 0
    assert (await api("GET", path + "no_experience=false"))["total"] == 0
    assert (await api("GET", path + "q=инженер&origin=external"))["total"] == 3
    assert (await api("GET", path + "origin=fixture-a"))["total"] == 3
    q = path + "salary=80&currency=USD&tax=gross&period=час"
    hits = await api("GET", q)
    assert hits["total"] == 1 and hits["items"][0]["external_source"] == "fixture-b"
    assert (await api("GET", q + "&include_unknown_pay=true"))["total"] == 2
    vid = hits["items"][0]["id"]
    detail = "/external-vacancies/" + vid
    assert len((await api("GET", detail))["sources"]) == 2
    await api("PUT", "/me/favorites/work/external/" + vid)
    await api("PUT", "/me/favorites/hire/external/" + vid, status=422)
    await api("GET", "/trust/staff/vacancy-sources", status=403)
    await api("POST", "/trust/staff/vacancy-sources/fixture-a", 1, {"action": "activate"}, 403)
    conn.execute(
        "UPDATE vacancy_sources SET status='draft',permission='pending' WHERE code='trudvsem'"
    )
    await api("POST", "/trust/staff/vacancy-sources/trudvsem", 2, {"action": "activate"}, 422)
    body = {"kind": "external", "target": vid, "category": "rights"}
    r = await api("POST", "/trust/reports", body=body, status=201)
    case = "/trust/staff/requests/" + r["id"]
    await api(
        "POST",
        case + "/decision",
        1,
        {"action": "confirmed", "version": 1, "reason": "Права проверены."},
    )
    await api(
        "POST",
        case + "/measures",
        1,
        {"kind": "warning", "version": 2, "reason": "Отдельная мера."},
        422,
    )
    limit = await api(
        "POST",
        case + "/measures",
        1,
        {"kind": "hide", "version": 2, "reason": "Публикация ограничена."},
        201,
    )
    assert process(conn, "fixture-b", "full") and process(conn, "fixture-a", "full")
    await api("GET", detail, status=404)
    assert (await api("GET", q))["total"] == 0
    assert (await api("GET", "/me/favorites/work"))["items"][0]["item"] is None
    await api(
        "POST",
        "/trust/staff/limits/" + limit["id"] + "/cancel",
        1,
        {"reason": "Пересмотрено основание."},
    )
    assert (await api("GET", q))["total"] == 1
    assert (
        await api(
            "POST",
            case + "/remove-external",
            1,
            {"reason": "Обоснованное требование правообладателя."},
        )
    )["removed"] == 2
    assert process(conn, "fixture-a", "full") and process(conn, "fixture-b", "full")
    assert (await api("GET", q))["total"] == 0
    assert (await api("GET", "/me/favorites/work"))["total"] == 0
