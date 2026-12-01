import hashlib
import json
import re
import unicodedata
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from html.parser import HTMLParser
from urllib.parse import urlsplit

from app.aggregation.network import SourceError, link


class Plain(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.hidden += 1

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self.hidden = max(0, self.hidden - 1)

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def clean(value, size=240):
    if not isinstance(value, (str, int, float)):
        return ""
    text = str(value)[:24000]
    if "<" in text or "&" in text:
        p = Plain()
        p.feed(text)
        p.close()
        text = " ".join(p.parts)
    text = " ".join(text.replace("\x00", " ").split())
    text = text.encode("utf-8", "replace").decode("utf-8")
    text = re.sub(r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|(?<!\w)(?:\+7|8)[ ()\d-]{9,17}\d", "", text)
    return unicodedata.normalize("NFC", text).strip()[:size]


def timestamp(value):
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value))
        return dt.astimezone(UTC) if dt.tzinfo else dt.replace(tzinfo=UTC)
    except (ValueError, OverflowError):
        raise SourceError("invalid_date") from None


def amount(value):
    if value is None or value == "":
        return None
    try:
        n = Decimal(str(value).replace(" ", "").replace(",", "."))
        if not n.is_finite() or n < 0 or n >= 10**14 or n != n.quantize(Decimal("0.01")):
            raise ValueError()
        return format(n, "f")
    except (ValueError, InvalidOperation):
        raise SourceError("invalid_pay") from None


def digest(values):
    return hashlib.sha256(
        json.dumps(values, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()


def normalize(row, source, hosts):
    if not isinstance(row, dict):
        raise SourceError("record")
    raw = row.get("id")
    key = str(raw).strip() if type(raw) in (str, int) else ""
    if not key or len(key) > 220 or any(unicodedata.category(c) in ("Cc", "Cs") for c in key):
        raise SourceError("external_id")
    if row.get("closed") is True:
        return {"key": key, "closed": True}
    url = link(row.get("url"), hosts)
    apply = link(row.get("apply_url"), hosts)
    title, employer = clean(row.get("title")), clean(row.get("employer"))
    if not title or not employer or not url:
        raise SourceError("required_fields")
    fields = {"title": title}
    content = {}
    complete_content = True
    for k in (
        "brief",
        "description",
        "responsibilities",
        "requirements",
        "required_skills",
        "location",
        "experience",
        "direction",
    ):
        value = row.get(k)
        val = clean(value, 24000)
        if isinstance(value, str) and len(value) > 24000:
            complete_content = False
        if val:
            content[k] = val.casefold()
            fields[k] = val[
                : 3000 if k in ("description", "responsibilities", "requirements") else 600
            ]
    for k, mapping in (
        (
            "work_format",
            {
                "remote": "remote",
                "удаленная": "remote",
                "дистанционная": "remote",
                "hybrid": "hybrid",
                "гибрид": "hybrid",
                "office": "office",
                "в офисе": "office",
            },
        ),
        (
            "employment",
            {
                "full": "full",
                "полная занятость": "full",
                "part": "part",
                "частичная занятость": "part",
                "contract": "contract",
                "project": "project",
            },
        ),
    ):
        v = mapping.get(clean(row.get(k)).lower().replace("ё", "е"))
        if v:
            fields[k] = v
    lo, hi = amount(row.get("minimum")), amount(row.get("maximum"))
    if lo is not None or hi is not None:
        if lo and hi and Decimal(lo) > Decimal(hi):
            raise SourceError("salary_range")
        raw = clean(row.get("currency")).upper()
        currency = {"РУБ": "RUB", "РУБ.": "RUB", "RUR": "RUB", "₽": "RUB"}.get(raw, raw)
        fields["salary"] = {
            "minimum": lo,
            "maximum": hi,
            "currency": currency if re.fullmatch("[A-Z]{3}", currency) else None,
            "unit": row.get("unit")
            if row.get("unit") in ("час", "смена", "день", "неделя", "месяц", "год")
            else "",
            "tax": row.get("tax") if row.get("tax") in ("gross", "net") else None,
        }
    canonical = link(row.get("canonical"), hosts)
    # A stable original link and compatible known terms, or an exact substantial job description.
    basis = [
        employer.casefold(),
        title.casefold(),
        fields.get("location", "").casefold(),
        fields.get("salary"),
        fields.get("work_format"),
        fields.get("employment"),
    ]
    body = content.get("description", "")
    if canonical:
        path = urlsplit(canonical)
        identity = ["canonical", path.hostname, path.path, path.query, basis]
    elif complete_content and len(body) >= 160 and fields.get("location") and fields.get("salary"):
        # Display truncation must not turn different duties or requirements into duplicates.
        identity = ["content", content, basis]
    else:
        identity = ["listing", source, key]
    return {
        "key": key,
        "closed": False,
        "employer": employer,
        "fields": fields,
        "url": url,
        "apply": apply,
        "group": digest(identity),
        "shared": identity[0] != "listing",
        "original": bool(row.get("original")),
        "published": timestamp(row.get("published")),
        "deadline": timestamp(row.get("deadline")),
    }
