from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from app.recommendations.telegram import send
from app.recommendations.worker import available_items

LABELS = {
    "chat_request": "Новый запрос на общение",
    "chat_message": "Новое сообщение в рабочем чате",
    "chat_active": "Запрос принят",
    "chat_answered": "Получен разовый ответ",
    "chat_reconfirm": "Собеседник готов продолжить",
    "chat_later": "Предложен новый срок",
    "chat_declined": "Запрос завершён",
    "chat_closed": "Рабочий чат завершён",
    "chat_withdrawn": "Запрос отозван",
    "chat_expired": "Срок рассмотрения истёк",
    "chat_reminder": "Приближается срок рассмотрения",
    "chat_agreement_proposed": "Предложена договорённость",
    "chat_agreement_confirm": "Договорённость подтверждена",
    "chat_agreement_reminder": "Приближается срок договорённости",
    "chat_agreement_reschedule": "Предложен перенос договорённости",
    "chat_agreement_done": "Договорённость выполнена",
    "chat_agreement_cancel": "Договорённость отменена",
    "review_later": "Предложен новый срок",
    "review_expired": "Ответ не получен в срок",
    "review_reminder": "Приближается срок рассмотрения",
    "review_resume": "Собеседник хочет продолжить",
    "review_agree": "Получено согласие продолжить",
    "application_sent": "Получен новый отклик.",
    "invitation_sent": "Получено приглашение.",
    "application_accept": "Команда ответила на ваш отклик.",
    "invitation_accept": "Специалист принял приглашение.",
    "offer_terms": "Изменились условия предложения.",
    "report": "Изменился статус жалобы.",
    "verification": "Изменился статус верификации.",
    "appeal": "Получен результат обжалования.",
    "restricted": "Применено ограничение.",
    "restored": "Ограничение снято.",
}
ROUTES = {
    "resume": "resumes",
    "offer": "offers",
    "external": "external",
    "portfolio_case": "portfolio",
}


def title(note):
    if note["kind"] == "digest":
        return (
            "Новые специалисты по вашим условиям."
            if note["category"] == "hire"
            else "Новые предложения по вашим условиям."
        )
    if note["kind"].endswith("_complete"):
        return "Получено подтверждение сотрудничества."
    return LABELS.get(note["kind"], "Изменился статус взаимодействия.")


def detail(conn, note, *, delivery=False):
    if note["kind"].startswith("chat_"):
        permitted = conn.execute(
            "SELECT 1 FROM conversations c LEFT JOIN communication_reads r ON r.room=c.id "
            "AND r.owner_id=%s WHERE c.id=%s AND %s IN (sender,recipient) AND (NOT %s OR "
            "NOT coalesce(r.muted,false))",
            (note["owner_id"], note["target"], note["owner_id"], delivery),
        ).fetchone()
        return (
            [{"path": "/chats/" + str(note["target"]), "title": "Открыть чат"}] if permitted else []
        )
    if note["kind"] == "digest":
        items = available_items(
            conn,
            conn.execute(
                "SELECT * FROM recommendation_items WHERE notification_id=%s ORDER BY id",
                (note["id"],),
            ).fetchall(),
            check_billing=delivery,
        )
        return [
            {
                "path": "/" + ROUTES[item["kind"]] + "/" + str(item["target"]),
                "title": item["title"],
                "searches": sorted(item["searches"]),
            }
            for item in items
        ]
    if note["category"] == "moderation":
        # Existing M10 only opens private requests for applicants. Subjects see their
        # restrictions in TrustHome.
        row = conn.execute(
            "SELECT id FROM trust_requests WHERE id=%s AND applicant=%s",
            (note["target"], note["owner_id"]),
        ).fetchone()
        return [
            {"path": "/trust/requests/" + str(row["id"]) if row else "/trust", "title": title(note)}
        ]
    if conn.execute(
        "SELECT 1 FROM interactions WHERE id=%s AND %s IN (candidate_id,employer_id)",
        (note["target"], note["owner_id"]),
    ).fetchone():
        return [{"path": "/interactions/" + str(note["target"]), "title": title(note)}]
    return []


def quiet_end(pref, now):
    if pref["quiet_from"] is None:
        return None
    local = now.astimezone(ZoneInfo(pref["timezone"]))
    start, end = pref["quiet_from"], pref["quiet_to"]
    quiet = start <= local.hour < end if start < end else local.hour >= start or local.hour < end
    if not quiet:
        return None
    day = local.date() + timedelta(days=int(local.hour >= end))
    return datetime.combine(day, time(end), local.tzinfo).astimezone(UTC)


def deliver(conn, sender=None):
    with conn.transaction():
        conn.execute(
            "UPDATE notification_deliveries SET state='uncertain',error='interrupted' "
            "WHERE state='sending' AND updated_at<now()-interval '2 minutes'"
        )
        job = conn.execute(
            "WITH j AS (SELECT id FROM notification_deliveries WHERE state='queued' AND "
            "next_due<=now() ORDER BY next_due,id LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE "
            "notification_deliveries d SET state='sending',updated_at=now() FROM j WHERE "
            "d.id=j.id RETURNING d.*"
        ).fetchone()
    if not job:
        return False
    with conn.transaction():
        job = conn.execute(
            "SELECT * FROM notification_deliveries WHERE id=%s AND state='sending' FOR UPDATE",
            (job["id"],),
        ).fetchone()
        if not job:
            return True
        note = conn.execute(
            "SELECT * FROM notifications WHERE id=%s", (job["notification_id"],)
        ).fetchone()
        pref = conn.execute(
            (
                "SELECT p.* FROM notification_preferences p JOIN bot_private_chats b "
                "USING(owner_id) WHERE owner_id=%s AND telegram FOR SHARE OF p,b"
            ),
            (note["owner_id"],),
        ).fetchone()
        state, error, value = "cancelled", None, None
        if pref and pref[note["category"]] not in (False, "off"):
            end = quiet_end(pref, datetime.now(UTC))
            if end:
                conn.execute(
                    "UPDATE notification_deliveries SET state='queued',next_due=%s WHERE id=%s",
                    (end, job["id"]),
                )
                return True
            objects = detail(conn, note, delivery=True)
            if objects:
                msg = title(note)
                if note["kind"] == "digest":
                    msg += (
                        "\n"
                        + str(len(objects))
                        + " в подборке.\n"
                        + "\n".join(obj["title"][:90] for obj in objects[:3])
                    )
                if not sender and note["kind"].startswith("chat_"):
                    state, error, value = send(
                        note["owner_id"], note["id"], msg, room=note["target"]
                    )
                else:
                    state, error, value = (sender or send)(note["owner_id"], note["id"], msg)
        tries = job["attempts"] + int(state != "cancelled")
        delay = 0
        if state == "blocked":
            conn.execute("DELETE FROM bot_private_chats WHERE owner_id=%s", (note["owner_id"],))
            conn.execute(
                "UPDATE notification_preferences SET telegram=false WHERE owner_id=%s",
                (note["owner_id"],),
            )
            state = "failed"
        elif state == "retry":
            state = "queued" if tries < 5 else "failed"
            delay = max(2**tries * 10, value or 0)
        conn.execute(
            (
                "UPDATE notification_deliveries SET "
                "state=%s,error=%s,next_due=now()+make_interval(secs=>%s),attempts=%s,"
                "updated_at=now(),telegram_message_id=%s "
                "WHERE id=%s"
            ),
            (
                state,
                error,
                min(delay, 2147483647),
                tries,
                value if state == "sent" else None,
                job["id"],
            ),
        )
    return True
