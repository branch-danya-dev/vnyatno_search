from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


def clean_name(value: str) -> str:
    value = value.strip()
    if not value or any(ord(ch) < 32 or 0xD800 <= ord(ch) <= 0xDFFF for ch in value):
        raise ValueError("Invalid display name")
    return value


class TelegramUser(BaseModel):
    model_config = ConfigDict(strict=True, extra="ignore")
    id: int = Field(gt=0, le=2**52 - 1)
    first_name: str

    _validate_name = field_validator("first_name")(clean_name)


class Rename(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    display_name: str = Field(min_length=1, max_length=80)

    _validate_name = field_validator("display_name")(clean_name)


class Participant(BaseModel):
    display_name: str
    created_at: datetime
    updated_at: datetime
    last_login_at: datetime


class Owner(Participant):
    telegram_id: int


class Login(BaseModel):
    verified: Literal[True] = True
    account_id: str
    access_token: str = Field(repr=False)
    expires_in: int
    participant: Participant
