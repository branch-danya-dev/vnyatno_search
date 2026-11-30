from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from starlette.concurrency import run_in_threadpool

from app.account.models import Owner
from app.api.errors import ApiError
from app.api.identity import current_owner
from app.resume import repository as repo
from app.resume.models import Action, Resume, ResumeData, ResumeSummary
from app.resume.photos import FORMATS, MAX_BYTES, sanitize

router = APIRouter(prefix="/api/v1/me/resumes", tags=["resumes"])
Member = Annotated[Owner, Depends(current_owner)]
Version = Annotated[int, Query(ge=1)]


@router.get("")
def list_resumes(owner: Member) -> list[ResumeSummary]:
    return repo.list_own(owner.telegram_id)


@router.post("", status_code=201)
def create(owner: Member) -> Resume:
    return repo.create(owner.telegram_id, owner.display_name)


@router.get("/{rid}")
def read(rid: UUID, owner: Member) -> Resume:
    return repo.read(owner.telegram_id, rid)


@router.put("/{rid}")
def save(rid: UUID, version: Version, data: ResumeData, owner: Member) -> Resume:
    return repo.save(owner.telegram_id, rid, version, data)


@router.post("/{rid}/actions/{action}")
def act(rid: UUID, version: Version, action: Action, owner: Member) -> Resume:
    return repo.transition(owner.telegram_id, rid, version, action)


@router.delete("/{rid}", status_code=204)
def delete(rid: UUID, version: Version, owner: Member, confirm: bool = False) -> Response:
    repo.remove(owner.telegram_id, rid, version, confirm)
    return Response(status_code=204)


@router.get("/{rid}/photo")
def photo(rid: UUID, owner: Member) -> Response:
    return Response(
        repo.get_photo(owner.telegram_id, rid),
        media_type="image/jpeg",
        headers={"X-Content-Type-Options": "nosniff"},
    )


@router.put("/{rid}/photo")
async def upload(rid: UUID, version: Version, request: Request, owner: Member) -> Resume:
    mime = request.headers.get("content-type", "").split(";")[0].lower()
    if mime not in FORMATS:
        raise ApiError(415, "photo_format", "Поддерживаются JPEG и PNG.")
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > MAX_BYTES:
            raise ApiError(413, "photo_too_large", "Максимальный размер фотографии — 5 МБ.")
        raw.extend(chunk)
    image = await run_in_threadpool(sanitize, bytes(raw), mime)
    return await run_in_threadpool(repo.set_photo, owner.telegram_id, rid, version, image)


@router.delete("/{rid}/photo")
def clear_photo(rid: UUID, version: Version, owner: Member) -> Resume:
    return repo.set_photo(owner.telegram_id, rid, version, None)
