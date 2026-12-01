from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response

from app.account.models import Owner
from app.api.identity import current_owner
from app.trust import service
from app.trust.models import (
    Decision,
    Kind,
    Measure,
    Message,
    Reason,
    Report,
    RoleChange,
    Verification,
)


def private(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


router = APIRouter(prefix="/api/v1/trust", tags=["trust"], dependencies=[Depends(private)])
Member = Annotated[Owner, Depends(current_owner)]
Page = Annotated[int, Query(ge=1, le=1000000)]
Text = Annotated[str, Query(max_length=80)]


@router.get("/rules")
def rules(owner: Member):
    return service.rules(owner.telegram_id)


@router.put("/rules/{version}/ack")
def acknowledge(version: int, owner: Member):
    return service.rules(owner.telegram_id, version)


@router.get("/me")
def home(owner: Member):
    return service.home(owner.telegram_id)


@router.get("/teams/{tid}")
def team(tid: UUID, owner: Member):
    return service.team_info(owner.telegram_id, tid)


@router.post("/teams/{tid}/verification", status_code=201)
def verification(tid: UUID, body: Verification, owner: Member):
    return service.verification(owner.telegram_id, tid, body.evidence)


@router.post("/reports", status_code=201)
def report(body: Report, owner: Member):
    return service.report(owner.telegram_id, body)


@router.post("/limits/{lid}/appeal", status_code=201)
def appeal(lid: UUID, body: Message, owner: Member):
    return service.appeal(owner.telegram_id, lid, body.text)


@router.get("/requests")
def mine(owner: Member, page: Page = 1):
    return service.listing(owner.telegram_id, False, page=page)


@router.get("/requests/{rid}")
def own(rid: UUID, owner: Member):
    return service.detail(owner.telegram_id, rid, False)


@router.post("/requests/{rid}/reply")
def reply(rid: UUID, body: Message, owner: Member):
    return service.reply(owner.telegram_id, rid, body.text)


@router.get("/staff/requests")
def queue(owner: Member, kind: Kind | None = None, status: Text = "", q: Text = "", page: Page = 1):
    return service.listing(owner.telegram_id, True, kind, status, q, page)


@router.get("/staff/requests/{rid}")
def dossier(rid: UUID, owner: Member):
    return service.detail(owner.telegram_id, rid, True)


@router.post("/staff/requests/{rid}/decision")
def decide(rid: UUID, body: Decision, owner: Member):
    return service.decision(owner.telegram_id, rid, body)


@router.post("/staff/requests/{rid}/measures", status_code=201)
def measure(rid: UUID, body: Measure, owner: Member):
    return service.measure(owner.telegram_id, rid, body)


@router.post("/staff/limits/{lid}/cancel")
def cancel(lid: UUID, body: Reason, owner: Member):
    service.cancel(owner.telegram_id, lid, body.reason)
    return {"cancelled": True}


@router.get("/staff/limits")
def limits(owner: Member, page: Page = 1):
    return service.ledger(owner.telegram_id, page, True)


@router.get("/staff/audit")
def audit(owner: Member, page: Page = 1):
    return service.ledger(owner.telegram_id, page, False)


@router.put("/staff/roles/{account_id}")
def assign(account_id: int, body: RoleChange, owner: Member):
    return service.assign(owner.telegram_id, account_id, body.role)
