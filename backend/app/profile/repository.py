"""M1 compatibility projection over the original participant's migrated resume."""

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.api.errors import ApiError
from app.profile.models import LIMITS, Profile, ProfileDraft
from app.resume.repository import require_slot


def fetch_profile(owner_id: int) -> ProfileDraft | None:
    with psycopg.connect(connect_timeout=5, row_factory=dict_row) as conn:
        row = conn.execute(
            "SELECT data, display_name FROM resumes JOIN participant_accounts USING (telegram_id) "
            "WHERE telegram_id=%s AND legacy",
            (owner_id,),
        ).fetchone()
    if not row:
        return None
    data = row["data"]
    return ProfileDraft(
        name=(data["first_name"] or row["display_name"])[: LIMITS.name],
        headline=data.get("position", "")[: LIMITS.headline],
        about=data.get("about", "")[: LIMITS.about],
        city=data.get("city", "")[: LIMITS.city],
        skills=[s[: LIMITS.skill] for s in data.get("skills", [])[: LIMITS.skills]],
    )


def save_profile(owner_id: int, profile: Profile) -> None:
    data = dict(
        first_name=profile.name,
        position=profile.headline,
        about=profile.about,
        skills=profile.skills,
        city=profile.city,
    )
    with psycopg.connect(connect_timeout=5, row_factory=dict_row) as conn:
        require_slot(conn, owner_id, legacy=True)
        row = conn.execute(
            "INSERT INTO resumes (telegram_id, data, legacy) VALUES (%s, %s, true) "
            "ON CONFLICT (telegram_id) WHERE legacy DO UPDATE "
            "SET data=resumes.data || EXCLUDED.data, "
            "listed=true, revision=resumes.revision+1, updated_at=clock_timestamp() "
            "WHERE resumes.status='draft' RETURNING id",
            (owner_id, Jsonb(data)),
        ).fetchone()
        if row is None:
            raise ApiError(409, "resume_state", "Для записи через прежнюю форму нужен черновик.")
