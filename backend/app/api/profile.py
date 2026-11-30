from typing import Annotated

from fastapi import APIRouter, Depends
from psycopg import OperationalError

from app.account.models import Participant
from app.api.errors import ApiError
from app.api.identity import current_owner
from app.profile.models import LIMITS, Profile, ProfileResult
from app.profile.repository import fetch_profile, save_profile

router = APIRouter(prefix="/api/v1/me", tags=["profile"])
Owner = Annotated[Participant, Depends(current_owner)]


@router.get("/profile")
def get_profile(owner: Owner) -> ProfileResult:
    try:
        profile = fetch_profile(owner.telegram_id)
    except OperationalError:
        raise ApiError(503, "profile_unavailable", "Профиль временно недоступен.") from None
    return ProfileResult(profile=profile, suggested_name=owner.name[: LIMITS.name])


@router.put("/profile")
def put_profile(owner: Owner, value: Profile) -> ProfileResult:
    try:
        save_profile(owner.telegram_id, value)
    except OperationalError:
        raise ApiError(503, "profile_unavailable", "Профиль временно недоступен.") from None
    return ProfileResult(profile=value, suggested_name=owner.name[: LIMITS.name])
