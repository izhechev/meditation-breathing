import argparse
import json
import re
import sqlite3
from contextlib import closing
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

APP_DIR = Path(__file__).resolve().parent
STATIC_PATHS = {"/", "/index.html", "/style.css", "/app.js", "/audio.js", "/soft-rain.mp3"}
PROGRESS_PATH = "/api/progress"
SESSION_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
MAX_SESSIONS = 500


class AppHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, database, **kwargs):
        self.database = database
        super().__init__(*args, directory=APP_DIR, **kwargs)

    def check_host(self):
        port = self.server.server_port
        if self.headers.get("Host") in {f"127.0.0.1:{port}", f"localhost:{port}"}:
            return True
        self.send_error(403)
        return False

    def do_GET(self):
        if not self.check_host():
            return
        path = urlsplit(self.path).path
        if path == PROGRESS_PATH:
            self.send_progress()
        elif path in STATIC_PATHS:
            super().do_GET()
        else:
            self.send_error(404)

    def do_HEAD(self):
        if not self.check_host():
            return
        if urlsplit(self.path).path in STATIC_PATHS:
            super().do_HEAD()
        else:
            self.send_error(404)

    def do_POST(self):
        if not self.check_host():
            return
        if urlsplit(self.path).path != PROGRESS_PATH:
            self.send_error(404)
            return
        if self.headers.get_content_type() != "application/json":
            self.send_error(415)
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 65536:
                raise ValueError
            ids = json.loads(self.rfile.read(length))
            if not isinstance(ids, list) or not 0 < len(ids) <= MAX_SESSIONS:
                raise ValueError
            if not all(isinstance(item, str) and SESSION_ID.fullmatch(item) for item in ids):
                raise ValueError
        except (ValueError, RecursionError):
            self.send_error(400, "Invalid session IDs")
            return

        self.send_progress(ids)

    def send_progress(self, ids=()):
        try:
            with closing(sqlite3.connect(self.database)) as connection:
                if ids:
                    with connection:
                        connection.executemany(
                            "INSERT INTO sessions(id) VALUES (?) ON CONFLICT(id) DO NOTHING",
                            [(session_id,) for session_id in ids],
                        )
                rows = connection.execute("SELECT id FROM sessions").fetchall()
        except sqlite3.Error as error:
            self.log_error("Database unavailable: %s", error)
            self.send_error(503, "Progress is temporarily unavailable")
            return

        body = json.dumps([row[0] for row in rows]).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)


def main():
    parser = argparse.ArgumentParser(description="Run Meditation on this Mac.")
    parser.add_argument("--port", type=int, default=8455)
    parser.add_argument("--database", type=Path, default=APP_DIR / ".data" / "progress.sqlite3")
    options = parser.parse_args()
    options.database.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with closing(sqlite3.connect(options.database)) as connection, connection:
        connection.execute("CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY NOT NULL)")

    handler = partial(AppHandler, database=options.database)
    with ThreadingHTTPServer(("127.0.0.1", options.port), handler) as server:
        print(f"Meditation is running at http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
