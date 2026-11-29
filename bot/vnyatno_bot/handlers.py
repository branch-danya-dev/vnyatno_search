import logging

from aiogram import F, Router
from aiogram.enums import ChatType
from aiogram.filters import CommandStart
from aiogram.types import (
    ErrorEvent,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    Message,
    WebAppInfo,
)

router = Router()
logger = logging.getLogger(__name__)


@router.message(CommandStart(), F.chat.type == ChatType.PRIVATE)
async def start(message: Message, mini_app_url: str) -> None:
    button = InlineKeyboardButton(text="Открыть внятно", web_app=WebAppInfo(url=mini_app_url))
    await message.answer(
        "Добро пожаловать во внятно! "
        "Здесь можно искать работу, специалистов и участников проектов.",
        reply_markup=InlineKeyboardMarkup(inline_keyboard=[[button]]),
    )


@router.error()
async def handle_error(event: ErrorEvent) -> bool:
    logger.error("Telegram update failed (%s)", type(event.exception).__name__)
    return True
