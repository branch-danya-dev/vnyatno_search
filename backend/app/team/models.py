from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StringConstraints, field_validator

from app.api.errors import ApiError
from app.core.fields import Fields, has_visible_text, validate_web_link

Kind = Literal["organization", "startup", "project"]
Status = Literal["draft", "published", "archived"]
Action = Literal["publish", "unpublish", "archive", "restore"]
Text = Annotated[str, StringConstraints(max_length=200)]
Description = Annotated[str, StringConstraints(max_length=4000)]
Link = Annotated[str, StringConstraints(max_length=2000)]


class CreateTeam(Fields):
    kind: Kind


class Common(Fields):
    name: Text = ""
    activity: Text = ""
    brief: Annotated[str, StringConstraints(max_length=500)] = ""
    description: Description = ""
    location: Text = ""
    size: Text = ""
    website: Link = ""
    links: list[Link] = Field(default_factory=list, max_length=20)

    @field_validator("website")
    @classmethod
    def website_url(cls, value):
        return validate_web_link(value) if value else ""

    @field_validator("links")
    @classmethod
    def link_urls(cls, values):
        return list(dict.fromkeys(validate_web_link(link) for link in values))


class Organization(Common):
    kind: Literal["organization"]
    legal_name: Text = ""
    founded_year: int | None = Field(default=None, ge=1000, le=9999)
    industry: Text = ""


class Startup(Common):
    kind: Literal["startup"]
    goal: Description = ""
    stage: Literal["idea", "prototype", "mvp", "live", "scaling"] | None = None
    product: Description = ""


class Project(Common):
    kind: Literal["project"]
    goal: Description = ""
    stage: Literal["concept", "forming", "development", "testing", "launched"] | None = None
    project_description: Description = ""


TeamData = Annotated[Organization | Startup | Project, Field(discriminator="kind")]


class TeamPage(Fields):
    data: TeamData
    has_logo: bool


class Team(TeamPage):
    id: UUID
    status: Status
    revision: int
    created_at: datetime
    updated_at: datetime
    published_at: datetime | None


class Summary(Fields):
    id: UUID
    kind: Kind
    name: str
    brief: str
    status: Status
    revision: int
    has_logo: bool


class Workspace(Fields):
    teams: list[Summary]
    active_id: UUID | None


def require_publication(data: TeamData):
    needed = [
        (has_visible_text(data.name), "название"),
        (has_visible_text(data.activity), "направление деятельности"),
        (has_visible_text(data.brief) or has_visible_text(data.description), "описание"),
    ]
    if isinstance(data, Startup | Project):
        needed.extend([(has_visible_text(data.goal), "цель"), (data.stage, "стадию")])
    missing = [label for value, label in needed if not value]
    if missing:
        raise ApiError(422, "incomplete_team", "Укажите " + ", ".join(missing) + ".")
