import json
import os
from collections import defaultdict

from psycopg.types.json import Jsonb

from app.billing import policy as billing
from app.recommendations.searches import eligible, valid_searches


def interval():
    return max(1, min(86400, int(os.getenv("RECOMMENDATION_INTERVAL_SECONDS", "300"))))


def dispatch(conn):
    # A single short dispatcher orders only committed domain changes. Search workers skip locked
    # rows.
    with conn.transaction():
        if conn.execute("SELECT pg_try_advisory_xact_lock(120012) AS ok").fetchone()["ok"]:
            conn.execute(
                "UPDATE discovery_changes c SET serial=nextval('discovery_dispatch') FROM "
                "(SELECT id FROM discovery_changes WHERE serial IS NULL ORDER BY id LIMIT "
                "2000) p WHERE c.id=p.id"
            )


def match_batch(conn, limit=500):
    with conn.transaction():
        rows = conn.execute(
            (
                "SELECT id,cursor_id FROM saved_searches WHERE active AND next_due<=now() "
                "ORDER BY next_due,id LIMIT %s FOR UPDATE SKIP LOCKED"
            ),
            (limit,),
        ).fetchall()
        if not rows:
            return 0
        ids = [r["id"] for r in rows]
        searches = valid_searches(conn, ids)
        rights = billing.access_map(conn, [s["owner_id"] for s in searches])
        groups = defaultdict(list)
        for s in searches:
            groups[
                (
                    s["mode"],
                    json.dumps(s["filters"], sort_keys=True),
                    json.dumps(s["basis"], sort_keys=True),
                    s["cursor_id"],
                    rights is None or billing.FEATURES[0] in rights.get(s["owner_id"], set()),
                )
            ].append(s)
        new_count = 0
        backlog = []
        windows = {}
        for (mode, encoded, basis, cursor, external_allowed), members in groups.items():
            if cursor not in windows:
                windows[cursor] = conn.execute(
                    "SELECT serial,kind,target,occurred_at FROM discovery_changes "
                    "WHERE serial>%s ORDER BY serial LIMIT 256",
                    (cursor,),
                ).fetchall()
            events = windows[cursor]
            if len(events) == 256:
                backlog.extend(s["id"] for s in members)
            if not events:
                continue
            targets = {
                e["target"]: e
                for e in events
                if (e["kind"] == "resume") == (mode == "hire")
                and (e["kind"] != "external" or external_allowed)
            }
            hits = eligible(conn, mode, json.loads(encoded), json.loads(basis), list(targets))
            if hits:
                payload = [
                    {
                        "target": str(h["id"]),
                        "kind": h["kind"],
                        "key": h["identity_key"],
                        "at": targets[h["id"]]["occurred_at"].isoformat(),
                    }
                    for h in hits
                ]
                # Create one reference per account and canonical group, then attach every
                # matching search.
                common = (
                    " WITH candidates AS ( SELECT s.owner_id,s.mode,s.id AS sid,s.notify,x.target,"
                    "x.kind,x.key AS alias_key,coalesce(known.identity_key,x.key) AS key "
                    "FROM saved_searches s CROSS JOIN jsonb_to_recordset(%s) AS x(target "
                    "uuid,kind text,key text,at timestamptz) LEFT JOIN LATERAL (SELECT "
                    "i.identity_key FROM recommendation_aliases a JOIN recommendation_items i "
                    "ON i.id=a.item_id WHERE a.owner_id=s.owner_id AND a.mode=s.mode "
                    "AND a.identity_key=ANY(ARRAY[x.key,x.kind||':'||x.target::text] || "
                    "ARRAY(SELECT 'external:'||v.id::text FROM external_vacancies v "
                    "WHERE x.kind='external' AND v.group_key=substring(x.key from 10))) "
                    "ORDER BY i.announced DESC,i.id LIMIT 1) known ON true "
                    "WHERE s.id=ANY(%s) AND "
                    "x.at>=s.since) "
                )
                member_ids = [s["id"] for s in members]
                conn.execute(
                    common
                    + (
                        "INSERT INTO "
                        "recommendation_items(owner_id,mode,identity_key,kind,target,due_at) "
                        "SELECT DISTINCT ON(c.owner_id,c.key) "
                        "c.owner_id,c.mode,c.key,c.kind,c.target, CASE WHEN c.notify THEN "
                        "digest_due(CASE WHEN c.mode='work' THEN coalesce(p.work,'daily') ELSE "
                        "coalesce(p.hire,'daily') END,coalesce(p.timezone,'Europe/Moscow')) "
                        "END FROM candidates c LEFT JOIN notification_preferences p "
                        "USING(owner_id) ORDER BY c.owner_id,c.key,c.notify DESC,c.target ON "
                        "CONFLICT(owner_id,mode,identity_key) DO UPDATE SET "
                        "target=excluded.target, "
                        "due_at=least(recommendation_items.due_at,excluded.due_at)"
                    ),
                    (Jsonb(payload), member_ids),
                )
                conn.execute(
                    common
                    + (
                        "INSERT INTO recommendation_aliases(owner_id,mode,identity_key,item_id) "
                        "SELECT DISTINCT c.owner_id,c.mode,a.key,i.id FROM candidates c "
                        "JOIN recommendation_items i ON i.owner_id=c.owner_id AND i.mode=c.mode "
                        "AND i.identity_key=c.key CROSS JOIN LATERAL "
                        "(VALUES(c.alias_key),(c.kind||':'||c.target::text)) a(key) "
                        "ON CONFLICT DO NOTHING"
                    ),
                    (Jsonb(payload), member_ids),
                )
                new_count += conn.execute(
                    common
                    + (
                        "INSERT INTO search_matches(search_id,item_id) SELECT c.sid,i.id FROM "
                        "candidates c JOIN recommendation_items i ON i.owner_id=c.owner_id AND "
                        "i.mode=c.mode AND i.identity_key=c.key ON CONFLICT DO NOTHING"
                    ),
                    (Jsonb(payload), member_ids),
                ).rowcount
            conn.execute(
                "UPDATE saved_searches SET cursor_id=%s WHERE id=ANY(%s)",
                (events[-1]["serial"], [s["id"] for s in members]),
            )
        conn.execute(
            (
                "UPDATE saved_searches SET "
                "checked_at=now(),next_due=now()+make_interval(secs=>%s) WHERE id=ANY(%s)"
            ),
            (interval(), ids),
        )
        if backlog:
            conn.execute("UPDATE saved_searches SET next_due=now() WHERE id=ANY(%s)", (backlog,))
        conn.execute(
            (
                "UPDATE recommendation_runtime SET "
                "processed=processed+%s,matches=matches+%s,last_run=now()"
            ),
            (len(ids), new_count),
        )
        return len(rows)


def available_items(conn, items, *, check_billing=True):
    if not items:
        return []
    if check_billing and any(i["kind"] == "external" for i in items):
        owners = list({i["owner_id"] for i in items})
        grants = billing.access_map(conn, owners)
        if grants is not None:
            prefs = {
                r["owner_id"]: r["work"]
                for r in conn.execute(
                    "SELECT owner_id,work FROM notification_preferences WHERE owner_id=ANY(%s)",
                    (owners,),
                ).fetchall()
            }

            def allowed(item):
                if item["kind"] != "external":
                    return True
                features = grants.get(item["owner_id"], set())
                frequency = prefs.get(item["owner_id"], "daily")
                return (
                    frequency != "off"
                    and billing.FEATURES[0] in features
                    and (billing.FEATURES[2] if frequency == "immediate" else billing.FEATURES[1])
                    in features
                )

            items = [i for i in items if allowed(i)]
    by_id = {i["id"]: i for i in items}
    links = conn.execute(
        "SELECT search_id,item_id FROM search_matches WHERE item_id=ANY(%s)", (list(by_id),)
    ).fetchall()
    related = defaultdict(list)
    for link in links:
        related[link["search_id"]].append(by_id[link["item_id"]])
    found = {}
    for s in valid_searches(conn, list(related)):
        if not s["active"] or not s["notify"]:
            continue
        candidates = related[s["id"]]
        visible = {
            x["id"]: x["title"]
            for x in eligible(
                conn, s["mode"], s["filters"], s["basis"], [c["target"] for c in candidates]
            )
        }
        for c in candidates:
            if c["target"] in visible:
                item = found.setdefault(
                    c["id"], c | {"title": visible[c["target"]], "searches": []}
                )
                item["searches"].append(s["name"])
    return list(found.values())


def form_digest(conn):
    with conn.transaction():
        first = conn.execute(
            "SELECT owner_id,mode FROM recommendation_items WHERE NOT announced AND "
            "due_at<=now() ORDER BY due_at,id LIMIT 1"
        ).fetchone()
        if not first:
            return False
        # Serialize per recipient, including concurrent saved searches and deliveries.
        if not conn.execute(
            "SELECT pg_try_advisory_xact_lock(120013,hashtext(%s)) AS ok", (str(first["owner_id"]),)
        ).fetchone()["ok"]:
            return False
        rows = conn.execute(
            (
                "SELECT * FROM recommendation_items WHERE owner_id=%s AND mode=%s AND NOT "
                "announced AND due_at<=now() ORDER BY id LIMIT 200 FOR UPDATE"
            ),
            tuple(first.values()),
        ).fetchall()
        valid = available_items(conn, rows)
        conn.execute(
            "UPDATE recommendation_items SET announced=true WHERE id=ANY(%s)",
            ([r["id"] for r in rows],),
        )
        if valid:
            note = conn.execute(
                (
                    "INSERT INTO notifications(owner_id,category,kind) VALUES(%s,%s,'digest') "
                    "RETURNING id"
                ),
                (first["owner_id"], first["mode"]),
            ).fetchone()
            conn.execute(
                "UPDATE recommendation_items SET notification_id=%s WHERE id=ANY(%s)",
                (note["id"], [r["id"] for r in valid]),
            )
        return True


def maintain(conn):
    with conn.transaction():
        if not conn.execute(
            "UPDATE recommendation_runtime SET cleaned_at=now() WHERE cleaned_at IS NULL "
            "OR cleaned_at<now()-interval '1 day' RETURNING singleton"
        ).fetchone():
            return
        conn.execute("DELETE FROM notifications WHERE created_at<now()-interval '180 days'")
        conn.execute(
            "DELETE FROM discovery_changes WHERE serial IS NOT NULL AND "
            "occurred_at<now()-interval '30 days' AND serial<=coalesce((SELECT "
            "min(cursor_id) FROM saved_searches WHERE active),serial)"
        )
        conn.execute(
            "DELETE FROM recommendation_items i WHERE NOT announced AND NOT EXISTS(SELECT "
            "1 FROM search_matches m WHERE m.item_id=i.id)"
        )


def tick(conn, sender=None):
    from app.communication.deadlines import sweep
    from app.recommendations.delivery import deliver

    sweep(conn)

    if conn.execute("SELECT paused FROM recommendation_runtime").fetchone()["paused"]:
        return
    dispatch(conn)
    for _ in range(10):
        if not match_batch(conn):
            break
    for _ in range(50):
        if not form_digest(conn):
            break
    for _ in range(25):
        if not deliver(conn, sender):
            break
    maintain(conn)
