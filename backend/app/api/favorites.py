from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response

from app.account.models import Owner
from app.api.identity import current_owner
from app.favorites import repository as repo
from app.favorites.models import Batch, Kind, Mode, Search


def private_response(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


router = APIRouter(
    dependencies=[Depends(private_response)], prefix="/api/v1/me/favorites", tags=["favorites"]
)
Member = Annotated[Owner, Depends(current_owner)]


@router.get("/{mode}")
def listing(mode: Mode, owner: Member, q: Annotated[Search, Query()]):
    return repo.listing(owner.telegram_id, mode, q)


@router.post("/{mode}/states")
def states(mode: Mode, body: Batch, owner: Member):
    return repo.states(owner.telegram_id, mode, body.targets)


@router.delete("/{mode}/entries/{fid}", status_code=204)
def remove(mode: Mode, fid: UUID, owner: Member):
    repo.remove_entry(owner.telegram_id, mode, fid)
    return Response(status_code=204)


@router.post("/{mode}/entries/{fid}/undo", status_code=204)
def undo(mode: Mode, fid: UUID, owner: Member) -> Response:
    repo.undo(owner.telegram_id, mode, fid)
    return Response(status_code=204)


@router.put("/{mode}/{kind}/{tid}")
def save(mode: Mode, kind: Kind, tid: UUID, owner: Member):
    return repo.change(owner.telegram_id, mode, kind, tid, True)


@router.delete("/{mode}/{kind}/{tid}")
def unsave(mode: Mode, kind: Kind, tid: UUID, owner: Member):
    return repo.change(owner.telegram_id, mode, kind, tid, False)
