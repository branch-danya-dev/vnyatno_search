import pytest
from test_aggregation import feed_db as feed_db
from test_aggregation import raw
from test_trust import schema as schema

from app.aggregation import adapters, worker
from app.aggregation.worker import process

COMMON = {
    "description": "Команда развивает платформу для совместной работы. " * 8,
    "minimum": 150000,
    "currency": "RUB",
    "unit": "месяц",
    "tax": "gross",
}


@pytest.mark.parametrize(
    "field", ["requirements", "responsibilities", "required_skills", "experience"]
)
def test_content_deduplication_preserves_different_work_conditions(feed_db, field):
    conn, write = feed_db
    first = raw("first", **COMMON, **{field: "Разработка на Python, опыт от трёх лет."})
    second = raw("second", **COMMON, **{field: "Разработка на C++, опыт от шести лет."})
    write("fixture-a", [[first]])
    write("fixture-b", [[second]])
    assert process(conn, "fixture-a", "full")
    assert process(conn, "fixture-b", "full")
    assert conn.execute("SELECT count(*) AS n FROM external_catalog").fetchone()["n"] == 2

    # A true copy still converges after its complete conditions become identical.
    second[field] = first[field]
    write("fixture-b", [[second]])
    assert process(conn, "fixture-b", "full")
    assert conn.execute("SELECT count(*) AS n FROM external_catalog").fetchone()["n"] == 1


def test_content_deduplication_compares_text_after_the_display_limit(feed_db):
    conn, write = feed_db
    shared = "Общее описание продукта и условий команды. " * 90
    first = raw("first", **(COMMON | {"description": shared + "Обязательные ночные дежурства."}))
    second = raw("second", **(COMMON | {"description": shared + "Дежурства отсутствуют."}))
    write("fixture-a", [[first]])
    write("fixture-b", [[second]])
    assert process(conn, "fixture-a", "full")
    assert process(conn, "fixture-b", "full")
    assert conn.execute("SELECT count(*) AS n FROM external_catalog").fetchone()["n"] == 2

    second["description"] = first["description"]
    write("fixture-b", [[second]])
    assert process(conn, "fixture-b", "full")
    assert conn.execute("SELECT count(*) AS n FROM external_catalog").fetchone()["n"] == 1


def test_source_disabled_while_waiting_does_not_make_another_request(feed_db, monkeypatch):
    conn, _ = feed_db
    requests = []
    conn.execute(
        "UPDATE vacancy_sources SET gap_seconds=2,last_fetch=clock_timestamp() "
        "WHERE code='fixture-a'"
    )

    def pause_during_gap(_):
        conn.execute("UPDATE vacancy_sources SET status='disabled' WHERE code='fixture-a'")
        conn.execute(
            "UPDATE vacancy_runs SET state='cancelled',ended_at=now() "
            "WHERE source='fixture-a' AND state='running'"
        )

    def fetch(*args):
        requests.append(args)
        return adapters.Page([], False)

    monkeypatch.setattr(worker.time, "sleep", pause_during_gap)
    monkeypatch.setitem(worker.ADAPTERS, "fixture", fetch)
    assert not process(conn, "fixture-a", "full")
    assert requests == []
