#!/usr/bin/env python3
"""Bridge for the vegaChart demo page.

Serves the example/ static dir and proxies:
  POST /query  {"sql": "..."}  -> heavydb execute -> JSON rows
  POST /render {"vega": "..."} -> thrift render_vega -> {"image": b64png}

Resilience (learned from maraathi flapping):
  - starts even when heavydb is unreachable; connects lazily
  - every request gets retries: drop the dead thrift session, reconnect,
    retry — a healed tunnel/server needs no bridge restart
  - during a flap requests fail fast with a clear error; next request
    after recovery just works

Run:  /tmp/pyh-venv/bin/python scripts/vega_bridge.py
(heavydb module lives in the pyheavydb venv, not system python)
"""
import base64
import json
import os
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import heavydb

EXAMPLE_DIR = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "..", "example")
HOST, PORT = "127.0.0.1", 16310
DBNAME, USER, PW = "heavyai", "admin", "HyperInteractive"
LISTEN = 8799
ATTEMPTS = 3            # retry budget per request
RETRY_SLEEP = 1.0       # between retries

_con = None
_lock = threading.Lock()


def _get_con():
    """Return the shared thrift connection, connecting lazily."""
    global _con
    with _lock:
        if _con is None:
            _con = heavydb.connect(host=HOST, port=PORT, dbname=DBNAME,
                                   user=USER, password=PW)
        return _con


def _drop_con():
    """Kill the shared connection after a thrift error."""
    global _con
    with _lock:
        try:
            _con.close()
        except Exception:
            pass
        _con = None


def _run(fn):
    """Run fn(con) with reconnect+retry; raises after ATTEMPTS."""
    err = None
    for attempt in range(ATTEMPTS):
        try:
            return fn(_get_con())
        except Exception as e:  # dead session, dead tunnel, dead server
            err = e
            _drop_con()
            if attempt < ATTEMPTS - 1:
                time.sleep(RETRY_SLEEP)
    raise err


class H(BaseHTTPRequestHandler):
    def log_message(self, fmt, *a):
        print("[%s] %s" % (time.strftime("%H:%M:%S"), fmt % a), flush=True)

    def _send_json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_body(self):
        n = int(self.headers.get("Content-Length", 0))
        return self.rfile.read(n)

    def do_POST(self):
        try:
            body = json.loads(self._read_body() or b"{}")
        except Exception as e:
            self._send_json({"error": str(e)}, 400)
            return
        try:
            if self.path == "/query":
                sql = body.get("sql", "")

                def q(c):
                    cur = c.execute(sql)
                    cols = [d[0] for d in (cur.description or [])]
                    return [dict(zip(cols, r)) for r in cur.fetchall()]

                self._send_json(_run(q))
            elif self.path == "/render":
                vega = body.get("vega", "")

                def r(c):
                    return c._client.render_vega(
                        c._session, 1, vega, 0, uuid.uuid4().hex[:8])

                res = _run(r)
                self._send_json(
                    {"image": base64.b64encode(res.image).decode(),
                     "nonce": getattr(res, "nonce", None)})
            else:
                self._send_json({"error": "unknown path"}, 404)
        except Exception as e:
            self._send_json({"error": "%s: %s" % (type(e).__name__, e)}, 500)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/":
            path = "/exampleVegaChart.html"
        fs = os.path.normpath(os.path.join(EXAMPLE_DIR, path.lstrip("/")))
        if not fs.startswith(EXAMPLE_DIR) or not os.path.isfile(fs):
            self.send_response(404)
            self.end_headers()
            self.wfile.write(b"not found")
            return
        ctype = ("text/html" if fs.endswith(".html")
                 else "application/javascript" if fs.endswith(".js")
                 else "text/css" if fs.endswith(".css")
                 else "font/ttf" if fs.endswith(".ttf")
                 else "application/octet-stream")
        with open(fs, "rb") as f:
            body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    print("bridge on http://127.0.0.1:%d -> heavydb %s:%d db=%s"
          % (LISTEN, HOST, PORT, DBNAME), flush=True)
    ThreadingHTTPServer(("127.0.0.1", LISTEN), H).serve_forever()
