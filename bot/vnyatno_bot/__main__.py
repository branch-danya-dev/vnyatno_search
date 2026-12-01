import asyncio
import logging

from aiogram import Bot, Dispatcher

from .config import Settings
from .handlers import router

logger = logging.getLogger("vnyatno.bot")


async def main() -> None:
    settings = Settings()
    dispatcher = Dispatcher()
    dispatcher.include_router(router)
    async with Bot(settings.bot_token.get_secret_value()) as bot:
        logger.info("Starting Telegram polling")
        await dispatcher.start_polling(
            bot,
            mini_app_url=str(settings.mini_app_url),
            close_bot_session=False,
            register_chat=True,
        )


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    # Library diagnostics can contain update metadata or request URLs.
    logging.getLogger("aiogram").setLevel(logging.CRITICAL)
    try:
        asyncio.run(main())
    except (KeyboardInterrupt, SystemExit):
        pass
    except Exception as exc:
        logger.error("Bot stopped (%s)", type(exc).__name__)
        raise SystemExit(1) from None
