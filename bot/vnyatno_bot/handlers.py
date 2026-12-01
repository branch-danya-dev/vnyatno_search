import asyncio
import hashlib
import hmac
import json
import logging
import time
from urllib.request import Request, urlopen

from aiogram import F, Router
from aiogram.enums import ChatType
from aiogram.filters import Command, CommandStart
from aiogram.types import (
    ErrorEvent,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    Message,
    WebAppInfo,
)

router = Router()
logger = logging.getLogger(__name__)


def register_private_chat(owner: int, token: str) -> None:
    stamp = int(time.time())
    signature = hmac.new(
        token.encode(), f"private-start:{owner}:{stamp}".encode(), hashlib.sha256
    ).hexdigest()
    request = Request(
        "http://backend:8000/api/v1/bot/private-start",
        data=json.dumps({"owner_id": owner, "timestamp": stamp}).encode(),
        headers={"Content-Type": "application/json", "X-Start-Signature": signature},
    )
    with urlopen(request, timeout=4) as response:
        response.read(256)


@router.message(CommandStart(), F.chat.type == ChatType.PRIVATE)
async def start(message: Message, mini_app_url: str, register_chat: bool = False) -> None:
    if (
        register_chat
        and message.from_user
        and message.chat.id == message.from_user.id
        and message.bot
    ):
        try:
            await asyncio.to_thread(register_private_chat, message.chat.id, message.bot.token)
        except OSError:
            logger.warning("Private chat registration temporarily unavailable")
    button = InlineKeyboardButton(text="Открыть внятно", web_app=WebAppInfo(url=mini_app_url))
    await message.answer(
        "Добро пожаловать во внятно! "
        "Здесь можно искать работу, специалистов и участников проектов.",
        reply_markup=InlineKeyboardMarkup(inline_keyboard=[[button]]),
    )


@router.message(Command("paysupport", "support", "terms"), F.chat.type == ChatType.PRIVATE)
async def support(message: Message, mini_app_url: str) -> None:
    terms = (message.text or "").split("@")[0] == "/terms"
    path = "/billing/terms" if terms else "/billing/support"
    button = InlineKeyboardButton(
        text="Условия подписки" if terms else "Обратиться в поддержку",
        web_app=WebAppInfo(url=mini_app_url.rstrip("/") + path),
    )
    await message.answer(
        "Условия и версия тарифа доступны в приложении."
        if terms
        else "Оставьте обращение. Если вопрос об оплате, выберите платёж из вашей истории.",
        reply_markup=InlineKeyboardMarkup(inline_keyboard=[[button]]),
    )


@router.error()
async def handle_error(event: ErrorEvent) -> bool:
    logger.error("Telegram update failed (%s)", type(event.exception).__name__)
    return True
