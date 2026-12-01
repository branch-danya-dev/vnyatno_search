from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StringConstraints

from app.api.errors import ApiError
from app.core.fields import Fields

Mode = Literal["work", "hire"]
Kind = Literal["external", "offer", "resume", "portfolio_case"]
Category = Literal["all", "job", "project", "resume", "portfolio_case"]


class Target(Fields):
    kind: Kind
    id: UUID


class Batch(Fields):
    targets: list[Target] = Field(max_length=100)


class Search(Fields):
    category: Category = "all"
    q: Annotated[str, StringConstraints(max_length=160)] = ""
    sort: Literal["new", "old"] = "new"
    page: int = Field(default=1, ge=1, le=1_000_000)
    size: int = Field(default=16, ge=1, le=50)


def check_mode(mode, kind):
    if (mode == "work" and kind == "resume") or (
        mode == "hire" and kind in ("external", "offer", "job", "project")
    ):
        raise ApiError(422, "favorite_mode", "Этот тип материала недоступен в выбранном режиме.")
