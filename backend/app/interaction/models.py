import re
from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StringConstraints, field_validator

from app.core.fields import Fields

Side = Literal["candidate", "employer"]
Action = Literal["review", "accept", "decline", "withdraw", "close", "complete"]
Direction = Literal["application", "invitation"]
Bucket = Literal["all", "applications", "invitations", "new", "reviewing", "discussion", "history"]
Note = Annotated[str, StringConstraints(max_length=1000)]
ACTIVE = ("pending", "reviewing", "discussion")


class Create(Fields):
    direction: Direction
    offer_id: UUID
    resume_id: UUID
    team_id: UUID
    offer_revision: int = Field(ge=1)
    resume_revision: int = Field(ge=1)
    request_id: UUID
    confirmed: Literal[True]
    message: Note = ""


class Transition(Fields):
    action: Action
    version: int = Field(ge=1)
    note: Note = ""
    share_resume_revision: int | None = Field(default=None, ge=1)


class Contact(Fields):
    version: int = Field(ge=1)
    username: str | None

    @field_validator("username")
    @classmethod
    def validate_username(cls, value):
        if value is None:
            return None
        name = value.removeprefix("@")
        if not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_]{3,30}[a-zA-Z0-9]", name):
            raise ValueError("Invalid Telegram username")
        return name


def actions(row, side):
    status = row["status"]
    sender = "candidate" if row["direction"] == "application" else "employer"
    if status in ("pending", "reviewing"):
        if sender == side:
            return ["withdraw"]
        review = ["review"] if side == "employer" and status == "pending" else []
        return [*review, "accept", "decline"]
    if status == "discussion":
        return ["close"] if row[side + "_confirmed"] else ["complete", "close"]
    return []


NUMBERS = {
    "одного": "1",
    "один": "1",
    "одна": "1",
    "одной": "1",
    "два": "2",
    "двух": "2",
    "две": "2",
    "три": "3",
    "трех": "3",
    "четыре": "4",
    "пять": "5",
    "пяти": "5",
    "семь": "7",
}


def deadline(text, start):
    value = text.strip().lower().replace("ё", "е").strip(" .")
    value = {"неделя": "1 неделя", "сутки": "1 день"}.get(value, value)
    value = re.sub(r"\b[а-я]+\b", lambda m: NUMBERS.get(m[0], m[0]), value)
    match = re.fullmatch(
        r"(?:(?:в течение|до|за|через)\s+)?(?:\d+\s*[-–—]\s*)?(\d{1,3})\s*"
        r"(?:(рабоч\w*|календарн\w*)\s+)?(час\w*|ч\.?|день|дня|дней|дн\.?|сут\w*|недел\w*)",
        value,
    )
    if not match:
        return None
    n, modifier, unit = int(match[1]), match[2] or "", match[3]
    if modifier.startswith("рабоч"):
        if not unit.startswith(("д", "сут")):
            return None
        result = start
        while n:
            result += timedelta(days=1)
            n -= result.weekday() < 5
        return result
    if unit.startswith("ч"):
        return start + timedelta(hours=n)
    return start + timedelta(days=n * (7 if unit.startswith("недел") else 1))
