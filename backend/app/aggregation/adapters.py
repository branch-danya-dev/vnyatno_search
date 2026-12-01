"""Reviewed adapters only. Test fixtures require a separate deployment switch."""

import json
import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlencode

from app.aggregation.network import SourceError, fetch
from app.aggregation.partner import load_partner


@dataclass
class Page:
    rows: list
    more: bool
    watermark: str | None = None
    next_cursor: str | None = None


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
            v = item.get("vacancy", {}) if isinstance(item, dict) else {}
            if not isinstance(v, dict):
                rows.append({})
                continue
            # Import factual fields only. Drop contacts and third-party descriptions.
            url = v.get("vac_url") or ""
            if url.startswith("http://trudvsem.ru/"):
                url = "https://" + url[7:]
            rows.append(
                {
                    "id": v.get("id"),
                    "title": v.get("job-name"),
                    "employer": (v.get("company") or {}).get("name"),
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


def jobicy(source, cursor, mode, token):
    params = {"count": 20 if mode == "sample" else 50}
    if token:
        params["cursor"] = token
    data = fetch("https://jobicy.com/api/jobs?" + urlencode(params), ["jobicy.com"])
    if not isinstance(data, dict) or data.get("success") is not True:
        raise SourceError("api_status")
    try:
        jobs = data["jobs"]
        if not isinstance(jobs, list) or len(jobs) != data["jobCount"] or len(jobs) > 100:
            raise ValueError()
        next_token = data.get("nextCursor")
        more = bool(data["hasMore"] and mode != "sample")
        if more and (
            not jobs
            or not isinstance(next_token, str)
            or len(next_token) > 1200
            or next_token == token
        ):
            raise ValueError()
        rows = []
        for j in jobs:
            if not isinstance(j, dict):
                rows.append({})
                continue
            types = j.get("jobTypeSlugs") or []
            rows.append(
                {
                    "id": j.get("id"),
                    "title": j.get("jobTitle"),
                    "employer": j.get("companyName"),
                    "url": j.get("url"),
                    "canonical": j.get("url"),
                    "brief": j.get("jobExcerpt"),
                    "location": j.get("jobGeo"),
                    "direction": ", ".join(j.get("jobIndustry") or []),
                    "experience": j.get("jobLevel"),
                    "work_format": "remote",
                    "employment": {
                        "full-time": "full",
                        "part-time": "part",
                        "contract": "contract",
                    }.get(types[0])
                    if len(types) == 1
                    else None,
                    "minimum": j.get("salaryMin"),
                    "maximum": j.get("salaryMax"),
                    "currency": j.get("salaryCurrency"),
                    "unit": {
                        "yearly": "год",
                        "annual": "год",
                        "hourly": "час",
                        "monthly": "месяц",
                    }.get(str(j.get("salaryPeriod")).lower()),
                    "published": j.get("pubDate"),
                }
            )
        return Page(rows, more, next_cursor=next_token)
    except (KeyError, AttributeError, TypeError, ValueError):
        raise SourceError("vacancy_schema") from None


def partner(source, cursor, mode, watermark):
    return Page(*load_partner(source, cursor, mode, watermark))


ADAPTERS = {
    "partner": partner,
    "partner_delta": partner,
    "trudvsem": trudvsem,
    "jobicy": jobicy,
    "fixture": fixture,
}
