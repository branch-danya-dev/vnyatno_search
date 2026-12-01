from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from pydantic import AwareDatetime, Field, model_validator

from app.account.models import Owner
from app.api.identity import current_owner
from app.communication import agreements, context, deadlines, rooms, views
from app.communication.capacity import missing
from app.core.fields import Fields, has_visible_text
from app.team.repository import transaction


def private_response(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


router = APIRouter(
    prefix="/api/v1/communication", tags=["communication"], dependencies=[Depends(private_response)]
)
Member = Annotated[Owner, Depends(current_owner)]
Mode = Literal["work", "hire"]
Kind = Literal["offer", "resume", "team", "case"]
Page = Annotated[int, Query(ge=1, le=100000)]
Cursor = Annotated[int, Query(ge=0)]
Note = Annotated[str, Field(max_length=4000)]


class Message(Fields):
    text: Note
    key: UUID

    @model_validator(mode="after")
    def visible(self):
        if not has_visible_text(self.text):
            raise ValueError("Введите сообщение.")
        return self


class Start(Message):
    kind: Kind
    target: UUID
    mode: Mode
    interaction: UUID | None = None


class Action(Fields):
    action: Literal[
        "accept",
        "answer",
        "later",
        "decline",
        "withdraw",
        "close",
        "mute",
        "block",
        "report",
        "resume",
        "agree",
    ]
    text: Note = ""
    due: AwareDatetime | None = None
    muted: bool = False
    message_id: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def visible(self):
        if self.action in ("answer", "report") and not has_visible_text(self.text):
            raise ValueError("Введите текст.")
        return self


class Capacity(Fields):
    slots: int
    paused: bool


class Agreement(Fields):
    title: Annotated[str, Field(min_length=1, max_length=150)]
    description: Annotated[str, Field(max_length=1000)] = ""
    responsible: Literal["me", "peer"]
    due: AwareDatetime


class Update(Fields):
    action: Literal["confirm", "reschedule", "done", "cancel"]
    due: AwareDatetime | None = None
    revision: int = Field(ge=1)


class Read(Fields):
    through: int = Field(ge=1)


@router.get("/source/{kind}/{target}")
def source(kind: Kind, target: UUID, owner: Member):
    with transaction() as conn:
        r = context.lookup(conn, kind, target)
        if not r:
            raise missing()
        return context.public(conn, kind, target) | {"own": r["owner"] == owner.telegram_id}


@router.get("/capacity/{mode}")
def capacity(mode: Mode, owner: Member):
    return views.availability(owner.telegram_id, mode)


@router.put("/capacity/{mode}")
def configure(mode: Mode, body: Capacity, owner: Member):
    return views.availability(owner.telegram_id, mode, body)


@router.get("/rooms")
def index(
    owner: Member,
    mode: Mode = "work",
    bucket: Literal["all", "requests", "active", "closed"] = "all",
    direction: Literal["all", "in", "out"] = "all",
    q: Annotated[str, Query(max_length=120)] = "",
    page: Page = 1,
):
    return views.listing(owner.telegram_id, mode, bucket, direction, q, page)


@router.post("/rooms", status_code=201)
def start(body: Start, owner: Member):
    return rooms.start(owner.telegram_id, body)


@router.get("/rooms/{rid}")
def room(rid: UUID, owner: Member):
    return views.detail(owner.telegram_id, rid)


@router.post("/rooms/{rid}/actions")
def act(rid: UUID, body: Action, owner: Member):
    return rooms.transition(owner.telegram_id, rid, body)


@router.get("/rooms/{rid}/messages")
def timeline(rid: UUID, owner: Member, after: Cursor | None = None, before: Cursor | None = None):
    return views.timeline(owner.telegram_id, rid, after, before)


@router.post("/rooms/{rid}/messages", status_code=201)
def send(rid: UUID, body: Message, owner: Member):
    return rooms.send(owner.telegram_id, rid, body)


@router.post("/rooms/{rid}/read")
def read(rid: UUID, body: Read, owner: Member):
    views.mark(owner.telegram_id, rid, body.through)
    return {"ok": True}


@router.post("/rooms/{rid}/agreements", status_code=201)
def propose(rid: UUID, body: Agreement, owner: Member):
    return agreements.change(owner.telegram_id, rid, body)


@router.post("/rooms/{rid}/agreements/{aid}")
def update(rid: UUID, aid: UUID, body: Update, owner: Member):
    return agreements.change(owner.telegram_id, rid, body, aid)


@router.get("/interactions/{iid}")
def formal(iid: UUID, owner: Member):
    return deadlines.formal(owner.telegram_id, iid)


@router.post("/interactions/{iid}")
def formal_action(iid: UUID, body: Action, owner: Member):
    return deadlines.formal(owner.telegram_id, iid, body)


@router.get("/badge/{mode}")
def badge(mode: Mode, owner: Member):
    return views.badge(owner.telegram_id, mode)
