from copy import deepcopy

import pytest

from app.account.models import TelegramUser
from app.account.repository import start_session


@pytest.mark.anyio
@pytest.mark.parametrize(
    "kind,patch,path,fragment",
    [
        ("job", {"tasks": "private-marker" * 600}, ["tasks"], "6000"),
        ("job", {"required_skills": "x" * 6001}, ["required_skills"], "6000"),
        ("job", {"schedule": "x" * 251}, ["schedule"], "250"),
        ("job", {"reply_time": "x" * 251}, ["reply_time"], "250"),
        ("job", {"steps": [{"duration": "x" * 251}]}, ["steps", 0, "duration"], "250"),
        ("job", {"steps": [{"purpose": "x" * 6001}]}, ["steps", 0, "purpose"], "6000"),
        ("job", {"salary": {"bonus": "x" * 6001}}, ["salary", "bonus"], "6000"),
        ("job", {"assignment": {"terms": "x" * 6001}}, ["assignment", "terms"], "6000"),
        ("job", {"assignment": {"amount": "12.345"}}, ["assignment", "amount"], "двух"),
        ("job", {"salary": {"minimum": "100000000000000"}}, ["salary", "minimum"], "14"),
        ("job", {"salary": {"currency": "RUBB"}}, ["salary", "currency"], "три"),
        ("project", {"deliverable": "x" * 6001}, ["deliverable"], "6000"),
        (
            "project",
            {"payments": [{"kind": "equity", "terms": "x" * 6001}]},
            ["payments", 0, "terms"],
            "6000",
        ),
    ],
)
async def test_offer_rejected_edit_identifies_field_and_keeps_saved_draft(
    client, owners, kind, patch, path, fragment
):
    token = start_session(TelegramUser(id=owners[0], first_name="Тест"), 600).access_token
    headers = {"Authorization": "Bearer " + token}
    team = await client.post("/api/v1/me/teams", headers=headers, json={"kind": "organization"})
    base = f"/api/v1/me/teams/{team.json()['id']}/offers"
    created = await client.post(base, headers=headers, json={"kind": kind})
    row = created.json()
    item = f"{base}/{row['id']}"
    data = deepcopy(row["data"])
    data.update(patch)
    response = await client.put(item, params={"version": 1}, headers=headers, json=data)
    assert response.status_code == 422
    error = response.json()["error"]
    assert error.get("fields"), error
    assert error["fields"][0]["path"] == path
    assert fragment in error["fields"][0]["message"]
    assert "private-marker" not in response.text
    assert "input" not in error["fields"][0] and "ctx" not in error["fields"][0]
    assert (await client.get(item, headers=headers)).json() == row


@pytest.mark.anyio
async def test_offer_unknown_property_is_not_reflected(client, owners):
    token = start_session(TelegramUser(id=owners[0], first_name="Тест"), 600).access_token
    response = await client.put(
        "/api/v1/me/teams/00000000-0000-4000-8000-000000000001/offers/"
        "00000000-0000-4000-8000-000000000002?version=1",
        headers={"Authorization": "Bearer " + token},
        json={"kind": "job", "private-marker": "private-value"},
    )
    assert response.status_code == 422
    assert "private-marker" not in response.text and "private-value" not in response.text
