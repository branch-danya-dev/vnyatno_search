"""Production operations for Compose acceptance with a deterministic Telegram transport."""

import json
import os
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread
from unittest.mock import patch

import psycopg
from psycopg.rows import dict_row

from app.recommendations import telegram
from app.recommendations.delivery import deliver
from app.recommendations.worker import dispatch, form_digest, match_batch

if os.getenv("BOT_TOKEN") != "ci-profile-fixture":
    raise RuntimeError("Only the Compose acceptance stack may execute this fixture")
command = sys.argv[1]
with psycopg.connect(row_factory=dict_row, autocommit=True) as conn:
    if command == "match":
        conn.execute("UPDATE saved_searches SET next_due=now() WHERE active")
        dispatch(conn)
        while match_batch(conn):
            pass
        while form_digest(conn):
            pass
    elif command in ("success", "throttle"):
        messages = []

        class Receiver(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                assert self.path == "/botci-profile-fixture/sendMessage"
                data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                messages.append(data["reply_markup"]["inline_keyboard"][0][0]["web_app"]["url"])
                self.send_response(429 if command == "throttle" else 200)
                self.end_headers()
                self.wfile.write(
                    json.dumps(
                        {"ok": False, "parameters": {"retry_after": 1}}
                        if command == "throttle"
                        else {"ok": True, "result": {"message_id": 701}}
                    ).encode()
                )

        server = HTTPServer(("127.0.0.1", 0), Receiver)
        thread = Thread(target=server.serve_forever)
        thread.start()
        import http.client

        def transport(_host, timeout):
            return http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=timeout)

        try:
            os.environ["MINI_APP_URL"] = "https://mini.example"
            with patch.object(telegram.http.client, "HTTPSConnection", transport):
                while deliver(conn):
                    pass
        finally:
            server.shutdown()
            thread.join()
            server.server_close()
        print(json.dumps(messages))
    elif command == "advance":
        # Advance only the simulated rate-limit deadline without sleeping in the test.
        conn.execute(
            "UPDATE notification_deliveries SET next_due=now() WHERE state='queued' AND "
            "error='rate_limit'"
        )
    elif command == "stats":
        print(
            json.dumps(
                conn.execute(
                    "SELECT state,count(*) AS n FROM notification_deliveries GROUP BY "
                    "state ORDER BY state"
                ).fetchall()
            )
        )
