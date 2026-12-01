import asyncio
import logging
import os

from aiogram import Bot, Dispatcher

from .billing import poll
from .config import Settings
from .handlers import router

logger = logging.getLogger("vnyatno.bot")


async def main() -> None:
    settings = Settings()
    dispatcher = Dispatcher()
    dispatcher.include_router(router)
    realm = os.getenv("BILLING_ENV", "production")
    if realm == "telegram_test":
        from aiogram.client.session.aiohttp import AiohttpSession
        from aiogram.client.telegram import TelegramAPIServer

        server = TelegramAPIServer(
            base="https://api.telegram.org/bot{token}/test/{method}",
            file="https://api.telegram.org/file/bot{token}/test/{path}",
            is_local=False,
        )
        bot_instance = Bot(os.environ["BILLING_TEST_BOT_TOKEN"], session=AiohttpSession(api=server))
    elif realm == "emulator":
        raise RuntimeError("The emulator uses a controlled update source")
    else:
        bot_instance = Bot(settings.bot_token.get_secret_value())
    async with bot_instance as bot:
        logger.info("Starting Telegram polling")
        if len(os.getenv("BILLING_BRIDGE_KEY", "")) >= 32:
            await poll(bot, dispatcher, str(settings.mini_app_url))
            return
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
