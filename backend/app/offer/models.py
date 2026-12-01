from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StringConstraints

from app.api.errors import ApiError
from app.core.fields import Fields

Kind = Literal["job", "project"]
Status = Literal["draft", "published", "paused", "closed", "archived"]
Action = Literal[
    "publish", "unpublish", "pause", "resume", "close", "archive", "restore", "renew", "duplicate"
]
Short = Annotated[str, StringConstraints(max_length=250)]
Text = Annotated[str, StringConstraints(max_length=6000)]
Amount = Annotated[str, StringConstraints(pattern=r"^(0|[1-9][0-9]{0,13})(\.[0-9]{1,2})?$")]
Currency = Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$")]


class CreateOffer(Fields):
    kind: Kind


class Cash(Fields):
    minimum: Amount | None = None
    maximum: Amount | None = None
    currency: Currency | None = None
    unit: Short = ""


class Salary(Cash):
    tax: Literal["gross", "net"] | None = None
    trial: Literal["none", "same", "other"] | None = None
    trial_min: Amount | None = None
    trial_max: Amount | None = None
    bonus: Text = ""


class Payment(Fields):
    kind: Literal["fixed", "hourly", "regular", "result", "equity", "revenue", "unpaid"]
    cash: Cash | None = None
    terms: Text = ""
    no_guarantee: bool = False


class Step(Fields):
    name: Short = ""
    purpose: Text = ""
    duration: Short = ""
    format: Short = ""


class Assignment(Fields):
    kind: Literal["none", "paid", "unpaid"] | None = None
    purpose: Text = ""
    duration: Short = ""
    description: Text = ""
    terms: Text = ""
    amount: Amount | None = None
    currency: Currency | None = None


class Common(Fields):
    title: Short = ""
    direction: Short = ""
    brief: Text = ""
    description: Text = ""
    openings: int | None = Field(default=None, ge=1)
    tasks: Text = ""
    duties: Text = ""
    required_skills: Text = ""
    preferred_skills: Text = ""
    experience: Text = ""
    no_experience: bool = False
    level: Short = ""
    employment: Literal["full", "part", "contract", "project"] | None = None
    work_format: Literal["office", "remote", "hybrid"] | None = None
    location: Short = ""
    schedule: Short = ""
    workload: Short = ""
    relocation: bool | None = None
    duration: Short = ""
    conditions: Text = ""
    reply_time: Short = ""
    steps: list[Step] = Field(default_factory=list)
    assignment: Assignment = Field(default_factory=Assignment)


class Job(Common):
    kind: Literal["job"]
    salary: Salary = Field(default_factory=Salary)


class Project(Common):
    kind: Literal["project"]
    deliverable: Text = ""
    payments: list[Payment] = Field(default_factory=list, max_length=7)


OfferData = Annotated[Job | Project, Field(discriminator="kind")]


class Page(Fields):
    team_id: UUID
    team_name: str
    data: OfferData
    published_at: datetime | None
    expires_at: datetime | None


class Offer(Page):
    id: UUID
    team_status: Literal["draft", "published", "archived"]
    status: Status
    expired: bool
    revision: int
    created_at: datetime
    updated_at: datetime
    closed_at: datetime | None


def positive(value):
    return value is not None and Decimal(value) > 0


def valid_range(low, high):
    return positive(low) and positive(high) and Decimal(low) <= Decimal(high)


def valid_cash(cash):
    return cash and valid_range(cash.minimum, cash.maximum) and cash.currency and cash.unit


def validate_publication(data: OfferData):
    def require(value, message):
        if not value:
            raise ApiError(422, "incomplete_offer", message)

    require(
        data.title and data.direction and (data.brief or data.description),
        "Укажите название, направление и описание предложения.",
    )
    require(data.employment and data.work_format, "Выберите занятость и формат работы.")
    if data.work_format in {"office", "hybrid"}:
        require(data.location, "Укажите местоположение для работы в офисе.")
    if isinstance(data, Job):
        salary = data.salary
        require(
            valid_cash(salary) and salary.tax,
            "Укажите гарантированную зарплату от и до, валюту, период и налоги.",
        )
        require(salary.trial, "Укажите условия испытательного срока.")
        if salary.trial == "other":
            require(
                valid_range(salary.trial_min, salary.trial_max),
                "Укажите гарантированную вилку на испытательном сроке.",
            )
    else:
        require(data.deliverable, "Опишите конкретный результат проекта.")
        kinds = {p.kind for p in data.payments}
        require(
            kinds and len(kinds) == len(data.payments),
            "Раскройте разные компоненты вознаграждения.",
        )
        require(
            "unpaid" not in kinds or len(kinds) == 1, "Участие без оплаты указывается отдельно."
        )
        for p in data.payments:
            if p.kind in {"equity", "revenue"}:
                require(
                    p.terms and p.cash is None, "Раскройте размер доли или механизм её определения."
                )
            elif p.kind == "unpaid":
                require(
                    p.no_guarantee and p.cash is None,
                    "Подтвердите отсутствие гарантированной оплаты.",
                )
            else:
                require(valid_cash(p.cash), "Укажите сумму или вилку, валюту и единицу расчёта.")
        if kinds <= {"equity", "revenue", "unpaid"}:
            require(
                data.employment in {"contract", "project"},
                "Для штатной занятости нужна гарантированная оплата.",
            )
    require(data.reply_time, "Укажите срок первого ответа.")
    require(
        data.steps and all(s.name and s.purpose and s.duration and s.format for s in data.steps),
        "Опишите название, цель, длительность и формат каждого этапа отбора.",
    )
    test = data.assignment
    require(test.kind, "Укажите, предусмотрено ли тестовое задание.")
    if test.kind != "none":
        require(
            test.purpose and test.duration and test.description and test.terms,
            "Раскройте цель, длительность, описание и условия оплаты задания.",
        )
    if test.kind == "paid":
        require(positive(test.amount) and test.currency, "Укажите сумму и валюту оплаты задания.")
    elif test.amount is not None or test.currency is not None:
        raise ApiError(422, "assignment_payment", "Сумма относится только к оплачиваемому заданию.")
