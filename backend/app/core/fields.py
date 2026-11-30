from unicodedata import category
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, field_validator


def has_visible_text(value: str) -> bool:
    # Marks and formatting controls may accompany text, but cannot fill a required field alone.
    fillers = "\u115f\u1160\u3164\uffa0\u2800"
    return any(category(ch)[0] in "LNPS" and ch not in fillers for ch in value)


class Fields(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    @field_validator("*")
    @classmethod
    def postgres_text(cls, value):
        for item in value if isinstance(value, list) else (value,):
            if isinstance(item, str) and (
                "\0" in item or any(0xD800 <= ord(c) <= 0xDFFF for c in item)
            ):
                raise ValueError("Invalid text")
        return value


def validate_web_link(link: str) -> str:
    url = urlsplit(link)
    if (
        url.scheme not in {"http", "https"}
        or not url.hostname
        or url.username
        or url.password
        or "\\" in link
        or any(ch.isspace() for ch in link)
    ):
        raise ValueError("Expected a web link")
    return link
