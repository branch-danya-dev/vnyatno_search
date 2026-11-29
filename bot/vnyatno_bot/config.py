from pydantic import AnyHttpUrl, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore", hide_input_in_errors=True)

    bot_token: SecretStr
    mini_app_url: AnyHttpUrl

    @field_validator("mini_app_url")
    @classmethod
    def validate_https(cls, url: AnyHttpUrl) -> AnyHttpUrl:
        if url.scheme != "https" or url.username or url.password:
            raise ValueError("MINI_APP_URL must be an HTTPS URL without credentials")
        return url
