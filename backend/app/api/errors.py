import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from app.api.validation import public_fields

logger = logging.getLogger("vnyatno.api")


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        self.status = status
        self.code = code
        self.message = message


def error_response(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message}})


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def api_error(_: Request, exc: ApiError) -> JSONResponse:
        return error_response(exc.status, exc.code, exc.message)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, exc: RequestValidationError) -> JSONResponse:
        if request.url.path.startswith(("/api/v1/me/resumes", "/api/v1/me/teams")):
            fields = public_fields(exc.errors())
            if fields:
                message = " ".join(f"{item['label']}: {item['message']}" for item in fields)
                return JSONResponse(
                    status_code=422,
                    content={
                        "error": {"code": "invalid_request", "message": message, "fields": fields}
                    },
                )
        return error_response(422, "invalid_request", "Проверьте формат запроса.")

    @app.exception_handler(HTTPException)
    async def http_error(_: Request, exc: HTTPException) -> JSONResponse:
        response = error_response(exc.status_code, "http_error", "Запрос недоступен.")
        response.headers.update(exc.headers or {})
        return response

    @app.middleware("http")
    async def safe_server_errors(request: Request, call_next):
        try:
            response = await call_next(request)
        except Exception as exc:
            logger.error("Unhandled API error (%s)", type(exc).__name__)
            response = error_response(500, "internal_error", "Внутренняя ошибка.")
        response.headers["Cache-Control"] = "no-store"
        return response
