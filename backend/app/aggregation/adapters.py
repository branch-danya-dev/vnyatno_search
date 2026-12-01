"""Reviewed adapters only. Test fixtures require a separate deployment switch."""

import json
import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlencode

from app.aggregation.network import SourceError, fetch


@dataclass
class Page:
    rows: list
    more: bool
    watermark: str | None = None


def trudvsem(source, cursor, mode, watermark):
    params = {"offset": cursor, "limit": 100}
    data = fetch(
        "https://opendata.trudvsem.ru/api/v1/vacancies?" + urlencode(params),
        ["opendata.trudvsem.ru"],
    )
    if not isinstance(data, dict) or data.get("status") != "200" and data.get("status") != 200:
        raise SourceError("api_status")
    try:
        vacancies = data["results"]["vacancies"]
        total = int(data["meta"]["total"])
        if (
            not isinstance(vacancies, list)
            or len(vacancies) > 100
            or total < 0
            or (not vacancies and cursor * 100 < total)
        ):
            raise ValueError()
        rows = []
        for item in vacancies:
            v = item["vacancy"]
            # Import factual fields only. Drop contacts and third-party descriptions.
            url = v["vac_url"]
            if url.startswith("http://trudvsem.ru/"):
                url = "https://" + url[7:]
            rows.append(
                {
                    "id": v["id"],
                    "title": v["job-name"],
                    "employer": v["company"]["name"],
                    "url": url,
                    "canonical": url,
                    "location": (v.get("region") or {}).get("name"),
                    "employment": v.get("employment"),
                    "work_format": v.get("schedule"),
                    "minimum": v.get("salary_min") or None,
                    "maximum": v.get("salary_max") or None,
                    "currency": v.get("currency"),
                    "published": v.get("creation-date"),
                    "direction": (v.get("category") or {}).get("specialisation"),
                }
            )
        return Page(rows, (cursor + 1) * 100 < total and mode != "sample")
    except (KeyError, AttributeError, TypeError, ValueError):
        raise SourceError("vacancy_schema") from None


def fixture(source, cursor, mode, watermark):
    if os.getenv("AGGREGATION_FIXTURES") != "1" or source not in ("fixture-a", "fixture-b"):
        raise SourceError("adapter_disabled")
    path = Path(os.environ["AGGREGATION_FIXTURE_DIR"]) / (source + ".json")
    if path.stat().st_size > 4_000_000:
        raise SourceError("response_limit")
    data = json.loads(path.read_bytes())
    if data.get("error"):
        raise SourceError("temporary", 1)
    pages = data["pages"] if mode != "delta" else data.get("changes", data["pages"])
    return Page(pages[cursor], cursor + 1 < len(pages), data.get("watermark"))


ADAPTERS = {"trudvsem": trudvsem, "fixture": fixture}
