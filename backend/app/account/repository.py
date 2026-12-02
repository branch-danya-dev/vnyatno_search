import hashlib
import secrets

import psycopg
from psycopg.rows import dict_row

from app.account.models import Login, Owner, Participant, TelegramUser

ACCOUNT_FIELDS = "display_name, created_at, updated_at, last_login_at"
SESSION_CLEANUP_BATCH = 100


def token_hash(token: str) -> bytes:
    return hashlib.sha256(token.encode("ascii")).digest()


def start_session(user: TelegramUser, lifetime: int) -> Login:
    token = secrets.token_urlsafe(32)
    with psycopg.connect(connect_timeout=5, row_factory=dict_row) as conn:
        # The unique Telegram ID serializes concurrent logins for the same account.
        account = conn.execute(
            """
            INSERT INTO participant_accounts (telegram_id, display_name, last_login_at)
            VALUES (%s, %s, clock_timestamp())
            ON CONFLICT (telegram_id) DO UPDATE SET
                display_name=COALESCE(participant_accounts.display_name, EXCLUDED.display_name),
                last_login_at=clock_timestamp()
            RETURNING id, """
            + ACCOUNT_FIELDS,
            (user.id, user.first_name[:80]),
        ).fetchone()
        assert account is not None
        conn.execute(
            """
            WITH expired AS (
                SELECT token_hash FROM participant_sessions WHERE expires_at <= now()
                ORDER BY expires_at LIMIT %s FOR UPDATE SKIP LOCKED
            )
            DELETE FROM participant_sessions s USING expired WHERE s.token_hash=expired.token_hash
            """,
            (SESSION_CLEANUP_BATCH,),
        )
        conn.execute(
            "INSERT INTO participant_sessions (token_hash, account_id, expires_at) "
            "VALUES (%s, %s, clock_timestamp() + make_interval(secs => %s))",
            (token_hash(token), account["id"], lifetime),
        )
        return Login(
            account_id=str(account["id"]),
            access_token=token,
            expires_in=lifetime,
            participant=Participant.model_validate(account),
        )


def find_participant(token: str) -> Owner | None:
    with psycopg.connect(connect_timeout=5, row_factory=dict_row) as conn:
        account = conn.execute(
            "SELECT telegram_id, " + ACCOUNT_FIELDS + " FROM participant_accounts a "
            "JOIN participant_sessions s ON s.account_id=a.id "
            "WHERE s.token_hash=%s AND s.expires_at > clock_timestamp()",
            (token_hash(token),),
        ).fetchone()
    return Owner.model_validate(account) if account else None


def rename(telegram_id: int, name: str) -> Participant:
    with psycopg.connect(connect_timeout=5, row_factory=dict_row) as conn:
        row = conn.execute(
            "UPDATE participant_accounts SET display_name=%s, updated_at=clock_timestamp() "
            "WHERE telegram_id=%s RETURNING " + ACCOUNT_FIELDS,
            (name, telegram_id),
        ).fetchone()
        return Participant.model_validate(row)
