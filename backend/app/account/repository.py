import hashlib
import secrets

import psycopg
from psycopg.rows import dict_row

from app.account.models import Login, Participant, TelegramUser
from app.profile.models import LIMITS, ProfileDraft

ACCOUNT_FIELDS = (
    "telegram_id, first_name, last_name, username, photo_url, language_code, "
    "created_at, updated_at, last_login_at"
)


def token_hash(token: str) -> bytes:
    return hashlib.sha256(token.encode("ascii")).digest()


def start_session(user: TelegramUser, lifetime: int) -> Login:
    token = secrets.token_urlsafe(32)
    with psycopg.connect(connect_timeout=5, row_factory=dict_row) as conn:
        # The unique Telegram ID serializes concurrent logins for the same account.
        account = conn.execute(
            """
            INSERT INTO participant_accounts
                (telegram_id, first_name, last_name, username, photo_url,
                 language_code, last_login_at)
            VALUES (%s, %s, %s, %s, %s, %s, clock_timestamp())
            ON CONFLICT (telegram_id) DO UPDATE SET
                first_name=EXCLUDED.first_name, last_name=EXCLUDED.last_name,
                username=EXCLUDED.username, photo_url=EXCLUDED.photo_url,
                language_code=EXCLUDED.language_code,
                updated_at=clock_timestamp(), last_login_at=clock_timestamp()
            RETURNING id, """
            + ACCOUNT_FIELDS,
            (
                user.id,
                user.first_name,
                user.last_name,
                user.username,
                user.photo_url,
                user.language_code,
            ),
        ).fetchone()
        assert account is not None
        conn.execute(
            "INSERT INTO personal_profiles (telegram_id, name, headline) VALUES (%s, %s, '') "
            "ON CONFLICT (telegram_id) DO NOTHING",
            (user.id, user.full_name[: LIMITS.name]),
        )
        profile = conn.execute(
            "SELECT name, headline, about, skills, city FROM personal_profiles "
            "WHERE telegram_id=%s",
            (user.id,),
        ).fetchone()
        conn.execute("DELETE FROM participant_sessions WHERE expires_at <= now()")
        conn.execute(
            "INSERT INTO participant_sessions (token_hash, account_id, expires_at) "
            "VALUES (%s, %s, clock_timestamp() + make_interval(secs => %s))",
            (token_hash(token), account["id"], lifetime),
        )
        return Login(
            access_token=token,
            expires_in=lifetime,
            participant=Participant.model_validate(account),
            profile=ProfileDraft.model_validate(profile),
        )


def find_participant(token: str) -> Participant | None:
    with psycopg.connect(connect_timeout=5, row_factory=dict_row) as conn:
        account = conn.execute(
            "SELECT " + ACCOUNT_FIELDS + " FROM participant_accounts a "
            "JOIN participant_sessions s ON s.account_id=a.id "
            "WHERE s.token_hash=%s AND s.expires_at > clock_timestamp()",
            (token_hash(token),),
        ).fetchone()
    return Participant.model_validate(account) if account else None
