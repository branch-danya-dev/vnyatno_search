from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field

from app.api.identity import verified_fields
from app.core.config import Settings, get_settings

router = APIRouter(prefix="/api/v1")


class Health(BaseModel):
    status: Literal["ok"] = "ok"


class TelegramCredentials(BaseModel):
    model_config = ConfigDict(extra="forbid")
    init_data: str = Field(min_length=1, max_length=16384, repr=False)


class Verification(BaseModel):
    verified: Literal[True] = True


@router.get("/health", response_model=Health)
def health() -> Health:
    return Health()


@router.post("/auth/telegram", response_model=Verification)
def verify(credentials: TelegramCredentials, settings: Annotated[Settings, Depends(get_settings)]):
    verified_fields(credentials.init_data, settings)
    return Verification()
