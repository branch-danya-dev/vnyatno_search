from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response

from app.account.models import Owner
from app.api.identity import current_owner
from app.api.images import image_response
from app.discovery import repository
from app.discovery.models import (
    OfferCard,
    OfferQuery,
    PublicResume,
    Results,
    ResumeCard,
    ResumeQuery,
    Sources,
)

router = APIRouter(prefix="/api/v1", tags=["discovery"])
Member = Annotated[Owner, Depends(current_owner)]


@router.get("/discovery/offers")
def offers(filters: Annotated[OfferQuery, Query()], owner: Member) -> Results[OfferCard]:
    return repository.find(filters, owner.telegram_id)


@router.get("/discovery/resumes")
def resumes(filters: Annotated[ResumeQuery, Query()], owner: Member) -> Results[ResumeCard]:
    return repository.find(filters, owner.telegram_id)


@router.get("/discovery/sources")
def sources(owner: Member) -> Sources:
    return repository.sources(owner.telegram_id)


@router.get("/resumes/{rid}", dependencies=[Depends(current_owner)])
def resume(rid: UUID) -> PublicResume:
    return repository.public_resume(rid)


@router.get("/resumes/{rid}/photo", dependencies=[Depends(current_owner)])
def photo(rid: UUID) -> Response:
    return image_response(repository.public_photo(rid))
