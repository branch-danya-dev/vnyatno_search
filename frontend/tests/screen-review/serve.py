"""Loopback-only UI review. All data, including bookmarks, lives in a disposable SQLite database."""
import argparse
from contextlib import closing
import json
import sqlite3
import tempfile
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

HERE = Path(__file__).resolve().parent
CATALOGS = {"feed": ("job", "project"), "portfolio": ("case",),
            "specialists": ("resume",), "cases": ("case",)}
HOME = "/"
def seed(path):
    records = json.loads((HERE / "records.json").read_text(encoding="utf-8"))
    with closing(sqlite3.connect(path)) as db, db:
        db.executescript("""
          CREATE TABLE records(id TEXT PRIMARY KEY, sort INTEGER, kind TEXT, searchable TEXT,
            work TEXT, status TEXT, visible INTEGER DEFAULT 1, data TEXT);
          CREATE TABLE marks(mode TEXT, id TEXT, PRIMARY KEY(mode,id));
        """)
        for index, row in enumerate(records):
            raw = json.dumps(row, ensure_ascii=False)
            db.execute("INSERT INTO records VALUES (?,?,?,?,?,?,1,?)",
                       (row["id"], index, row["kind"], raw.casefold(), "|".join(row.get("tags", [])),
                        row.get("status", ""), raw))

class Review(BaseHTTPRequestHandler):
    def send(self, value, code=200, mime="application/json; charset=utf-8"):
        payload = value if isinstance(value, bytes) else json.dumps(value, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        try:
            self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def do_GET(self):
        u = urlsplit(self.path)
        params = dict((k, v[0]) for k, v in parse_qs(u.query).items())
        path = u.path
        if path in (HOME, "/index.html"):
            return self.send(self.server.index.read_bytes(), mime="text/html; charset=utf-8")
        with closing(sqlite3.connect(self.server.db)) as db, db:
            if path == "/media/koi.png":
                if not db.execute("SELECT visible FROM records WHERE id='visual' AND visible=1").fetchone():
                    return self.send({}, 404)
                return self.send(self.server.media.read_bytes(), mime="image/png")
            if path.startswith("/api/item/"):
                row = db.execute("SELECT data FROM records WHERE id=? AND visible=1", (path.split("/")[-1],)).fetchone()
                return self.send(json.loads(row[0])) if row else self.send({}, 404)
            if path != "/api/catalog":
                return self.send({}, 404)
            catalog = params.get("catalog", "feed")
            if catalog not in CATALOGS:
                return self.send({}, 400)
            kinds = CATALOGS[catalog]
            where = "visible=1 AND kind IN (" + ",".join("?" for _ in kinds) + ")"
            args = list(kinds)
            for key, clause in (("q","instr(searchable, ?) > 0"), ("kind","kind=?"),
                                ("status","status=?"), ("work","instr(work, ?) > 0")):
                if params.get(key):
                    where += " AND " + clause
                    value = params[key]
                    args.append(value.casefold() if key == "q" else value)
            try:
                offset = max(0, int(params.get("offset", "0")))
            except ValueError:
                return self.send({}, 400)
            total = db.execute("SELECT count(*) FROM records WHERE " + where, args).fetchone()[0]
            offset = min(offset, max(0, total-1))
            anchor = params.get("anchor")
            if anchor:
                found = db.execute("SELECT sort FROM records WHERE " + where + " AND id=?", [*args, anchor]).fetchone()
                if found:
                    offset = db.execute("SELECT count(*) FROM records WHERE " + where + " AND sort<?", [*args,found[0]]).fetchone()[0]
            size = 2
            start = offset // size * size
            rows = db.execute("SELECT data, EXISTS (SELECT 1 FROM marks WHERE marks.id=records.id AND mode=?) FROM records WHERE " + where + " ORDER BY sort LIMIT ? OFFSET ?", [params.get("mode","work"), *args,size,start])
            return self.send({"items":[dict(json.loads(row), saved=bool(saved)) for row,saved in rows],
                              "start":start,"index":offset,"total":total,"size":size})

    def bookmark(self, save):
        if self.headers.get("Origin") and urlsplit(self.headers["Origin"]).netloc != self.headers.get("Host"):
            return self.send({},403)
        segments = urlsplit(self.path).path.strip("/").split("/")
        if len(segments)!=4 or segments[:2]!=["api","marks"] or segments[2] not in ("work","hire"):
            return self.send({},404)
        mode, rid = segments[2:]
        with closing(sqlite3.connect(self.server.db)) as db, db:
            if not db.execute("SELECT 1 FROM records WHERE id=? AND visible=1",(rid,)).fetchone():
                return self.send({},404)
            if save:
                db.execute("INSERT OR IGNORE INTO marks VALUES (?,?)",(mode,rid))
            else:
                db.execute("DELETE FROM marks WHERE mode=? AND id=?",(mode,rid))
        return self.send({"saved":save})
    def do_PUT(self):
        self.bookmark(True)
    def do_DELETE(self):
        self.bookmark(False)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4289)
    parser.add_argument("--index", type=Path, default=HERE / "index.html")
    parser.add_argument("--media", type=Path, default=HERE / "koi.png")
    parser.add_argument("--open", action="store_true")
    parser.add_argument("--test-info", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--snapshot", action="store_true", help="Export visible fixture records for the standalone HTML")
    args = parser.parse_args()
    if args.snapshot:
        with tempfile.TemporaryDirectory(prefix="screen-export-") as directory:
            path = Path(directory) / "review.db"
            seed(path)
            with closing(sqlite3.connect(path)) as db:
                rows = db.execute("SELECT data FROM records WHERE visible=1 ORDER BY sort")
                print(json.dumps([json.loads(r[0]) for r in rows]))
        return
    if not args.index.is_file() or not args.media.is_file():
        parser.error("Use the extracted review archive or build it with node tests/screen-review/build.mjs.")
    with tempfile.TemporaryDirectory(prefix="vnyatno-review-") as directory, ThreadingHTTPServer(("127.0.0.1",args.port),Review) as server:
        server.db = Path(directory) / "review.db"
        seed(server.db)
        server.index,server.media = args.index,args.media
        url = f"http://127.0.0.1:{server.server_port}/"
        print(json.dumps({"url":url,"database":str(server.db)}) if args.test_info else url,flush=True)
        if args.open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
if __name__ == "__main__":
    main()

