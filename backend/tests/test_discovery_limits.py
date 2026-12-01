import os
import secrets
from pathlib import Path

import psycopg
import pytest
from psycopg import sql
from psycopg.types.json import Jsonb

from app.account.models import TelegramUser
from app.account.repository import start_session
from app.db.migrate import migrate
from app.resume.models import ResumeData


@pytest.mark.anyio
@pytest.mark.parametrize("kind", ["resume", "offer"])
@pytest.mark.parametrize(
    "text,query",
    [("a" * 3000, "a" * 100), ("я" * 1100, "я" * 100), ("C++" * 300, "C++")],
    ids=["ascii", "cyrillic", "expanded-cpp"],
)
async def test_long_allowed_text_can_publish_and_remain_searchable(
    client, owners, kind, text, query
):
    token = start_session(TelegramUser(id=owners[0], first_name="Тест"), 600).access_token
    headers = {"Authorization": "Bearer " + token}

    async def call(method, path, body=None, code=200):
        response = await client.request(method, path, json=body, headers=headers)
        assert response.status_code == code, response.text
        return response.json()

    title = f"TokenProbe{owners[0]}"
    if kind == "resume":
        row = await call("POST", "/api/v1/me/resumes", code=201)
        base = "/api/v1/me/resumes/" + row["id"]
        data = row["data"] | dict(
            first_name="Ира",
            last_name="Ли",
            position=title,
            about=text,
            employment=["full"],
            formats=["remote"],
        )
    else:
        team = await call("POST", "/api/v1/me/teams", {"kind": "organization"}, 201)
        team_path = "/api/v1/me/teams/" + team["id"]
        team = await call(
            "PUT",
            team_path + "?version=1",
            team["data"] | dict(name="Студия", activity="ИТ", brief="Сервис"),
        )
        await call("POST", team_path + "/actions/publish?version=" + str(team["revision"]))
        row = await call("POST", team_path + "/offers", {"kind": "job"}, 201)
        base = team_path + "/offers/" + row["id"]
        data = row["data"] | dict(
            title=title,
            direction="Разработка",
            description=text,
            employment="full",
            work_format="remote",
            reply_time="Два дня",
            salary=dict(
                minimum="100", maximum="200", currency="RUB", unit="месяц", tax="net", trial="none"
            ),
            steps=[dict(name="Встреча", purpose="Опыт", duration="Час", format="Видео")],
            assignment={"kind": "none"},
        )
    row = await call("PUT", base + "?version=1", data)
    published = await call("POST", base + "/actions/publish?version=" + str(row["revision"]))
    assert published["data"]["about" if kind == "resume" else "description"] == text
    catalog = "resumes" if kind == "resume" else "offers"
    found = await client.get(
        "/api/v1/discovery/" + catalog, params={"q": title + " " + query}, headers=headers
    )
    assert found.status_code == 200, found.text
    assert [r["id"] for r in found.json()["items"]] == [row["id"]]


@pytest.mark.skipif(os.environ.get("PROFILE_TEST_DATABASE") != "1", reason="isolated PostgreSQL")
@pytest.mark.parametrize("version", [6, 7], ids=["from-m5", "from-original-m6"])
def test_published_text_survives_discovery_upgrade(monkeypatch, version):
    schema = "m6_upgrade_" + secrets.token_hex(8)
    with psycopg.connect(autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        try:
            monkeypatch.setenv("PGOPTIONS", f"-c search_path={schema}")
            with psycopg.connect() as conn:
                conn.execute("CREATE TABLE schema_migrations(version text PRIMARY KEY)")
                folder = Path(__file__).parents[1] / "app/db/migrations"
                for script in sorted(folder.glob("*.sql")):
                    if int(script.stem.split("_")[0]) > version:
                        continue
                    conn.execute(script.read_text(encoding="utf-8"))
                    conn.execute("INSERT INTO schema_migrations VALUES (%s)", (script.stem,))
                if version == 7:
                    # Recreate the original M6 function and an index containing its lexemes.
                    conn.execute("""CREATE OR REPLACE FUNCTION discovery_vector(value text)
                        RETURNS tsvector LANGUAGE sql IMMUTABLE PARALLEL SAFE BEGIN ATOMIC
                        SELECT array_to_tsvector(discovery_words(value)); END;""")
                conn.execute("INSERT INTO participant_accounts(telegram_id) VALUES (6)")
                text = "я" * (1100 if version == 6 else 700)
                data = ResumeData(
                    first_name="Ира",
                    last_name="Ли",
                    position="Разработчик",
                    about=text,
                    employment=["full"],
                    formats=["remote"],
                ).model_dump()
                rid = conn.execute(
                    "INSERT INTO resumes(telegram_id,status,published_at,data) "
                    "VALUES (6,'published',now(),%s) RETURNING id",
                    (Jsonb(data),),
                ).fetchone()[0]
            migrate()
            migrate()
            with psycopg.connect() as conn:
                assert (
                    conn.execute(
                        "SELECT data FROM published_resumes WHERE id=%s", (rid,)
                    ).fetchone()[0]
                    == data
                )
                assert (
                    conn.execute(
                        "SELECT count(*) FROM published_resumes "
                        "WHERE search_doc @@ discovery_query(%s)",
                        ("я" * 100,),
                    ).fetchone()[0]
                    == 1
                )
                # Exercise the rebuilt GIN index with an exact lexeme, not only a prefix.
                conn.execute("SET enable_seqscan=off")
                assert (
                    conn.execute(
                        "SELECT id FROM resumes WHERE status='published' AND listed "
                        "AND resume_document(data) @@ %s::tsquery",
                        ("'" + text[:512] + "'",),
                    ).fetchone()[0]
                    == rid
                )
                assert conn.execute(
                    "SELECT discovery_vector(%s) @@ discovery_query(%s)", (text, text)
                ).fetchone()[0]
        finally:
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))
