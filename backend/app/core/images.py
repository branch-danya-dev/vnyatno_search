from io import BytesIO

from PIL import Image, ImageOps

from app.api.errors import ApiError

MAX_BYTES = 5 * 1024 * 1024
MAX_PIXELS = 16_000_000
FORMATS = {"image/jpeg": "JPEG", "image/png": "PNG"}


def sanitize(raw: bytes, content_type: str) -> bytes:
    try:
        with Image.open(BytesIO(raw), formats=[FORMATS[content_type]]) as image:
            if image.width * image.height > MAX_PIXELS or getattr(image, "n_frames", 1) != 1:
                raise ValueError("dimensions or animation")
            image.verify()
        with Image.open(BytesIO(raw), formats=[FORMATS[content_type]]) as source:
            image = ImageOps.exif_transpose(source)
            image.thumbnail((1024, 1024))
            rgba = image.convert("RGBA")
            clean = Image.new("RGB", rgba.size, "white")
            clean.paste(rgba, mask=rgba.getchannel("A"))
            out = BytesIO()
            clean.save(out, format="JPEG", quality=85)
            return out.getvalue()
    except (OSError, SyntaxError, ValueError, Image.DecompressionBombError):
        raise ApiError(
            422, "invalid_photo", "Выберите одиночное изображение JPEG или PNG до 16 Мп."
        ) from None
