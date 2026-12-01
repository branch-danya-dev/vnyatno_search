from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.account.models import Owner
from app.api.identity import current_owner
from app.interaction import repository as repo
from app.interaction import views
from app.interaction.models import Bucket, Contact, Create, Transition

router = APIRouter(prefix="/api/v1", tags=["interactions"])
Member = Annotated[Owner, Depends(current_owner)]
Page = Annotated[int, Query(ge=1, le=1000000)]
Size = Annotated[int, Query(ge=1, le=50)]
TEAM = "/me/teams/{tid}/offers/{oid}/interactions"


@router.get("/interactions/options")
def options(
    owner: Member,
    offer_id: UUID | None = None,
    resume_id: UUID | None = None,
    availability_only: bool = False,
):
    return repo.options(owner.telegram_id, offer_id, resume_id, availability_only)


@router.post("/interactions")
def create(body: Create, owner: Member):
    return repo.create(owner.telegram_id, body)


@router.get("/me/interactions")
def mine(owner: Member, bucket: Bucket = "all", page: Page = 1, size: Size = 20):
    return views.list_rows(owner.telegram_id, bucket, page, size)


@router.get(TEAM)
def candidates(
    tid: UUID, oid: UUID, owner: Member, bucket: Bucket = "all", page: Page = 1, size: Size = 20
):
    return views.list_rows(owner.telegram_id, bucket, page, size, tid, oid)


@router.get("/me/interactions/counts")
def counts(owner: Member, team_id: UUID | None = None):
    return views.counters(owner.telegram_id, team_id)


@router.get("/interactions/{iid}")
def detail(iid: UUID, owner: Member):
    return views.detail(owner.telegram_id, iid)


@router.post("/interactions/{iid}/actions")
def action(iid: UUID, body: Transition, owner: Member):
    return repo.transition(owner.telegram_id, iid, body)


@router.put("/interactions/{iid}/contact")
def contact(iid: UUID, body: Contact, owner: Member):
    return repo.contact(owner.telegram_id, iid, body)


@router.post("/interactions/{iid}/seen")
def seen(iid: UUID, through: Annotated[int, Query(ge=1)], owner: Member):
    return views.seen(owner.telegram_id, iid, through)
