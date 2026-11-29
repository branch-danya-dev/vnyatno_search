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


def test_dispatcher_routes_private_start_only():
    from aiogram import Bot, Dispatcher
    from aiogram.client.session.base import BaseSession
    from aiogram.types import Update

    from vnyatno_bot.handlers import router

    async def dispatch():
        session = AsyncMock(spec=BaseSession)
        bot = Bot(token="123:" + "test", session=session)
        dispatcher = Dispatcher()
        dispatcher.include_router(router)
        for chat_type in ("private", "group"):
            update = Update.model_validate(
                {
                    "update_id": 1,
                    "message": {
                        "message_id": 1,
                        "date": 1700000000,
                        "chat": {"id": 1, "type": chat_type},
                        "from": {"id": 2, "is_bot": False, "first_name": "Test"},
                        "text": "/start",
                    },
                }
            )
            await dispatcher.feed_update(bot, update, mini_app_url="https://example.org/")
        session.assert_awaited_once()
        method = session.await_args.args[1]
        assert method.reply_markup.inline_keyboard[0][0].web_app.url == "https://example.org/"
        await bot.session.close()

    asyncio.run(dispatch())
