import os
from urllib.parse import urlsplit

from app.api.errors import ApiError

FEATURES = (
    "external_search_monitoring",
    "scheduled_external_digest",
    "instant_external_match_notifications",
)


def error(message="Операция недоступна.", status=409):
    return ApiError(status, "billing_unavailable", message)


def environment():
    value = os.getenv("BILLING_ENV", "production")
    if value not in ("production", "telegram_test", "emulator"):
        raise RuntimeError("Unknown billing environment")
    return value


def bind(connection):
    realm = environment()
    if realm == "telegram_test" and (
        not os.getenv("BILLING_TEST_BOT_TOKEN")
        or os.getenv("BOT_TOKEN") != os.getenv("BILLING_TEST_BOT_TOKEN")
    ):
        raise RuntimeError("Telegram test identity must match Mini App authentication")
    current = connection.execute("SELECT current_database()").fetchone()[0]
    if realm != "production" and current != os.getenv("BILLING_TEST_DATABASE"):
        raise RuntimeError("Isolated billing database required")
    connection.execute("UPDATE billing_config SET realm=%s WHERE realm IS NULL", (realm,))
    if connection.execute("SELECT realm FROM billing_config").fetchone()[0] != realm:
        raise RuntimeError("Billing environment mismatch")


def config(conn):
    row = conn.execute("SELECT * FROM billing_config").fetchone()
    if row["realm"] != environment():
        raise error("Среда платежей недоступна.", 503)
    return row


def https_env(key):
    value = os.getenv(key, "")
    parsed = urlsplit(value)
    return (
        value
        if parsed.scheme == "https"
        and parsed.hostname
        and not parsed.username
        and not parsed.password
        else None
    )


def release_ready(conn):
    cfg = config(conn)
    if cfg["realm"] == "emulator":
        return True
    if not os.getenv("BILLING_BRIDGE_KEY") or len(os.getenv("BILLING_BRIDGE_KEY", "")) < 32:
        return False
    if cfg["realm"] == "telegram_test":
        return bool(os.getenv("BILLING_TEST_BOT_TOKEN"))
    return (
        os.getenv("BILLING_RELEASE_APPROVED") == "1"
        and os.getenv("BILLING_FIX001_APPROVED") == "1"
        and bool(https_env("BILLING_TERMS_URL") and https_env("BILLING_SUPPORT_URL"))
        and bool(
            conn.execute(
                "SELECT 1 FROM vacancy_sources WHERE permission='confirmed' AND "
                "status='active' AND last_success>now()-make_interval(hours=>ttl_hours) "
                "LIMIT 1"
            ).fetchone()
        )
    )


def enforcing(conn):
    c = config(conn)
    return (
        c["enforce"]
        and c["transition_at"] is not None
        and c["transition_at"] <= conn.execute("SELECT now() AS t").fetchone()["t"]
    )


def access_map(conn, owners):
    if not enforcing(conn):
        return None
    rows = conn.execute(
        "SELECT owner_id,feature FROM billing_current_entitlements WHERE owner_id=ANY(%s)",
        (owners,),
    ).fetchall()
    result = {}
    for row in rows:
        result.setdefault(row["owner_id"], set()).add(row["feature"])
    return result


def require_monitoring(conn, owner):
    granted = access_map(conn, [owner])
    if granted is not None and FEATURES[0] not in granted.get(owner, set()):
        raise error("Для постоянного мониторинга внешних вакансий требуется подписка.", 403)


def audit(conn, actor, action, reference="", reason=""):
    conn.execute(
        "INSERT INTO billing_audit(actor,action,reference,reason) VALUES(%s,%s,%s,%s)",
        (actor, action, str(reference), reason),
    )


def issue(conn, code, reference):
    conn.execute(
        "INSERT INTO billing_discrepancies(code,reference) VALUES(%s,%s) ON CONFLICT DO NOTHING",
        (code, str(reference)),
    )


def administrator(conn, owner):
    from app.trust.service import role

    ids = os.getenv("BILLING_FINANCE_ADMINS", "").split(",")
    return str(owner) in {x.strip() for x in ids} and role(conn, owner, True) == "admin"


def require_admin(conn, owner):
    if not administrator(conn, owner):
        raise error("Требуются полномочия финансового администратора.", 403)
