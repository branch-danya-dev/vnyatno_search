import json
from pathlib import Path
from statistics import median
from uuid import UUID

import psycopg
from test_trust import schema as schema

from app.communication.rooms import CHAT_NOTICE_EXISTS
from app.db.migrate import MIGRATIONS, migrate


def measure(conn, target, expected):
    args = (1, target)
    assert bool(conn.execute(CHAT_NOTICE_EXISTS, args).fetchone()) == expected
    plans = [
        conn.execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + CHAT_NOTICE_EXISTS, args)
        .fetchone()[0][0]
        for _ in range(5)
    ]
    root = plans[-1]["Plan"]
    return {
        "median_ms": median(p["Execution Time"] for p in plans),
        "blocks": root["Shared Hit Blocks"] + root["Shared Read Blocks"],
        "plan": root,
    }


def test_chat_notice_plan(schema):
    migrate()
    migration = next(p for p in MIGRATIONS if p.stem == "021_chat_notice_lookup")
    cases = {"absent": False, "old_read": False, "old_unread": True, "recent_read": True}
    targets = {name: UUID(int=i) for i, name in enumerate(cases, 1)}
    with psycopg.connect(prepare_threshold=None) as conn:
        # The schema fixture gives this comparison a private copy of the complete database schema.
        conn.execute("DROP INDEX notification_chat_room")
        conn.execute("INSERT INTO participant_accounts(telegram_id) SELECT generate_series(1,4)")
        conn.execute("""
            INSERT INTO notifications(owner_id,category,kind,target,created_at,read_at)
            SELECT 1+n%4,'changes',CASE WHEN n%7=0 THEN 'chat_request' ELSE 'chat_message' END,
              md5((n%10000)::text)::uuid,
              CASE WHEN n%5=0 THEN now() ELSE now()-interval '2 days' END,
              CASE WHEN n%11<>0 THEN now() END
            FROM generate_series(1,60000) n
        """)
        conn.execute(
            "INSERT INTO notifications(owner_id,category,kind,target,created_at,read_at) VALUES "
            "(1,'changes','chat_message',%s,now()-interval '1 day',now()),"
            "(1,'changes','chat_message',%s,now()-interval '1 day',NULL),"
            "(1,'changes','chat_message',%s,now(),now())",
            (targets["old_read"], targets["old_unread"], targets["recent_read"]),
        )
        conn.execute("ANALYZE notifications")
        report = {}
        for stage in ("before", "after"):
            if stage == "after":
                conn.execute(migration.read_text(encoding="utf-8"))
            report[stage] = {
                name: measure(conn, targets[name], found) for name, found in cases.items()
            }
    before, after = report["before"]["absent"], report["after"]["absent"]
    assert "notification_chat_room" in json.dumps(after["plan"])
    assert after["blocks"] < before["blocks"]
    path = Path("test-results/chat-notice-plans.json")
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(report), encoding="utf-8")
