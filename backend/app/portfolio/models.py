import re
from datetime import date
from typing import Annotated, Literal
from uuid import UUID, uuid4

from pydantic import Field, StringConstraints, field_validator, model_validator

from app.api.errors import ApiError
from app.core.fields import Fields, has_visible_text, validate_web_link

Short = Annotated[str, StringConstraints(max_length=180)]
Long = Annotated[str, StringConstraints(max_length=6000)]
Link = Annotated[str, StringConstraints(max_length=2048)]
State = Literal["ongoing", "finished"]
Action = Literal["publish", "unpublish", "archive", "restore"]
# Normalization expands a character to at most three bytes (C++ / C#).
# This keeps the complete document below PostgreSQL's 1 MiB lexeme-data limit.
MAX_DOCUMENT_CHARS = 250_000


class Node(Fields):
    id: UUID = Field(default_factory=uuid4)


class Text(Node):
    kind: Literal["text"]
    purpose: Literal["result"] | None = Field(default=None, exclude_if=lambda value: value is None)
    text: Long = ""


class Measure(Node):
    kind: Literal["metric"]
    title: Short = ""
    value: Short = ""
    unit: Short = ""
    note: Long = ""


class Address(Node):
    url: Link = ""
    caption: Short = ""

    @field_validator("url")
    @classmethod
    def web_only(cls, v):
        return validate_web_link(v) if v else v


class Website(Address):
    kind: Literal["link"]


class Movie(Address):
    kind: Literal["video"]
    asset: UUID | None = None

    @model_validator(mode="after")
    def single_source(self):
        if self.url and self.asset:
            raise ValueError("Choose one video source")
        return self


class Picture(Node):
    kind: Literal["image"]
    asset: UUID | None = None
    caption: Short = ""


class Gallery(Node):
    kind: Literal["gallery"]
    assets: list[UUID] = Field(default_factory=list, max_length=12)
    caption: Short = ""


Block = Annotated[Text | Measure | Website | Movie | Picture | Gallery, Field(discriminator="kind")]


class Stage(Node):
    kind: Literal["stage"]
    title: Short = ""
    period: Short = ""
    text: Long = ""
    blocks: list[Block] = Field(default_factory=list, max_length=40)


class CaseData(Fields):
    author: Short = ""
    title: Short = ""
    summary: Annotated[str, StringConstraints(max_length=1800)] = ""
    direction: Short = ""
    skills: list[Short] = Field(default_factory=list, max_length=35)
    role: Short = ""
    period: Short = ""
    work_state: State = "ongoing"
    cover: UUID | None = None
    blocks: list[
        Annotated[
            Text | Measure | Website | Movie | Picture | Gallery | Stage,
            Field(discriminator="kind"),
        ]
    ] = Field(default_factory=list, max_length=100)

    def nodes(self):
        for block in self.blocks:
            yield block
            if isinstance(block, Stage):
                yield from block.blocks

    @model_validator(mode="after")
    def structure(self):
        ids = [node.id for node in self.nodes()]
        if len(ids) > 160 or len(ids) != len(set(ids)):
            raise ValueError("At most 160 distinct elements")
        return self

    def sources(self):
        refs = [(self.cover, "image/jpeg")] if self.cover else []
        for b in self.nodes():
            if isinstance(b, (Picture, Movie)) and b.asset:
                refs.append((b.asset, "video/mp4" if isinstance(b, Movie) else "image/jpeg"))
            if isinstance(b, Gallery):
                refs.extend((a, "image/jpeg") for a in b.assets)
        return refs

    def document(self):
        values = [self.author, self.title, self.summary, self.direction, self.role, *self.skills]
        for b in self.nodes():
            values.extend(v for k, v in b if k not in ("kind", "url") and isinstance(v, str))
        return " ".join(values)


def meaningful(b):
    if isinstance(b, Stage):
        return has_visible_text(b.title) and (has_visible_text(b.text) or bool(b.blocks))
    if isinstance(b, Text):
        return has_visible_text(b.text)
    if isinstance(b, Measure):
        return has_visible_text(b.title) and bool(
            re.fullmatch(r"[+−-]?(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[.,]\d+)?", b.value)
        )
    if isinstance(b, Website):
        return bool(b.url)
    if isinstance(b, Movie):
        return bool(b.url or b.asset)
    if isinstance(b, Picture):
        return b.asset is not None
    return bool(b.assets)


def indexable(data):
    if len(data.document()) > MAX_DOCUMENT_CHARS:
        raise ApiError(
            422,
            "case_too_large",
            "В кейсе слишком много текста. Сократите общий объём полей, блоков и этапов "
            "до 250 000 символов.",
        )


def publishable(data):
    indexable(data)
    for value, label in [
        (data.title, "название"),
        (data.author, "публичное имя автора"),
        (data.summary, "описание"),
        (data.direction, "направление"),
        (data.role, "роль автора"),
    ]:
        if not has_visible_text(value):
            raise ApiError(422, "case_incomplete", f"Заполните поле «{label}».")
    if not data.blocks or not all(meaningful(b) for b in data.nodes()):
        raise ApiError(
            422, "case_incomplete", "Добавьте содержательный блок и заполните пустые элементы."
        )


class Attachments(Fields):
    ids: list[UUID] = Field(max_length=60)
    version: int = Field(ge=1)

    @field_validator("ids")
    @classmethod
    def distinct(cls, v):
        if len(v) != len(set(v)):
            raise ValueError("Duplicate case")
        return v


class Search(Fields):
    q: Annotated[str, StringConstraints(max_length=160)] = ""
    direction: Short = ""
    skill: Short = ""
    state: State | None = None
    visual: bool | None = None
    since: date | None = None
    until: date | None = None
    source: UUID | None = None
    sort: Literal["relevance", "new"] = "relevance"
    page: int = Field(default=1, ge=1, le=1000000)
    size: int = Field(default=16, ge=1, le=50)

    @model_validator(mode="after")
    def date_range(self):
        if self.since and self.until and self.since > self.until:
            raise ValueError("Invalid publication date range")
        return self
