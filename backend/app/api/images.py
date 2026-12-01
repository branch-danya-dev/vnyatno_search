from fastapi import Request, Response
from starlette.concurrency import run_in_threadpool

from app.api.errors import ApiError
from app.core.images import FORMATS, MAX_BYTES, sanitize


def image_response(image: bytes) -> Response:
    return Response(
        image,
        media_type="image/jpeg",
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"},
    )


async def uploaded_image(request: Request) -> bytes:
    mime = request.headers.get("content-type", "").split(";")[0].lower()
    if mime not in FORMATS:
        raise ApiError(415, "photo_format", "Поддерживаются JPEG и PNG.")
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > MAX_BYTES:
            raise ApiError(413, "photo_too_large", "Максимальный размер изображения — 5 МБ.")
        raw.extend(chunk)
    return await run_in_threadpool(sanitize, bytes(raw), mime)
