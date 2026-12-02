"""Private review adapter. Only the five synthetic personas below can sign in."""
import hashlib
import hmac
import json
import os
import time
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode
from uuid import uuid4

BASE = 660200
NAMES = ["Лада", "Семён", "Ася", "Борис", "Инна", "Марк", "Ника", "Лев", "Эмма", "Глеб", "Лия", "Нина", "Лука", "Яна", "Ева", "Артём", "Алина", "Тимур", "Вера", "Роман", "Софья", "Олег", "Саша", "Игорь", "Мила", "Зоя", "Максим", "Ирада"]
ROLES = ["Соискатель · одно резюме", "Соискатель · подписка и три резюме", "Студент · без опыта", "Работодатель", "Проектная команда"]
TOKEN = "review-only-no-telegram"

def launch(i):
    if os.environ.get("BOT_TOKEN") != TOKEN or os.environ.get("PGDATABASE") != "vnyatno_ui_review":
        raise RuntimeError("Review realm required")
    fields = {"user": json.dumps({"id": BASE+i, "first_name": NAMES[i]}, ensure_ascii=False),
              "auth_date": str(int(time.time())), "query_id": str(uuid4())}
    key = hmac.digest(b"WebAppData", TOKEN.encode(), "sha256")
    fields["hash"] = hmac.new(key, "\n".join(f"{k}={v}" for k,v in sorted(fields.items())).encode(), hashlib.sha256).hexdigest()
    return urlencode(fields)

class Host(BaseHTTPRequestHandler):
    def reply(self, body, mime, status=200):
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", mime+"; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/review/":
            opts = "".join(f'<option value="{i}">{NAMES[i]} · {role}</option>' for i,role in enumerate(ROLES))
            self.reply(Path(__file__).with_name("picker.html").read_text().replace("<!--accounts-->",opts), "text/html")
        elif self.path == "/review/sdk.js":
            cookie = SimpleCookie(self.headers.get("Cookie", ""))
            actor = cookie.get("review_person")
            theme = cookie.get("review_theme")
            if not actor or actor.value not in ("0","1","2","3","4"):
                self.reply("location.replace('/review/');","application/javascript")
                return
            data = json.dumps(launch(int(actor.value)))
            color = json.dumps("dark" if theme and theme.value=="dark" else "light")
            self.reply(f"sessionStorage.setItem('vnyatno.review.person',{actor.value}); localStorage.setItem('vnyatno.welcome.telegram.v1','1'); window.Telegram={{WebApp:{{initData:{data},colorScheme:{color},platform:'review',ready(){{}},expand(){{}},onEvent(){{}},offEvent(){{}},isVersionAtLeast(){{return false}}}}}};","application/javascript")
        else:
            self.send_error(404)

    def do_POST(self):
        if self.path!="/review/select": return self.send_error(404)
        size=int(self.headers.get("Content-Length",0))
        if not 0<size<=128: return self.send_error(400)
        form=parse_qs(self.rfile.read(size).decode())
        actor=form.get("person",[""])[0]
        theme=form.get("theme",[""])[0]
        if actor not in ("0","1","2","3","4") or theme not in ("light","dark"): return self.send_error(400)
        self.send_response(303)
        for k,v in (("person",actor),("theme",theme)):
            self.send_header("Set-Cookie",f"review_{k}={v}; Path=/review/; HttpOnly; SameSite=Strict")
        self.send_header("Location","/hire/hiring" if actor in ("3","4") else "/work/profile")
        self.send_header("Cache-Control","no-store")
        self.end_headers()

if __name__=="__main__":
    ThreadingHTTPServer(("0.0.0.0",8092), Host).serve_forever()
