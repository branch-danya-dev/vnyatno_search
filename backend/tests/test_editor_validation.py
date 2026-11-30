import pytest

from app.account.models import TelegramUser
from app.account.repository import start_session

pytestmark = pytest.mark.anyio


def auth(owner):
    return {
        "Authorization": "Bearer "
        + start_session(TelegramUser(id=owner, first_name="Ира"), 600).access_token
    }


@pytest.mark.parametrize("kind", ["resume", "organization", "startup", "project"])
@pytest.mark.parametrize(
    "blank", ["\u200b", "\ufeff\u200d\u2060", "\u3164\u2800", "\u0301", "\u00a0 \n"]
)
async def test_invisible_required_fields_cannot_publish_or_replace_published(
    client, owners, kind, blank
):
    headers = auth(owners[0])
    base = "/api/v1/me/" + ("resumes" if kind == "resume" else "teams")
    created = await client.post(
        base, headers=headers, **({} if kind == "resume" else {"json": {"kind": kind}})
    )
    assert created.status_code == 201
    row = created.json()
    path = base + "/" + row["id"]
    if kind == "resume":
        valid = row["data"] | dict(
            first_name="Ира",
            last_name="Ли",
            position="C++ разработчик",
            skills=["SQL"],
            employment=["full"],
            formats=["remote"],
        )
        required = ["first_name", "last_name", "position"]
    else:
        valid = row["data"] | dict(
            name="Команда 🚀", activity="Разработка", brief="Создаём продукты"
        )
        required = ["name", "activity", "brief"]
        if kind != "organization":
            valid |= {
                "goal": "Запустить продукт",
                "stage": "idea" if kind == "startup" else "concept",
            }
            required.append("goal")
    for field in required:
        saved = await client.put(
            path, headers=headers, params={"version": row["revision"]}, json=valid | {field: blank}
        )
        assert saved.status_code == 200  # Incomplete drafts remain editable.
        row = saved.json()
        publish = await client.post(
            path + "/actions/publish", headers=headers, params={"version": row["revision"]}
        )
        assert publish.status_code == 422
        assert (await client.get(path, headers=headers)).json()["status"] == "draft"
    row = (
        await client.put(path, headers=headers, params={"version": row["revision"]}, json=valid)
    ).json()
    published = await client.post(
        path + "/actions/publish", headers=headers, params={"version": row["revision"]}
    )
    assert published.status_code == 200
    row = published.json()
    for field in required:
        assert (
            await client.put(
                path,
                headers=headers,
                params={"version": row["revision"]},
                json=valid | {field: blank},
            )
        ).status_code == 422
    assert (await client.get(path, headers=headers)).json()["data"] == valid


async def test_visible_description_can_satisfy_team_publication(client, owners):
    headers = auth(owners[0])
    base = "/api/v1/me/teams"
    row = (await client.post(base, headers=headers, json={"kind": "organization"})).json()
    path = base + "/" + row["id"]
    data = row["data"] | {
        "name": "日本語",
        "activity": "پروژه\u200cها",
        "brief": "\u200b",
        "description": "Описание",
    }
    row = (await client.put(path, headers=headers, params={"version": 1}, json=data)).json()
    assert (
        await client.post(
            path + "/actions/publish", headers=headers, params={"version": row["revision"]}
        )
    ).status_code == 200


@pytest.mark.parametrize(
    "kind,patch,expected_path,fragment",
    [
        ("resume", {"about": "private-marker" + "x" * 4001}, ["about"], "4000"),
        ("organization", {"description": "private-marker" + "x" * 4001}, ["description"], "4000"),
        ("startup", {"goal": "private-marker" + "x" * 4001}, ["goal"], "4000"),
        (
            "project",
            {"website": "https://private-marker:password@example.org"},
            ["website"],
            "HTTP",
        ),
        ("resume", {"education": [{"year": 2101}]}, ["education", 0, "year"], "2100"),
        (
            "resume",
            {"experience": [{"start": "2025-02", "end": "2024-01"}]},
            ["experience", 0],
            "Начало",
        ),
        ("organization", {"founded_year": 12.5}, ["founded_year"], "целое"),
    ],
)
async def test_validation_identifies_field_and_reason_without_input(
    client, owners, kind, patch, expected_path, fragment
):
    base = "/api/v1/me/" + ("resumes" if kind == "resume" else "teams")
    data = patch if kind == "resume" else patch | {"kind": kind}
    response = await client.put(
        base + "/00000000-0000-4000-8000-000000000000?version=1", headers=auth(owners[0]), json=data
    )
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["fields"][0]["path"] == expected_path
    assert fragment in error["fields"][0]["message"]
    assert "private-marker" not in response.text and "password" not in response.text
    assert "input" not in error["fields"][0] and "ctx" not in error["fields"][0]
