import pytest
from test_aggregation import BASE, URL, raw
from test_aggregation import feed_db as feed_db
from test_trust import schema as schema

from app.account.models import TelegramUser
from app.account.repository import start_session
from app.aggregation.worker import process


@pytest.mark.anyio
async def test_hidden_listing_keeps_changed_and_later_imported_aliases_hidden(feed_db, client):
    conn, write = feed_db
    headers = [
        {
            "Authorization": "Bearer "
            + start_session(TelegramUser(id=uid, first_name="Стенд"), 600).access_token
        }
        for uid in (201, 202)
    ]
    conn.execute("INSERT INTO trust_roles VALUES(202,'moderator')")

    async def api(method, path, body=None, staff=False, status=200):
        response = await client.request(method, BASE + path, headers=headers[staff], json=body)
        assert response.status_code == status, (path, response.text)
        return response.json()

    def publish(source, key, amount):
        write(source, [[raw(key, canonical=URL + "original", minimum=amount)]])
        assert process(conn, source, "full")
        return str(
            conn.execute(
                "SELECT id FROM external_vacancies WHERE source=%s AND external_id=%s",
                (source, key),
            ).fetchone()["id"]
        )

    first = publish("fixture-a", "a", 100)
    report = await api(
        "POST",
        "/trust/reports",
        {"kind": "external", "target": first, "category": "pay"},
        status=201,
    )
    root = "/trust/staff/requests/" + report["id"]
    await api(
        "POST",
        root + "/decision",
        {
            "action": "confirmed",
            "version": 1,
            "reason": "Нарушение условий подтверждено.",
        },
        staff=True,
    )
    measure = await api(
        "POST",
        root + "/measures",
        {
            "kind": "hide",
            "version": 2,
            "reason": "Публикация скрыта до пересмотра.",
        },
        staff=True,
        status=201,
    )
    await api("PUT", "/me/favorites/work/external/" + first, status=404)

    assert publish("fixture-a", "a", 200) == first
    await api("GET", "/external-vacancies/" + first, status=404)
    alternate = publish("fixture-b", "b", 200)
    await api("GET", "/external-vacancies/" + alternate, status=404)
    assert (await api("GET", "/discovery/offers?origin=external"))["total"] == 0

    # A discovered duplicate remains restricted even after it diverges from the first source.
    assert publish("fixture-b", "b", 300) == alternate
    await api("GET", "/external-vacancies/" + alternate, status=404)
    assert (await api("GET", "/discovery/offers?origin=external"))["total"] == 0

    await api(
        "POST",
        "/trust/staff/limits/" + measure["id"] + "/cancel",
        {
            "reason": "Независимый пересмотр завершён.",
        },
        staff=True,
    )
    assert (await api("GET", "/discovery/offers?origin=external"))["total"] == 2
    await api("GET", "/external-vacancies/" + alternate)
