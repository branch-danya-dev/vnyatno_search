from urllib.parse import urlsplit

from app.billing import ledger, policy, provider
from app.team.repository import transaction


def invoice(owner, oid):
    with transaction() as conn:
        ledger.lock(conn, owner)
        order = ledger.owned_order(conn, owner, oid)
        if (
            order["state"] != "pending"
            or not ledger.purchasable(conn, order["version_id"])
            or not conn.execute(
                "SELECT expires_at>now() AS valid FROM billing_orders WHERE id=%s", (oid,)
            ).fetchone()["valid"]
        ):
            raise policy.error("Срок оплаты закончился или тариф изменился.")
        if order["invoice"]:
            return {"url": order["invoice"]}
        try:
            url = provider.call(
                "createInvoiceLink",
                {
                    "title": "внятно плюс",
                    "description": order["description"],
                    "payload": str(oid),
                    "provider_token": "",
                    "currency": "XTR",
                    "prices": [{"label": "Подписка на 30 дней", "amount": order["price"]}],
                    "subscription_period": order["period"],
                },
            )
            parsed = urlsplit(url)
            if parsed.scheme != "https" or parsed.netloc != "t.me":
                raise provider.ProviderError("invalid_invoice")
        except provider.ProviderError as exc:
            policy.audit(conn, owner, "invoice_error", oid, exc.code)
            failed = True
        else:
            conn.execute("UPDATE billing_orders SET invoice=%s WHERE id=%s", (url, oid))
            failed = False
    if failed:
        raise policy.error("Не удалось получить счёт Telegram.", 503)
    return {"url": url}


def cancel(owner, oid, actor=None):
    with transaction() as conn:
        ledger.lock(conn, owner)
        row = conn.execute(
            "SELECT * FROM billing_subscriptions WHERE id=%s AND owner_id=%s FOR UPDATE",
            (oid, owner),
        ).fetchone()
        if not row:
            raise policy.error("Подписка недоступна.", 404)
        if row["cancellation"] == "cancelled":
            return {"state": "cancelled"}
        if not row["root_charge"]:
            raise policy.error("Состояние продления требует сверки.")
        policy.audit(conn, actor or owner, "cancel_requested", oid)
        # Setting the same cancellation flag can be retried after an unknown result.
        # Keep the lock until the result is committed: concurrent retries serialize,
        # and a process interruption cannot leave a permanent requested state.
        try:
            if (
                provider.call(
                    "editUserStarSubscription",
                    {
                        "user_id": owner,
                        "telegram_payment_charge_id": row["root_charge"],
                        "is_canceled": True,
                    },
                )
                is not True
            ):
                raise provider.ProviderError("unknown_result", True)
            state = "cancelled"
        except provider.ProviderError as err:
            state = "uncertain" if err.uncertain else "unknown"
        conn.execute("UPDATE billing_subscriptions SET cancellation=%s WHERE id=%s", (state, oid))
        policy.audit(conn, actor or owner, "cancel_" + state, oid)
        if state == "cancelled":
            conn.execute(
                "DELETE FROM billing_discrepancies WHERE reference=%s AND "
                "code IN ('cancel_uncertain','cancel_unknown','review_future_renewal')",
                (str(oid),),
            )
        else:
            policy.issue(conn, "cancel_" + state, oid)
    if state != "cancelled":
        raise policy.error("Telegram не подтвердил отмену продления.", 503)
    return {"state": state}


def refund(admin, ticket, reason):
    with transaction() as conn:
        policy.require_admin(conn, admin)
        row = conn.execute(
            "SELECT t.id,t.owner_id,t.charge,s.id AS oid,s.cancellation,s.root_charge, "
            "EXISTS(SELECT 1 FROM billing_payments x WHERE x.order_id=s.id AND "
            "x.until_at>now()) AS may_renew FROM billing_support t JOIN billing_payments p "
            "ON p.charge=t.charge JOIN billing_subscriptions s ON s.id=p.order_id WHERE "
            "t.id=%s AND t.topic='refund' AND t.status='open' FOR UPDATE OF t",
            (ticket,),
        ).fetchone()
        if not row:
            raise policy.error("Обращение недоступно.", 404)
        result = conn.execute(
            """INSERT INTO billing_refunds(charge,state,reason,actor) VALUES(%s,'requested',%s,%s)
ON CONFLICT(charge) DO UPDATE SET state='requested',reason=excluded.reason,actor=excluded.actor
WHERE billing_refunds.state='declined' RETURNING charge""",
            (row["charge"], reason, admin),
        ).fetchone()
        if not result:
            raise policy.error("Возврат уже зарегистрирован.")
        policy.audit(conn, admin, "refund_requested", ticket, reason)
    if row["may_renew"] and row["cancellation"] != "cancelled":
        try:
            cancel(row["owner_id"], row["oid"], admin)
        except Exception:
            with transaction() as conn:
                conn.execute(
                    "UPDATE billing_refunds SET state='declined' WHERE charge=%s AND "
                    "state='requested'",
                    (row["charge"],),
                )
            raise
    with transaction() as conn:
        reserved = conn.execute(
            "UPDATE billing_refunds SET state='sending',updated_at=now() WHERE charge=%s "
            "AND state='requested' RETURNING charge",
            (row["charge"],),
        ).fetchone()
        if not reserved:
            raise policy.error("Состояние возврата изменилось.")
    try:
        if (
            provider.call(
                "refundStarPayment",
                {"user_id": row["owner_id"], "telegram_payment_charge_id": row["charge"]},
            )
            is not True
        ):
            raise provider.ProviderError("unknown_result", True)
        state = "confirmed"
    except provider.ProviderError as exc:
        state = "uncertain" if exc.uncertain else "declined"
    with transaction() as conn:
        if state == "confirmed":
            ledger.confirm_refund(conn, row["charge"])
        else:
            conn.execute(
                "UPDATE billing_refunds SET state=%s,updated_at=now() WHERE charge=%s AND "
                "state='sending'",
                (state, row["charge"]),
            )
            state = conn.execute(
                "SELECT state FROM billing_refunds WHERE charge=%s", (row["charge"],)
            ).fetchone()["state"]
            if state != "confirmed":
                policy.issue(conn, "refund_" + state, row["charge"])
        policy.audit(conn, admin, "refund_result_" + state, ticket)
    return {"state": state}


def compare(conn, tx, scan):
    outgoing = "receiver" in tx
    peer = tx.get("receiver" if outgoing else "source", {})
    if peer.get("type") != "user" or not isinstance(peer.get("user"), dict):
        return
    if not outgoing and peer.get("transaction_type") != "invoice_payment":
        return
    charge = str(tx.get("id", ""))
    if not charge:
        return
    direction = "out" if outgoing else "in"
    seen = conn.execute(
        "INSERT INTO billing_statement(charge,direction,scan_id) VALUES(%s,%s,%s) "
        "ON CONFLICT(charge,direction) DO UPDATE SET scan_id=excluded.scan_id "
        "WHERE billing_statement.scan_id<>excluded.scan_id RETURNING charge",
        (charge, direction, scan),
    ).fetchone()
    if not seen:
        policy.issue(conn, "duplicate_statement_" + direction, charge)
    owner = peer["user"].get("id")
    row = conn.execute(
        "SELECT p.amount,s.owner_id,p.order_id FROM billing_payments p JOIN "
        "billing_subscriptions s ON s.id=p.order_id WHERE p.charge=%s",
        (charge,),
    ).fetchone()
    if not row:
        policy.issue(conn, "unmatched_refund" if outgoing else "unmatched_payment", charge)
        return
    if (
        row["owner_id"] != owner
        or row["amount"] != tx.get("amount")
        or tx.get("nanostar_amount", 0) != 0
    ):
        policy.issue(conn, "statement_mismatch", charge)
        return
    if outgoing:
        ledger.confirm_refund(conn, charge)
    conn.execute(
        "DELETE FROM billing_discrepancies WHERE reference=%s AND code IN (%s,%s)",
        (
            charge,
            "unmatched_refund" if outgoing else "unmatched_payment",
            "refund_interrupted" if outgoing else "missing_statement",
        ),
    )


def reconcile(conn, force=False):
    with conn.transaction():
        if not conn.execute("SELECT pg_try_advisory_xact_lock(130014) AS ok").fetchone()["ok"]:
            return {"state": "busy"}
        cfg = policy.config(conn)
        if not force and (
            not cfg["sales"]
            and not conn.execute("SELECT 1 FROM billing_payments LIMIT 1").fetchone()
            or not conn.execute(
                "SELECT last_reconciled IS NULL OR last_reconciled<now()-interval '30 "
                "minutes' AS due FROM billing_config"
            ).fetchone()["due"]
        ):
            return {"state": "idle"}
        offset = cfg["next_offset"]
        try:
            balance = provider.call("getMyStarBalance", {})["amount"]
            for _ in range(10):
                items = provider.call("getStarTransactions", {"offset": offset, "limit": 100})[
                    "transactions"
                ]
                for tx in items:
                    compare(conn, tx, cfg["scan_id"])
                offset += len(items)
                if len(items) < 100:
                    offset = 0
                    break
        except (provider.ProviderError, KeyError, TypeError):
            policy.issue(conn, "statement_unavailable", "Telegram")
            conn.execute(
                "UPDATE billing_config SET last_reconciled=now(),next_offset=%s", (offset,)
            )
            return {"state": "unavailable"}
        if not offset:
            conn.execute(
                "INSERT INTO billing_discrepancies(code,reference) SELECT 'missing_statement',"
                "charge FROM billing_payments p WHERE created_at<now()-interval '1 day' AND "
                "NOT EXISTS(SELECT 1 FROM billing_statement st WHERE st.charge=p.charge AND "
                "direction='in' AND st.scan_id=%s) ON CONFLICT DO NOTHING",
                (cfg["scan_id"],),
            )
        conn.execute(
            "UPDATE billing_config SET last_reconciled=now(),balance=%s,next_offset=%s,"
            "scan_id=CASE WHEN %s THEN gen_random_uuid() ELSE scan_id END",
            (balance, offset, offset == 0),
        )
        conn.execute(
            "INSERT INTO billing_discrepancies(code,reference) SELECT 'refund_interrupted',"
            "charge FROM billing_refunds WHERE state IN ('sending','requested','uncertain') "
            "AND updated_at<now()-interval '10 minutes' ON CONFLICT DO NOTHING"
        )
        policy.audit(conn, None, "statement_checked", offset)
        return {"state": "ok", "balance": balance, "next_offset": offset}
