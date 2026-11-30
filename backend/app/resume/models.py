from datetime import date, datetime
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from app.api.errors import ApiError

Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
LongText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000)]
Month = Annotated[str, StringConstraints(pattern=r"^(19|20)[0-9]{2}-(0[1-9]|1[0-2])$")]
Employment = Literal["full", "part", "project", "internship", "temporary"]
Format = Literal["office", "remote", "hybrid", "field"]
Status = Literal["draft", "published", "archived"]
Action = Literal["publish", "unpublish", "archive", "restore", "duplicate"]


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


class Experience(Fields):
    company: Text = ""
    role: Text = ""
    start: Month | None = None
    end: Month | None = None
    current: bool = False
    duties: LongText = ""
    results: LongText = ""

    @model_validator(mode="after")
    def valid_period(self):
        if self.current and self.end or self.start and self.end and self.start > self.end:
            raise ValueError("Invalid work period")
        return self


class Education(Fields):
    school: Text = ""
    subject: Text = ""
    level: Text = ""
    year: int | None = Field(default=None, ge=1900, le=2100)
    unfinished: bool = False


class Language(Fields):
    name: Text = ""
    level: Text = ""


class ResumeData(Fields):
    first_name: Text = ""
    last_name: Text = ""
    city: Text = ""
    about: LongText = ""
    position: Text = ""
    specialization: Text = ""
    level: Text = ""
    skills: list[Text] = Field(default_factory=list, max_length=50)
    salary: int | None = Field(default=None, ge=0, le=10**12)
    currency: str = Field(default="RUB", pattern="^[A-Z]{3}$")
    tax: Literal["gross", "net"] = "net"
    employment: list[Employment] = Field(default_factory=list, max_length=5)
    formats: list[Format] = Field(default_factory=list, max_length=4)
    relocation: bool | None = None
    no_experience: bool = False
    experience: list[Experience] = Field(default_factory=list, max_length=50)
    education: list[Education] = Field(default_factory=list, max_length=30)
    languages: list[Language] = Field(default_factory=list, max_length=30)
    certificates: list[Text] = Field(default_factory=list, max_length=50)
    links: list[Annotated[str, StringConstraints(max_length=2000)]] = Field(
        default_factory=list, max_length=20
    )
    extra: LongText = ""

    @field_validator("links")
    @classmethod
    def web_links(cls, links):
        for link in links:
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
        return links

    @model_validator(mode="after")
    def check_experience(self):
        if self.no_experience and self.experience:
            raise ValueError("Conflicting experience")
        return self


def ensure_publishable(data: ResumeData):
    def has_text(value: str) -> bool:
        return any(ch.isalnum() for ch in value)

    professional = (
        has_text(data.about)
        or any(has_text(skill) for skill in data.skills)
        or any(
            has_text(job.duties)
            or has_text(job.results)
            or (has_text(job.role) and has_text(job.company))
            for job in data.experience
        )
    )
    missing = [
        label
        for value, label in (
            (data.first_name, "имя"),
            (data.last_name, "фамилию"),
            (data.position, "желаемую должность"),
            (data.employment, "тип занятости"),
            (data.formats, "формат работы"),
            (
                professional,
                "навыки, опыт или описание о себе",
            ),
        )
        if not value
    ]
    if missing:
        raise ApiError(422, "incomplete_resume", "Укажите " + ", ".join(missing) + ".")


def experience_months(items: list[Experience], today: date) -> int:
    def index(value):
        return int(value[:4]) * 12 + int(value[5:])

    now = today.year * 12 + today.month
    periods = sorted(
        (index(x.start), now if x.current else min(now, index(x.end)))
        for x in items
        if x.start and (x.current or x.end)
    )
    total = 0
    last = 0
    for start, end in periods:
        total += max(0, end - max(start, last + 1) + 1)
        last = max(last, end)
    return total


class ResumeSummary(Fields):
    id: UUID
    status: Status
    revision: int
    position: str
    created_at: datetime
    updated_at: datetime
    published_at: datetime | None
    has_photo: bool


class Resume(ResumeSummary):
    data: ResumeData
    experience_months: int
