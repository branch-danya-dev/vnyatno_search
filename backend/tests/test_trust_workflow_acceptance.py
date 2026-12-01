import pytest
from test_trust import actors as actors
from test_trust import catalog as catalog
from test_trust import owners as owners
from test_trust import run
from test_trust import schema as schema


@pytest.mark.anyio
async def test_open_appeal_can_be_resolved_after_measure_was_separately_cancelled(actors, catalog):
    hit, _ = actors
    report = await hit(
        "POST",
        "/reports",
        body={"kind": "offer", "target": catalog["top"], "category": "pay"},
        code=201,
    )
    path = "/staff/requests/" + report["id"]
    await hit(
        "POST",
        path + "/decision",
        "moderator",
        {"action": "confirmed", "version": 1, "reason": "Условия подтверждены."},
    )
    measure = await hit(
        "POST",
        path + "/measures",
        "moderator",
        {"kind": "hide", "version": 2, "reason": "Условия требуют исправления."},
        201,
    )
    appeal = await hit(
        "POST",
        "/limits/" + measure["id"] + "/appeal",
        "source",
        {"text": "Материалы исправлены, прошу пересмотреть."},
        201,
    )
    await hit(
        "POST",
        "/staff/limits/" + measure["id"] + "/cancel",
        "admin",
        {"reason": "Независимая проверка завершена, доступ восстановлен."},
    )
    result = await hit(
        "POST",
        "/staff/requests/" + appeal["id"] + "/decision",
        "moderator",
        {"action": "overturned", "version": 1, "reason": "Мера отменена, обращение удовлетворено."},
    )
    assert result["status"] == "overturned" and result["revision"] == 2
    assert (
        run(
            "SELECT count(*) FROM trust_events WHERE limit_id=%s AND action='cancelled'",
            measure["id"],
        )[0][0]
        == 1
    )
    assert (await hit("GET", "/requests/" + appeal["id"], "source"))["history"][-1][
        "status"
    ] == "overturned"
    await hit(
        "POST",
        "/staff/limits/" + measure["id"] + "/cancel",
        "admin",
        {"reason": "Повторная отмена не создаёт новое событие."},
        409,
    )
    await hit("GET", "/api/v1/offers/" + catalog["top"])


@pytest.mark.anyio
async def test_decision_requires_a_visible_reason(actors, catalog):
    hit, _ = actors
    report = await hit(
        "POST",
        "/reports",
        body={"kind": "offer", "target": catalog["top"], "category": "pay"},
        code=201,
    )
    await hit(
        "POST",
        "/staff/requests/" + report["id"] + "/decision",
        "moderator",
        {"action": "rejected", "version": 1, "reason": "\u200b\u200b\u200b"},
        422,
    )
    assert (await hit("GET", "/requests/" + report["id"]))["status"] == "submitted"


@pytest.mark.anyio
async def test_verification_requires_visible_evidence(actors, catalog):
    hit, _ = actors
    await hit(
        "POST",
        "/teams/" + catalog["team"] + "/verification",
        "source",
        {"evidence": "\u200b\u200b\u200b"},
        422,
    )
    assert (await hit("GET", "/requests", "source"))["items"] == []
