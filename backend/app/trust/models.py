from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, Field, StringConstraints

from app.core.fields import Fields, has_visible_text


def required_text(value):
    if not has_visible_text(value):
        raise ValueError("Expected visible text")
    return value


Type = Literal[
    "external", "offer", "resume", "team", "portfolio_case", "interaction", "participant"
]
Kind = Literal["report", "verification", "appeal"]
Short = Annotated[
    str, StringConstraints(min_length=3, max_length=600), AfterValidator(required_text)
]
Explanation = Annotated[
    str, StringConstraints(min_length=3, max_length=2000), AfterValidator(required_text)
]
Common = {"inaccurate", "fraud", "spam", "abuse", "privacy", "other"}
Categories = {
    "external": Common | {"fake", "pay", "selection", "assignment", "rights"},
    "offer": Common | {"fake", "pay", "selection", "assignment", "rights"},
    "resume": Common | {"rights"},
    "portfolio_case": Common | {"rights"},
    "team": Common | {"rights", "fake"},
    "interaction": Common | {"pay", "selection", "assignment", "fake"},
    "participant": Common | {"pay", "selection", "assignment"},
}


class Report(Fields):
    kind: Type
    target: UUID
    category: str = Field(max_length=32)
    description: str = Field(default="", max_length=2000)
    interaction_id: UUID | None = None


class Verification(Fields):
    evidence: Explanation


class Message(Fields):
    text: Explanation


class Decision(Fields):
    action: Literal[
        "reviewing",
        "awaiting_information",
        "confirmed",
        "rejected",
        "closed",
        "verified",
        "revoked",
        "upheld",
        "overturned",
    ]
    version: int = Field(ge=1)
    reason: Short
    scope: Literal["", "organization", "representative", "project"] = ""


class Measure(Fields):
    kind: Literal[
        "warning", "hide", "publication", "applications", "invitations", "suspend_team", "account"
    ]
    version: int = Field(ge=1)
    reason: Short
    ends_at: datetime | None = None


class Reason(Fields):
    reason: Short


class RoleChange(Fields):
    role: Literal["member", "moderator", "admin"]
