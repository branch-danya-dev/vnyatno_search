"""Isolated HTTP peer used only by the Compose billing acceptance stack."""

import json
from http.server import BaseHTTPRequestHandler, HTTPServer


class Receiver(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        result = True
        if self.path == "/createInvoiceLink":
            assert data["currency"] == "XTR" and data["subscription_period"] == 2592000
            assert data["provider_token"] == "" and len(data["prices"]) == 1
            result = "https://t.me/$test-" + data["payload"]
        elif self.path == "/getStarTransactions":
            result = {"transactions": []}
        elif self.path == "/getMyStarBalance":
            result = {"amount": 0}
        elif self.path not in ("/editUserStarSubscription", "/refundStarPayment"):
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"ok": True, "result": result}).encode())


if __name__ == "__main__":
    HTTPServer(("0.0.0.0", 8091), Receiver).serve_forever()
