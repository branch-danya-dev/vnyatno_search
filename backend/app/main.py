import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from starlette.concurrency import run_in_threadpool

from app.api.aggregation import router as aggregation_router
from app.api.billing import internal as billing_bridge
from app.api.billing import router as billing_router
from app.api.communication import router as communication_router
from app.api.discovery import router as discovery_router
from app.api.errors import install_error_handlers
from app.api.favorites import router as favorites_router
from app.api.interactions import router as interaction_router
from app.api.offers import router as offer_router
from app.api.portfolio import router as portfolio_router
from app.api.profile import router as profile_router
from app.api.recommendations import router as recommendations_router
from app.api.resumes import router as resume_router
from app.api.routes import router
from app.api.teams import router as team_router
from app.api.trust import router as trust_router
from app.core.config import get_settings
from app.db.migrate import migrate

logger = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings = get_settings()
    logger.info("API started; Telegram verification configured: %s", bool(settings.bot_token))
    if os.environ.get("PGHOST"):
        await run_in_threadpool(migrate)
    yield
    logger.info("API stopped")


app = FastAPI(title="внятно", version="0.1.0", lifespan=lifespan)
install_error_handlers(app)
app.include_router(router)
app.include_router(profile_router)
app.include_router(resume_router)
app.include_router(team_router)
app.include_router(offer_router)
app.include_router(discovery_router)
app.include_router(interaction_router)
app.include_router(portfolio_router)
app.include_router(favorites_router)

app.include_router(trust_router)

app.include_router(aggregation_router)
app.include_router(recommendations_router)
app.include_router(billing_router)
app.include_router(billing_bridge)

app.include_router(communication_router)
