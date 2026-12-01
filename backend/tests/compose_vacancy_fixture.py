"""CI-only controlled publisher and worker invocation, via docker exec stdin."""

import json
import os
import sys
from pathlib import Path

import psycopg
from psycopg.rows import dict_row

from app.aggregation.worker import process

action, code = sys.argv[1:3]
if code not in ("fixture-a", "fixture-b"):
    raise ValueError("fixture")
os.environ.update(AGGREGATION_FIXTURES="1", AGGREGATION_FIXTURE_DIR="/tmp/m11-feed")
path = Path("/tmp/m11-feed") / (code + ".json")
path.parent.mkdir(exist_ok=True)
with psycopg.connect(autocommit=True, row_factory=dict_row) as conn:
    if action == "register":
        conn.execute(
            "INSERT INTO "
            "vacancy_sources(code,name,kind,official_url,adapter,domains,terms_url,"
            "material_scope,permission,gap_seconds) "
            "VALUES(%s,%s,'json','https://jobs.example.org','fixture','{jobs.example.org}','https://jobs.example.org/terms',"
            "'Синтетические вакансии для приёмки','confirmed',0)",
            (code, "Стенд " + code[-1].upper()),
        )
    elif action == "retry-due":
        conn.execute(
            "UPDATE vacancy_sources SET retry_at=now(),next_due=now() WHERE code=%s", (code,)
        )
    elif action == "run":
        print(json.dumps({"ok": process(conn, code, "full")}))
    else:

        def vacancy(key, title):
            return {
                "id": key,
                "title": title,
                "employer": "Тестовая мастерская",
                "location": "Казань",
                "url": "https://jobs.example.org/v/" + key,
                "minimum": 180000 if action == "update" else 140000,
                "currency": "RUB",
                "unit": "месяц",
                "tax": "gross",
                "work_format": "remote",
            }

        rows = (
            [
                vacancy("analysis", "Аналитик интеграций M11"),
                vacancy("support", "Инженер вакансий M11"),
            ]
            if code == "fixture-a"
            else [vacancy("second", "Координатор M11")]
        )
        if action == "close":
            rows[0] = {"id": "analysis", "closed": True}
        path.write_text(
            json.dumps({"error": action == "offline", "pages": [rows]}), encoding="utf-8"
        )
