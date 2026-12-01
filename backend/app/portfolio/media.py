import subprocess
from io import BytesIO
from json import JSONDecodeError, loads
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi import Request
from PIL import Image
from starlette.concurrency import run_in_threadpool

from app.api.errors import ApiError
from app.api.images import uploaded_image
from app.portfolio.repository import editable, missing, owned
from app.team.repository import transaction

VIDEO_LIMIT = 20 * 1024 * 1024
CASE_LIMIT = 50 * 1024 * 1024


def probe(raw):
    invalid = ApiError(
        422, "invalid_video", "Выберите видео MP4 с дорожкой H.264 длиной до 10 минут."
    )
    if len(raw) < 32 or raw[4:8] != b"ftyp":
        raise invalid
    try:
        with TemporaryDirectory() as folder:
            path = Path(folder) / "upload.mp4"
            path.write_bytes(raw)
            result = subprocess.run(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-protocol_whitelist",
                    "file",
                    "-f",
                    "mov",
                    "-enable_drefs",
                    "0",
                    "-use_absolute_path",
                    "0",
                    "-count_packets",
                    "-show_entries",
                    "stream=codec_type,codec_name,width,height,nb_read_packets:format=duration",
                    "-of",
                    "json",
                    str(path),
                ],
                capture_output=True,
                timeout=8,
                check=True,
            )
            data = loads(result.stdout)
        streams = data["streams"]
        video = [s for s in streams if s["codec_type"] == "video"]
        if (
            len(video) != 1
            or len(streams) > 2
            or video[0]["codec_name"] != "h264"
            or not 0 < float(data["format"]["duration"]) <= 600
            or not 0 < int(video[0]["width"]) * int(video[0]["height"]) <= 8_300_000
            or int(video[0]["nb_read_packets"]) < 1
            or any(
                s["codec_type"] != "video"
                and (s["codec_type"] != "audio" or s["codec_name"] != "aac")
                for s in streams
            )
        ):
            raise invalid
    except FileNotFoundError:
        raise ApiError(
            503, "video_unavailable", "Проверка видео на сервере временно недоступна."
        ) from None
    except (subprocess.SubprocessError, ValueError, TypeError, KeyError, JSONDecodeError):
        raise invalid from None


def thumbnail(clean):
    with Image.open(BytesIO(clean)) as image:
        image.thumbnail((360, 360))
        out = BytesIO()
        image.save(out, "JPEG", quality=75)
        return out.getvalue()


async def receive(request: Request):
    if request.headers.get("content-type", "").split(";")[0].lower() != "video/mp4":
        clean = await uploaded_image(request)
        return "image/jpeg", clean, await run_in_threadpool(thumbnail, clean)
    buf = bytearray()
    async for chunk in request.stream():
        if len(buf) + len(chunk) > VIDEO_LIMIT:
            raise ApiError(413, "asset_too_large", "Максимальный размер видео — 20 МБ.")
        buf.extend(chunk)
    await run_in_threadpool(probe, buf)
    return "video/mp4", bytes(buf), None


def store(owner, cid, version, mime, payload, thumb):
    with transaction() as conn:
        editable(owned(conn, owner, cid, version))
        conn.execute(
            "DELETE FROM portfolio_assets WHERE case_id=%s AND NOT in_use "
            "AND created_at<now()-interval '24 hours'",
            (cid,),
        )
        stats = conn.execute(
            "SELECT count(*) AS n,coalesce(sum(size),0) AS bytes FROM portfolio_assets "
            "WHERE case_id=%s",
            (cid,),
        ).fetchone()
        size = len(payload) + len(thumb or b"")
        if stats["n"] >= 40 or stats["bytes"] + size > CASE_LIMIT:
            raise ApiError(413, "case_quota", "Лимит кейса — 40 файлов и 50 МБ.")
        return conn.execute(
            "INSERT INTO portfolio_assets(case_id,mime,payload,thumbnail,size) "
            "VALUES(%s,%s,%s,%s,%s) RETURNING id,mime,size,in_use",
            (cid, mime, payload, thumb, size),
        ).fetchone()


def check(owner, cid, version):
    with transaction() as conn:
        editable(owned(conn, owner, cid, version))


def discard(owner, cid, aid, version):
    with transaction() as conn:
        editable(owned(conn, owner, cid, version))
        row = conn.execute(
            "SELECT in_use FROM portfolio_assets WHERE id=%s AND case_id=%s", (aid, cid)
        ).fetchone()
        if not row:
            raise missing()
        if row["in_use"]:
            raise ApiError(
                409,
                "asset_used",
                "Сначала уберите материал из всех блоков и обложки, затем сохраните кейс.",
            )
        conn.execute("DELETE FROM portfolio_assets WHERE id=%s", (aid,))


def read(owner, cid, aid, thumb):
    with transaction() as conn:
        row = conn.execute(
            "SELECT a.mime," + ("a.thumbnail" if thumb else "a.payload") + " AS body "
            "FROM portfolio_assets a JOIN portfolio_cases c ON c.id=a.case_id WHERE c.id=%s "
            "AND a.id=%s AND (c.owner_id=%s OR (c.id IN (SELECT id FROM trust_public_cases) AND "
            "a.in_use))",
            (cid, aid, owner),
        ).fetchone()
        if not row or not row["body"]:
            raise missing()
        return row
