from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from starlette.concurrency import run_in_threadpool

from app.account.models import Owner
from app.api.identity import current_owner
from app.portfolio import media
from app.portfolio import repository as repo
from app.portfolio.models import Action, Attachments, CaseData, Search

router = APIRouter(prefix="/api/v1", tags=["portfolio"])
Member = Annotated[Owner, Depends(current_owner)]
Version = Annotated[int, Query(ge=1)]
Listing = Annotated[Search, Query()]
OWN = "/me/portfolio/cases"
CASE = OWN + "/{cid}"
CV = "/me/resumes/{rid}/portfolio"


@router.get(OWN)
def mine(owner: Member, q: Listing):
    return repo.listing(owner.telegram_id, q, "mine")


@router.post(OWN, status_code=201)
def create(owner: Member):
    return repo.create(owner.telegram_id)


@router.get(CASE)
def read_private(cid: UUID, owner: Member):
    return repo.get(owner.telegram_id, cid, True)


@router.put(CASE)
def save(
    cid: UUID,
    data: CaseData,
    version: Version,
    owner: Member,
    step: Annotated[int | None, Query(ge=0, le=5)] = None,
):
    return repo.save(owner.telegram_id, cid, version, data, step)


@router.post(CASE + "/actions/{action}")
def transition(cid: UUID, action: Action, version: Version, owner: Member, confirm: bool = False):
    return repo.act(owner.telegram_id, cid, version, action, confirm)


@router.delete(CASE, status_code=204)
def delete(cid: UUID, version: Version, owner: Member, confirm: bool = False):
    repo.remove(owner.telegram_id, cid, version, confirm)
    return Response(status_code=204)


@router.post(CASE + "/media", status_code=201)
async def upload(cid: UUID, version: Version, owner: Member, request: Request):
    await run_in_threadpool(media.check, owner.telegram_id, cid, version)
    content = await media.receive(request)
    return await run_in_threadpool(media.store, owner.telegram_id, cid, version, *content)


@router.delete(CASE + "/media/{aid}", status_code=204)
def discard(cid: UUID, aid: UUID, version: Version, owner: Member):
    media.discard(owner.telegram_id, cid, aid, version)
    return Response(status_code=204)


@router.get("/portfolio/cases/{cid}/media/{aid}")
def asset(cid: UUID, aid: UUID, owner: Member, thumb: bool = False):
    item = media.read(owner.telegram_id, cid, aid, thumb)
    return Response(
        item["body"],
        media_type=item["mime"],
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": "inline; filename="
            + ("image.jpg" if item["mime"] == "image/jpeg" else "video.mp4"),
        },
    )


@router.get("/portfolio/cases/{cid}")
def read_public(cid: UUID, owner: Member):
    return repo.get(owner.telegram_id, cid)


@router.get("/discovery/cases")
def search(owner: Member, q: Listing):
    return repo.listing(owner.telegram_id, q)


@router.get("/portfolio/cases/{cid}/author")
def author_cases(cid: UUID, owner: Member, q: Listing):
    return repo.listing(owner.telegram_id, q, "author", cid)


@router.get(CV)
def attached(rid: UUID, owner: Member):
    return repo.links(owner.telegram_id, rid)


@router.put(CV)
def attach(rid: UUID, data: Attachments, owner: Member):
    return repo.links(owner.telegram_id, rid, data)


@router.get("/resumes/{rid}/portfolio")
def public_portfolio(rid: UUID, owner: Member, q: Listing):
    return repo.listing(owner.telegram_id, q, "resume", rid)


@router.get("/interactions/{iid}/portfolio")
def candidate_portfolio(iid: UUID, owner: Member, q: Listing):
    return repo.listing(owner.telegram_id, q, "interaction", iid)
