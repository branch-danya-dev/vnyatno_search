import pytest
from test_discovery import catalog as catalog
from test_trust import actors as actors
from test_trust import owners as owners
from test_trust import schema as schema


@pytest.mark.anyio
async def test_moderation_event_has_authorized_link_and_generic_content(actors, catalog):
    hit, _ = actors
    evidence = "Личные материалы подтверждения"
    case = await hit(
        "POST", "/teams/" + catalog["team"] + "/verification", "source", {"evidence": evidence}, 201
    )
    await hit(
        "POST",
        "/staff/requests/" + case["id"] + "/decision",
        "moderator",
        {
            "action": "awaiting_information",
            "reason": "Проверены доступные сведения.",
            "version": case["revision"],
        },
    )
    path = "/api/v1/me/notifications"
    notes = await hit("GET", path, "source")
    n = next(n for n in notes if n["kind"] == "verification")
    content = await hit("GET", path + "/" + n["id"], "source")
    assert content["items"] == [
        {"title": "Изменился статус верификации.", "path": "/trust/requests/" + case["id"]}
    ]
    assert evidence not in str(notes) + str(content)
    await hit("GET", path + "/" + n["id"], "third", code=404)
    await hit("POST", path + "/" + n["id"] + "/read", "source")
    assert (await hit("GET", path + "/count", "source"))["unread"] == 0
    service = "/api/v1/trust/staff/notifications"
    await hit("GET", service, "third", code=403)
    await hit("POST", service, "moderator", {"action": "pause"}, 403)
    await hit("POST", service, "admin", {"action": "pause"})
    assert (await hit("GET", service, "moderator"))["paused"]
    await hit("POST", service, "admin", {"action": "resume"})
    assert not (await hit("GET", service, "admin"))["paused"]
