from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from starlette.concurrency import run_in_threadpool

from app.account.models import Owner
from app.api.identity import current_owner
from app.api.images import image_response, uploaded_image
from app.team import repository as repo
from app.team.models import Action, CreateTeam, Team, TeamData, TeamPage, Workspace

router = APIRouter(prefix="/api/v1", tags=["teams"])
Member = Annotated[Owner, Depends(current_owner)]
Version = Annotated[int, Query(ge=1)]


@router.get("/me/teams")
def list_teams(owner: Member) -> Workspace:
    return repo.list_own(owner.telegram_id)


@router.post("/me/teams", status_code=201)
def create(body: CreateTeam, owner: Member) -> Team:
    return repo.create(owner.telegram_id, body.kind)


@router.put("/me/teams/{tid}/active")
def activate(tid: UUID, owner: Member) -> Workspace:
    return repo.activate(owner.telegram_id, tid)


@router.get("/me/teams/{tid}")
def read(tid: UUID, owner: Member) -> Team:
    return repo.read(owner.telegram_id, tid)


@router.put("/me/teams/{tid}")
def save(tid: UUID, data: TeamData, version: Version, owner: Member) -> Team:
    return repo.save(owner.telegram_id, tid, version, data)


@router.post("/me/teams/{tid}/actions/{action}")
def action(tid: UUID, action: Action, version: Version, owner: Member) -> Team:
    return repo.transition(owner.telegram_id, tid, version, action)


@router.delete("/me/teams/{tid}")
def delete(tid: UUID, version: Version, owner: Member, confirm: bool = False) -> Workspace:
    return repo.delete(owner.telegram_id, tid, version, confirm)


@router.get("/me/teams/{tid}/logo")
def owner_logo(tid: UUID, owner: Member) -> Response:
    return image_response(repo.logo(tid, owner.telegram_id))


@router.put("/me/teams/{tid}/logo")
async def upload(tid: UUID, version: Version, request: Request, owner: Member) -> Team:
    await run_in_threadpool(repo.check_logo_upload, owner.telegram_id, tid, version)
    image = await uploaded_image(request)
    return await run_in_threadpool(repo.set_logo, owner.telegram_id, tid, version, image)


@router.delete("/me/teams/{tid}/logo")
def clear_logo(tid: UUID, version: Version, owner: Member) -> Team:
    return repo.set_logo(owner.telegram_id, tid, version, None)


@router.get("/teams/{tid}", dependencies=[Depends(current_owner)])
def published(tid: UUID) -> TeamPage:
    return repo.public_page(tid)


@router.get("/teams/{tid}/logo", dependencies=[Depends(current_owner)])
def published_logo(tid: UUID) -> Response:
    return image_response(repo.logo(tid))
