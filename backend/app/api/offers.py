from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response

from app.account.models import Owner
from app.api.identity import current_owner
from app.offer import repository as repo
from app.offer.models import Action, CreateOffer, Offer, OfferData, Page

router = APIRouter(prefix="/api/v1", tags=["offers"])
OWN = "/me/teams/{tid}/offers"
Member = Annotated[Owner, Depends(current_owner)]
Version = Annotated[int, Query(ge=1)]


@router.get(OWN)
def listing(tid: UUID, owner: Member) -> list[Offer]:
    return repo.listing(owner.telegram_id, tid)


@router.post(OWN, status_code=201)
def create(tid: UUID, body: CreateOffer, owner: Member) -> Offer:
    return repo.create(owner.telegram_id, tid, body.kind)


@router.get(OWN + "/{oid}")
def read(tid: UUID, oid: UUID, owner: Member) -> Offer:
    return repo.read(owner.telegram_id, tid, oid)


@router.put(OWN + "/{oid}")
def save(tid: UUID, oid: UUID, version: Version, body: OfferData, owner: Member) -> Offer:
    return repo.save(owner.telegram_id, tid, oid, version, body)


@router.post(OWN + "/{oid}/actions/{action}")
def act(tid: UUID, oid: UUID, action: Action, version: Version, owner: Member) -> Offer:
    return repo.act(owner.telegram_id, tid, oid, version, action)


@router.delete(OWN + "/{oid}", status_code=204)
def remove(tid: UUID, oid: UUID, version: Version, owner: Member, confirm: bool = False):
    repo.remove(owner.telegram_id, tid, oid, version, confirm)
    return Response(status_code=204)


@router.get("/offers/{oid}", dependencies=[Depends(current_owner)])
def published(oid: UUID) -> Page:
    return repo.public(oid)
