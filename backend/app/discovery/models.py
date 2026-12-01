from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StringConstraints, model_validator

from app.core.fields import Fields
from app.offer.models import Cash, Payment
from app.resume.models import ResumeData

Text = Annotated[str, StringConstraints(max_length=100)]
Period = Literal["час", "смена", "день", "неделя", "месяц", "год"]
Count = Annotated[int, Field(ge=0, le=1000000)]


class Query(Fields):
    q: Annotated[str, StringConstraints(max_length=160)] = ""
    page: int = Field(default=1, ge=1, le=1000000)
    size: int = Field(default=20, ge=1, le=50)
    sort: Literal["relevance", "new", "pay"] = "relevance"
    source: UUID | None = None
    direction: Text = ""
    location: Text = ""
    salary: Decimal | None = Field(default=None, ge=0, max_digits=16, decimal_places=2)
    currency: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")
    tax: Literal["gross", "net"] | None = None
    period: Period | None = None
    since: date | None = None
    until: date | None = None
    no_experience: bool | None = None

    @model_validator(mode="after")
    def comparable(self):
        if self.since and self.until and self.since > self.until:
            raise ValueError("Invalid publication dates")
        if (self.salary is not None or self.sort == "pay") and not (
            self.currency and self.tax and self.period
        ):
            raise ValueError("Comparable pay requires currency, taxes and period")
        return self


class OfferQuery(Query):
    skills: Text = ""
    origin: str = Field(default="", pattern=r"^[a-z0-9-]{0,60}$")
    include_unknown_pay: bool = False
    kind: Literal["job", "project"] | None = None
    employment: Literal["full", "part", "project", "contract"] | None = None
    work_format: Literal["office", "hybrid", "remote"] | None = None
    salary_mode: Literal["possible", "guaranteed"] = "possible"
    experience: Text = ""
    min_steps: Count | None = None
    max_steps: Count | None = None
    assignment: Literal["none", "present", "paid", "unpaid"] | None = None
    reply_time: Text = ""
    project_model: (
        Literal["fixed", "hourly", "regular", "result", "equity", "revenue", "unpaid", "combined"]
        | None
    ) = None

    @model_validator(mode="after")
    def ranges(self):
        if (
            self.min_steps is not None
            and self.max_steps is not None
            and self.min_steps > self.max_steps
        ):
            raise ValueError("Invalid stage range")
        if self.kind == "project" or self.project_model:
            if self.salary is not None or self.tax or self.period or self.sort == "pay":
                raise ValueError("Salary rules apply only to jobs")
        if self.kind == "job" and self.project_model:
            raise ValueError("Project pay model requires a project")
        return self


class ResumeQuery(Query):
    case_terms: Text = ""
    employment: Literal["full", "part", "project", "internship", "temporary"] | None = None
    work_format: Literal["office", "hybrid", "remote", "field"] | None = None
    skills: Text = ""
    min_months: Count | None = None
    max_months: Count | None = None
    level: Text = ""
    relocation: bool | None = None
    language: Text = ""
    salary_state: Literal["known", "none"] | None = None

    @model_validator(mode="after")
    def ranges(self):
        if (
            self.min_months is not None
            and self.max_months is not None
            and self.min_months > self.max_months
        ):
            raise ValueError("Invalid experience range")
        if self.salary_state == "none" and (
            self.salary is not None
            or self.sort == "pay"
            or self.tax
            or self.currency
            or self.period
        ):
            raise ValueError("Missing salary cannot be compared")
        return self


class Choice(Fields):
    id: UUID
    title: str


class Sources(Fields):
    resumes: list[Choice]
    offers: list[Choice]


class TaskSummary(Fields):
    kind: Literal["none", "paid", "unpaid"] | None = None
    amount: str | None = None
    currency: str | None = None


class CardSalary(Cash):
    tax: str | None = None


class OfferCard(Fields):
    reasons: list[str] = Field(default_factory=list)
    external_source: str | None = None
    source_name: str | None = None
    location: str | None = None
    response_pct: int | None = None
    id: UUID
    title: str
    team_name: str
    kind: Literal["job", "project"]
    salary: CardSalary | None
    payments: list[Payment]
    work_format: str | None
    employment: str | None
    brief: str
    step_count: int
    assignment: TaskSummary
    published_at: datetime | None


class ResumeCard(Fields):
    reasons: list[str] = Field(default_factory=list)
    id: UUID
    first_name: str
    last_name: str
    position: str
    salary: int | None
    currency: str
    tax: str
    salary_period: str | None
    experience_months: int
    no_experience: bool
    skills: list[str]
    formats: list[str]
    employment: list[str]
    has_photo: bool
    published_at: datetime


class PublicResume(Fields):
    id: UUID
    data: ResumeData
    experience_months: int
    has_photo: bool
    published_at: datetime


class Results[T](Fields):
    total: int
    page: int
    size: int
    items: list[T]
