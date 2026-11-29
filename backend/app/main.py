import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.errors import install_error_handlers
from app.api.routes import router
from app.core.config import get_settings

logger = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings = get_settings()
    logger.info("API started; Telegram verification configured: %s", bool(settings.bot_token))
    yield
    logger.info("API stopped")


app = FastAPI(title="внятно", version="0.1.0", lifespan=lifespan)
install_error_handlers(app)
app.include_router(router)
