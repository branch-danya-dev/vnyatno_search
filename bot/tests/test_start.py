import asyncio
from unittest.mock import AsyncMock

import pytest
from pydantic import ValidationError

from vnyatno_bot.config import Settings
from vnyatno_bot.handlers import start


def test_start_opens_web_app():
    message = AsyncMock()
    asyncio.run(start(message, "https://example.org/"))
    args, kwargs = message.answer.await_args
    assert "внятно" in args[0]
    button = kwargs["reply_markup"].inline_keyboard[0][0]
    assert button.web_app.url == "https://example.org/"


def test_plain_http_is_rejected(monkeypatch):
    monkeypatch.setenv("MINI_APP_URL", "http://example.org")
    monkeypatch.setenv("BOT_TOKEN", "fixture")
    with pytest.raises(ValidationError):
        Settings()
