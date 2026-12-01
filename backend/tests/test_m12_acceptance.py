from datetime import UTC, datetime, timedelta

import pytest
from test_discovery import catalog as catalog
from test_m12_recommendations import api, db, new_external, run_search, saved
from test_trust import owners as owners
from test_trust import schema as schema

from app.recommendations.delivery import deliver


def test_frequency_change_reschedules_pending_digest(catalog):
    a = api(catalog["other"])
    with db() as c:
        c.execute("INSERT INTO bot_private_chats(owner_id) VALUES(102)")
        assert a.put(
            "/api/v1/me/notification-preferences", json={"work": "immediate", "telegram": True}
        ).is_success
        saved(a)
        new_external(c, "frequency")
        run_search(c)
        assert a.put(
            "/api/v1/me/notification-preferences", json={"work": "weekly", "telegram": True}
        ).is_success
        pending = c.execute("SELECT next_due FROM notification_deliveries").fetchone()
        assert pending["next_due"] > datetime.now(UTC) + timedelta(minutes=1)
        assert not deliver(c, lambda *_: pytest.fail("Early delivery"))


@pytest.mark.parametrize("dispatch_between_changes", [True, False])
def test_changed_group_and_new_original_do_not_announce_same_vacancy_again(
    catalog, dispatch_between_changes
):
    a = api(catalog["other"])
    assert a.put("/api/v1/me/notification-preferences", json={"work": "immediate"}).is_success
    with db() as c:
        saved(a)
        first = new_external(c, "first", "old-terms")
        run_search(c)
        assert c.execute("SELECT count(*) AS n FROM notifications").fetchone()["n"] == 1
        c.execute(
            "UPDATE external_vacancies SET group_key='new-terms',"
            'fields=fields||\'{"brief":"Обновлённое описание"}\' WHERE id=%s',
            (first,),
        )
        if dispatch_between_changes:
            run_search(c)
        assert c.execute("SELECT count(*) AS n FROM notifications").fetchone()["n"] == 1
        duplicate = new_external(c, "later-original", "new-terms")
        c.execute("UPDATE external_vacancies SET original=true WHERE id=%s", (duplicate,))
        run_search(c)
        assert c.execute("SELECT count(*) AS n FROM notifications").fetchone()["n"] == 1
        # A previous representative returning after another terms change retains its identity.
        c.execute("UPDATE external_vacancies SET state='removed' WHERE id=%s", (duplicate,))
        c.execute(
            "UPDATE external_vacancies SET group_key='third-terms',"
            'fields=fields||\'{"brief":"Следующая редакция"}\' WHERE id=%s',
            (first,),
        )
        run_search(c)
        assert c.execute("SELECT count(*) AS n FROM notifications").fetchone()["n"] == 1


@pytest.mark.parametrize("setting", ["off", "channel", "quiet", "team"])
def test_changed_settings_and_team_are_checked_before_delivery(catalog, setting):
    auth = catalog["auth"] if setting == "team" else catalog["other"]
    owner = 101 if setting == "team" else 102
    a = api(auth)
    preferences = {"work": "immediate", "hire": "immediate", "telegram": True}
    with db() as c:
        c.execute("INSERT INTO bot_private_chats(owner_id) VALUES(%s)", (owner,))
        assert a.put("/api/v1/me/notification-preferences", json=preferences).is_success
        if setting == "team":
            saved(a, mode="hire", source=catalog["top"], filters={})
            c.execute(
                'UPDATE resumes SET data=data||\'{"about":"Новые сведения"}\' WHERE id=%s',
                (catalog["rid"],),
            )
        else:
            saved(a)
            new_external(c, "settings")
        run_search(c)
        assert c.execute("SELECT count(*) AS n FROM notification_deliveries").fetchone()["n"] == 1
        if setting == "team":
            another = c.execute(
                "INSERT INTO teams(owner_id,kind,status,published_at,data) "
                "VALUES(%s,'project','published',now(),'{\"name\":\"Другая команда\"}') "
                "RETURNING id",
                (owner,),
            ).fetchone()["id"]
            c.execute(
                "UPDATE account_team_selection SET team_id=%s WHERE owner_id=%s", (another, owner)
            )
        else:
            if setting == "off":
                preferences["work"] = "off"
            elif setting == "channel":
                preferences["telegram"] = False
            else:
                hour = datetime.now(UTC).hour
                preferences |= {"timezone": "UTC", "quiet_from": hour, "quiet_to": (hour + 2) % 24}
            assert a.put("/api/v1/me/notification-preferences", json=preferences).is_success
        deliver(c, lambda *_: pytest.fail("Disabled notification reached the transport"))
        row = c.execute("SELECT state,next_due FROM notification_deliveries").fetchone()
        assert row["state"] == ("queued" if setting == "quiet" else "cancelled")
        if setting == "quiet":
            assert row["next_due"] > datetime.now(UTC)
