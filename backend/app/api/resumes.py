from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from starlette.concurrency import run_in_threadpool

from app.account.models import Owner
from app.api.identity import current_owner
from app.api.images import image_response, uploaded_image
from app.resume import repository as repo
from app.resume.models import Action, Resume, ResumeData, ResumeSummary

router = APIRouter(prefix="/api/v1/me/resumes", tags=["resumes"])
Member = Annotated[Owner, Depends(current_owner)]
Version = Annotated[int, Query(ge=1)]


@router.get("")
def list_resumes(owner: Member) -> list[ResumeSummary]:
    return repo.list_own(owner.telegram_id)


@router.post("", status_code=201)
def create(owner: Member) -> Resume:
    return repo.create(owner.telegram_id, owner.display_name)


@router.get("/collection")
def collection(owner: Member):
    return repo.collection(owner.telegram_id)


@router.get("/{rid}")
def read(rid: UUID, owner: Member) -> Resume:
    return repo.read(owner.telegram_id, rid)


@router.put("/{rid}")
def save(
    rid: UUID,
    version: Version,
    data: ResumeData,
    owner: Member,
    step: Annotated[int | None, Query(ge=0, le=5)] = None,
) -> Resume:
    return repo.save(owner.telegram_id, rid, version, data, step)


@router.post("/{rid}/actions/{action}")
def act(rid: UUID, version: Version, action: Action, owner: Member) -> Resume:
    return repo.transition(owner.telegram_id, rid, version, action)


@router.delete("/{rid}", status_code=204)
def delete(rid: UUID, version: Version, owner: Member, confirm: bool = False) -> Response:
    repo.remove(owner.telegram_id, rid, version, confirm)
    return Response(status_code=204)


@router.get("/{rid}/photo")
def photo(rid: UUID, owner: Member) -> Response:
    return image_response(repo.get_photo(owner.telegram_id, rid))


@router.put("/{rid}/photo")
async def upload(rid: UUID, version: Version, request: Request, owner: Member) -> Resume:
    image = await uploaded_image(request)
    return await run_in_threadpool(repo.set_photo, owner.telegram_id, rid, version, image)


@router.delete("/{rid}/photo")
def clear_photo(rid: UUID, version: Version, owner: Member) -> Resume:
    return repo.set_photo(owner.telegram_id, rid, version, None)
