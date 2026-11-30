from datetime import datetime
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.profile.models import ProfileDraft


class TelegramUser(BaseModel):
    model_config = ConfigDict(strict=True, str_strip_whitespace=True)
    id: int = Field(gt=0, le=2**52 - 1)
    first_name: str = Field(min_length=1)
    last_name: str | None = None
    username: str | None = None
    photo_url: str | None = None
    language_code: str | None = None

    @field_validator("first_name", "last_name", "username", "photo_url", "language_code")
    @classmethod
    def valid_text(cls, value: str | None) -> str | None:
        if value and ("\x00" in value or any(0xD800 <= ord(ch) <= 0xDFFF for ch in value)):
            raise ValueError("Invalid Telegram string")
        return value or None

    @field_validator("photo_url")
    @classmethod
    def https_photo(cls, value: str | None) -> str | None:
        if value:
            url = urlsplit(value)
            if url.scheme == "https" and url.hostname and not url.username and not url.password:
                return value
        return None

    @property
    def full_name(self) -> str:
        return " ".join(filter(None, [self.first_name, self.last_name]))


class Participant(BaseModel):
    telegram_id: int
    first_name: str
    last_name: str | None
    username: str | None
    photo_url: str | None
    language_code: str | None
    created_at: datetime
    updated_at: datetime
    last_login_at: datetime

    @property
    def name(self) -> str:
        return " ".join(filter(None, [self.first_name, self.last_name]))


class Login(BaseModel):
    verified: Literal[True] = True
    access_token: str = Field(repr=False)
    expires_in: int
    participant: Participant
    profile: ProfileDraft
