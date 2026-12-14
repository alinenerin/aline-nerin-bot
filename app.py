"""Receive-only HTTP service for Ly's Omni webhook integration."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hmac
import json
import os
from omni_gateway import ingest, list_inbox, inbox_item

DB_PATH = os.environ.get("LY_DB_PATH", "ly_inbox.sqlite3")

class Handler(BaseHTTPRequestHandler):
    def _json(self, status, body):
        raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _authorized(self, header, env_name):
        expected = os.environ.get(env_name, "")
        supplied = self.headers.get(header, "")
        return bool(expected) and hmac.compare_digest(supplied, expected)

    def do_GET(self):
        if self.path == "/health":
            return self._json(200, {"ok": True, "mode": "receive_only"})
        if self.path.startswith("/inbox"):
            if not self._authorized("X-API-Key", "LY_INBOX_KEY"):
                return self._json(401, {"error": "unauthorized"})
            if self.path == "/inbox":
                return self._json(200, {"items": list_inbox(DB_PATH)})
            if self.path.startswith("/inbox/"):
                message_id = self.path[len("/inbox/"):]
                item = inbox_item(DB_PATH, message_id)
                return self._json(200, item) if item else self._json(404, {"error": "not_found"})
        return self._json(404, {"error": "not_found"})

    def do_POST(self):
        if self.path != "/webhook":
            return self._json(404, {"error": "not_found"})
        if not self._authorized("X-API-Key", "LY_OMNI_WEBHOOK_KEY"):
            return self._json(401, {"error": "unauthorized"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 1_000_000:
                return self._json(413, {"error": "invalid_payload_size"})
            payload = json.loads(self.rfile.read(length))
            result = ingest(payload, DB_PATH)
            return self._json(202, result)
        except (ValueError, TypeError, json.JSONDecodeError):
            return self._json(400, {"error": "invalid_json"})

    def log_message(self, *_):
        pass

if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "10000"))), Handler).serve_forever()
