from functools import lru_cache

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore", hide_input_in_errors=True)

    bot_token: SecretStr | None = None
    session_ttl_seconds: int = Field(default=43200, ge=60, le=604800)
    init_data_ttl_seconds: int = Field(default=3600, ge=1, le=86400)


@lru_cache
def get_settings() -> Settings:
    return Settings()
