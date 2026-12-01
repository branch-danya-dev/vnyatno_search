"""Reviewed partner feed configuration. Entries require publisher permission and a field mapping."""

import json
from dataclasses import dataclass
from email.utils import parsedate_to_datetime
from urllib.parse import urlencode
from xml.etree import ElementTree

from app.aggregation.network import SourceError, read_bytes


@dataclass(frozen=True)
class Feed:
    endpoint: str
    hosts: tuple[str, ...]
    format: str
    fields: tuple[tuple[str, str], ...]
    original: bool = False


# Keys correspond to reviewed source codes in migrations; staff never supplies a URL.
FEEDS: dict[str, Feed] = {}


def parse(payload, feed):
    try:
        text = payload.decode("utf-8-sig")
        if feed.format == "json":
            page = json.loads(text)
            items = page["items"]
            more = page.get("more", False)
            mark = page.get("watermark")
        elif feed.format in ("xml", "rss"):
            if (
                "\x00" in text
                or "<!DOCTYPE" in text.upper()
                or "<!ENTITY" in text.upper()
                or text.count("<") > 40000
            ):
                raise SourceError("xml_structure")
            root = ElementTree.fromstring(text)
            if (feed.format == "rss" and root.tag != "rss") or (
                feed.format == "xml" and root.tag != "vacancies"
            ):
                raise SourceError("xml_structure")
            nodes = root.findall("./channel/item" if feed.format == "rss" else "./vacancy")
            items = [{child.tag: child.text for child in node} for node in nodes]
            more = False
            mark = None
        else:
            raise SourceError("feed_format")
        if (
            not isinstance(items, list)
            or len(items) > 1000
            or not isinstance(more, bool)
            or (more and not items)
        ):
            raise SourceError("page_limit")
        if mark is not None and (not isinstance(mark, str) or len(mark) > 200):
            raise SourceError("watermark")
        rows = []
        for item in items:
            row = {local: item.get(remote) for local, remote in feed.fields}
            if feed.format == "rss" and row.get("published"):
                row["published"] = parsedate_to_datetime(row["published"]).isoformat()
            if isinstance(row.get("closed"), str):
                row["closed"] = row["closed"].lower() == "true"
            row["original"] = feed.original
            rows.append(row)
        return rows, more, mark
    except (
        ValueError,
        AttributeError,
        KeyError,
        TypeError,
        RecursionError,
        ElementTree.ParseError,
    ):
        raise SourceError("feed_schema") from None


def load_partner(code, cursor, mode, watermark):
    if code not in FEEDS:
        raise SourceError("unconfigured")
    feed = FEEDS[code]
    params = {}
    if feed.format == "json":
        params["page"] = cursor + 1
        if mode == "delta" and watermark:
            params["since"] = watermark
    url = feed.endpoint + ("?" + urlencode(params) if params else "")
    return parse(read_bytes(url, feed.hosts), feed)
