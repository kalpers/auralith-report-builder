"""A stand-in for Snowflake's SQL API, for tests. It isn't Snowflake: fakesnow translates the SQL for DuckDB,
so types, rounding and errors can differ. Sign-in is checked as Snowflake's documentation describes it."""

import base64
import hashlib
import json
import threading
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import fakesnow
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding

lock = threading.Lock()
state = {"public": None, "connection": None, "parts": {}, "known": {}, "patch": None}


def decode(part):
    return base64.urlsafe_b64decode(part + "=" * (-len(part) % 4))


def signed_in(headers):
    token = (headers.get("Authorization") or "").removeprefix("Bearer ")
    if headers.get("X-Snowflake-Authorization-Token-Type") != "KEYPAIR_JWT" or token.count(".") != 2:
        return False
    head, body, signature = token.split(".")
    public = state["public"]
    try:
        public.verify(decode(signature), f"{head}.{body}".encode(), padding.PKCS1v15(), hashes.SHA256())
    except Exception:
        return False
    der = public.public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    print_ = "SHA256:" + base64.b64encode(hashlib.sha256(der).digest()).decode()
    claims, now = json.loads(decode(body)), datetime.now(timezone.utc).timestamp()
    return (
        claims["iss"] == f"MYORG-TEST.REPORT_READER.{print_}"
        and claims["sub"] == "MYORG-TEST.REPORT_READER"
        and claims["iat"] <= now + 5 < claims["exp"] <= claims["iat"] + 3600
    )


def kind(value):
    if isinstance(value, bool):
        return "BOOLEAN"
    return "REAL" if isinstance(value, float) else "TEXT" if isinstance(value, str) else "FIXED"


def known(statement):
    """Answers that fakesnow can't work out. The test says what they are."""
    for start, rows in state["known"].items():
        if start in statement:
            names = list(rows[0]) if rows else []
            data = [[None if row[name] is None else str(row[name]) for name in names] for row in rows]
            return [{"name": name, "type": kind(rows[0][name])} for name in names], data


def run(request):
    answer = known(request["statement"])
    if answer:
        return answer
    cursor = state["connection"].cursor()
    values = [request["bindings"][str(i + 1)]["value"] for i in range(len(request.get("bindings", {})))]
    cursor.execute(request["statement"], values or None)
    rows = cursor.fetchall()
    names = [column[0] for column in cursor.description or []]
    types = [next((kind(row[i]) for row in rows if row[i] is not None), "TEXT") for i in range(len(names))]
    data = [[None if value is None else str(value).lower() if isinstance(value, bool) else str(value) for value in row] for row in rows]
    return [{"name": name, "type": type_} for name, type_ in zip(names, types)], data


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def answer(self, status, body):
        content = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        if self.path == "/health":
            return self.answer(200, {})
        if not signed_in(self.headers):
            return self.answer(401, {"code": "390144", "message": "JWT token is invalid."})
        path, _, query = self.path.partition("?partition=")
        with lock:
            parts = state["parts"].get(path.rsplit("/", 1)[1])
        if parts is None:
            return self.answer(404, {})
        return self.answer(200, {"data": parts[int(query or 0)]})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path == "/test/reset":
            with lock:
                # The data is gone once the patch ends, so each one lasts until the next.
                if state["patch"]:
                    state["patch"].__exit__(None, None, None)
                state["patch"] = fakesnow.patch()
                state["patch"].__enter__()
                import snowflake.connector

                state["public"] = serialization.load_pem_public_key(body["publicKey"].encode())
                state["connection"] = snowflake.connector.connect(database="SAMPLE", schema="PUBLIC", paramstyle="qmark")
            return self.answer(200, {})
        if self.path == "/test/known":
            with lock:
                state["known"] = body
            return self.answer(200, {})
        if self.path == "/test/run":
            with lock:
                for statement in body:
                    try:
                        state["connection"].cursor().execute(statement)
                    except Exception as error:
                        return self.answer(500, {"statement": statement[:300], "message": str(error)[:500]})
            return self.answer(200, {})
        if not signed_in(self.headers):
            return self.answer(401, {"code": "390144", "message": "JWT token is invalid."})
        if body.get("warehouse") != "TEST_WH":
            return self.answer(422, {"code": "000606", "sqlState": "57P03", "message": "No active warehouse selected in the current session."})
        if body.get("database") != "SAMPLE":
            return self.answer(422, {"code": "390201", "sqlState": "02000", "message": "The requested database does not exist or not authorized."})
        try:
            with lock:
                types, data = run(body)
                handle = str(uuid.uuid4())
                # Small parts, so reading them all is tested too.
                parts = [data[i : i + 100] for i in range(0, len(data), 100)] or [[]]
                state["parts"][handle] = parts
        except Exception as error:
            number = getattr(error, "errno", None)
            return self.answer(422, {"code": f"{number if isinstance(number, int) and number > 0 else 1:06d}", "sqlState": getattr(error, "sqlstate", None) or "", "message": str(error)})
        self.answer(200, {
            "code": "090001", "statementHandle": handle, "data": parts[0],
            "resultSetMetaData": {"numRows": len(data), "rowType": types, "partitionInfo": [{"rowCount": len(part)} for part in parts]},
        })


ThreadingHTTPServer(("0.0.0.0", 8080), Handler).serve_forever()
