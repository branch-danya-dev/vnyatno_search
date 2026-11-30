import psycopg
from psycopg.rows import dict_row

from app.profile.models import Profile, ProfileDraft


def fetch_profile(owner_id: int) -> ProfileDraft | None:
    with psycopg.connect(connect_timeout=5, row_factory=dict_row) as conn:
        row = conn.execute(
            "SELECT name, headline, about, skills, city FROM personal_profiles "
            "WHERE telegram_id=%s",
            (owner_id,),
        ).fetchone()
    return ProfileDraft.model_validate(row) if row else None


def save_profile(owner_id: int, profile: Profile) -> None:
    with psycopg.connect(connect_timeout=5) as conn:
        conn.execute(
            """
            INSERT INTO personal_profiles (telegram_id, name, headline, about, skills, city)
            VALUES (%s, %s, %s, %s, %s, %s)
            ON CONFLICT (telegram_id) DO UPDATE SET
                name=EXCLUDED.name, headline=EXCLUDED.headline, about=EXCLUDED.about,
                skills=EXCLUDED.skills, city=EXCLUDED.city
            """,
            (owner_id, profile.name, profile.headline, profile.about, profile.skills, profile.city),
        )
