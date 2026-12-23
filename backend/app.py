"""CareBridge secure REST API server using Python standard library + Argon2id."""

from __future__ import annotations

import json
import mimetypes
import sqlite3
from datetime import datetime, timedelta, timezone
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

from .config import BASE_DIR, Settings, get_settings
from .db import get_connection, init_db
from .health_engine import answer_health_question, evaluate_risk_assessment
from .security import (
    SESSION_COOKIE_NAME,
    SlidingWindowRateLimiter,
    generate_session_token,
    hash_password,
    hash_token,
    new_record_id,
    utc_now_iso,
    validate_email,
    validate_password_strength,
    verify_password,
)


class CareBridgeServer(ThreadingHTTPServer):
    allow_reuse_address = True

    def __init__(self, server_address: tuple[str, int], handler_cls: type[BaseHTTPRequestHandler], settings: Settings):
        self.settings = settings
        self.rate_limiter = SlidingWindowRateLimiter()
        init_db(settings.db_path)
        super().__init__(server_address, handler_cls)


class CareBridgeHandler(BaseHTTPRequestHandler):
    server: CareBridgeServer
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        # Suppress default request logging to avoid leaking query strings or PII
        return

    # ------------------------------------------------------------------
    # Response helpers
    # ------------------------------------------------------------------
    def _apply_common_headers(self, is_api: bool = True) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
            "script-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'",
        )
        if is_api:
            self.send_header("Cache-Control", "no-store")

        origin = self.headers.get("Origin", "")
        if origin and origin in self.server.settings.allowed_origins:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Credentials", "true")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
            self.send_header("Vary", "Origin")

    def _send_json(
        self,
        status: int,
        payload: dict[str, Any],
        extra_headers: list[tuple[str, str]] | None = None,
    ) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._apply_common_headers(is_api=True)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _send_error_json(self, status: int, error: str, code: str = "error") -> None:
        self._send_json(status, {"error": error, "code": code})

    def _read_json_body(self) -> tuple[dict[str, Any] | None, str | None]:
        raw_len = self.headers.get("Content-Length")
        if raw_len is None:
            return None, "Content-Length header is required."
        try:
            length = int(raw_len)
        except ValueError:
            return None, "Invalid Content-Length header."
        if length < 0 or length > self.server.settings.max_body_bytes:
            return None, f"Request body exceeds maximum allowed size ({self.server.settings.max_body_bytes} bytes)."
        if length == 0:
            return {}, None
        raw_bytes = self.rfile.read(length)
        try:
            data = json.loads(raw_bytes.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return None, "Malformed JSON request body."
        if not isinstance(data, dict):
            return None, "JSON body must be an object."
        return data, None

    def _cookie_header(self, token: str, max_age: int) -> str:
        parts = [
            f"{SESSION_COOKIE_NAME}={token}",
            "Path=/",
            "HttpOnly",
            "SameSite=Lax",
            f"Max-Age={max_age}",
        ]
        if self.server.settings.cookie_secure:
            parts.append("Secure")
        return "; ".join(parts)

    # ------------------------------------------------------------------
    # Auth & Audit helpers
    # ------------------------------------------------------------------
    def _extract_token(self) -> tuple[str | None, str]:
        auth_header = self.headers.get("Authorization", "")
        if auth_header.lower().startswith("bearer "):
            tok = auth_header[7:].strip()
            if tok:
                return tok, "bearer"

        cookie_header = self.headers.get("Cookie", "")
        if cookie_header:
            cookie = SimpleCookie()
            try:
                cookie.load(cookie_header)
                if SESSION_COOKIE_NAME in cookie:
                    val = cookie[SESSION_COOKIE_NAME].value.strip()
                    if val:
                        return val, "cookie"
            except Exception:
                pass
        return None, "none"

    def _authenticate(self, conn: sqlite3.Connection) -> tuple[sqlite3.Row | None, str, str | None]:
        raw_token, auth_source = self._extract_token()
        if not raw_token:
            return None, auth_source, None

        t_hash = hash_token(raw_token)
        row = conn.execute(
            """
            SELECT u.id, u.email, u.display_name, u.created_at, s.id AS session_id, s.expires_at
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ?
            """,
            (t_hash,),
        ).fetchone()
        if not row:
            return None, auth_source, None

        expires_at = datetime.fromisoformat(row["expires_at"])
        if expires_at <= datetime.now(timezone.utc):
            conn.execute("DELETE FROM sessions WHERE id = ?", (row["session_id"],))
            conn.commit()
            return None, auth_source, None

        return row, auth_source, row["session_id"]

    def _require_csrf_if_cookie(self, auth_source: str) -> bool:
        if auth_source == "cookie":
            return self.headers.get("X-Requested-With") == "CareBridge"
        return True

    def _audit(
        self,
        conn: sqlite3.Connection,
        user_id: str | None,
        action: str,
        resource_type: str | None = None,
        resource_id: str | None = None,
    ) -> None:
        client_ip = self.client_address[0] if self.client_address else None
        conn.execute(
            """
            INSERT INTO audit_logs (user_id, action, resource_type, resource_id, client_ip, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (user_id, action, resource_type, resource_id, client_ip, utc_now_iso()),
        )

    def _check_rate_limit(self, bucket: str, limit: int) -> bool:
        client_ip = self.client_address[0] if self.client_address else "unknown"
        allowed, retry_after = self.server.rate_limiter.allow(
            f"{bucket}:{client_ip}",
            limit,
            self.server.settings.rate_window_seconds,
        )
        if not allowed:
            self._send_json(
                HTTPStatus.TOO_MANY_REQUESTS,
                {"error": "Too many requests. Please wait before trying again.", "code": "rate_limited"},
                extra_headers=[("Retry-After", str(retry_after))],
            )
            return False
        return True

    # ------------------------------------------------------------------
    # HTTP Method Dispatch
    # ------------------------------------------------------------------
    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(HTTPStatus.NO_CONTENT)
        self._apply_common_headers(is_api=True)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path

        if not path.startswith("/api/"):
            self._serve_static(path)
            return

        if not self._check_rate_limit("api", self.server.settings.api_rate_limit):
            return

        if path == "/api/health":
            self._send_json(HTTPStatus.OK, {"status": "ok", "service": "CareBridge API"})
            return

        conn = get_connection(self.server.settings.db_path)
        try:
            user, _src, _sid = self._authenticate(conn)
            if not user:
                self._send_error_json(HTTPStatus.UNAUTHORIZED, "Authentication required.", "unauthorized")
                return

            if path == "/api/auth/me":
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "user": {
                            "id": user["id"],
                            "email": user["email"],
                            "display_name": user["display_name"],
                            "created_at": user["created_at"],
                        }
                    },
                )
                return

            if path == "/api/records":
                self._handle_list_records(conn, user["id"], parsed.query)
                return

            if path.startswith("/api/records/"):
                parts = [p for p in path.split("/") if p]
                if len(parts) == 4:
                    self._handle_get_record(conn, user["id"], parts[2], parts[3])
                    return

            self._send_error_json(HTTPStatus.NOT_FOUND, "Endpoint not found.", "not_found")
        finally:
            conn.close()

    def do_POST(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path

        if not path.startswith("/api/"):
            self._send_error_json(HTTPStatus.NOT_FOUND, "Endpoint not found.", "not_found")
            return

        is_auth_route = path in ("/api/auth/register", "/api/auth/login")
        limit = self.server.settings.auth_rate_limit if is_auth_route else self.server.settings.api_rate_limit
        bucket = "auth" if is_auth_route else "api"
        if not self._check_rate_limit(bucket, limit):
            return

        body, err = self._read_json_body()
        if err is not None or body is None:
            self._send_error_json(HTTPStatus.BAD_REQUEST, err or "Invalid body.", "bad_request")
            return

        conn = get_connection(self.server.settings.db_path)
        try:
            if path == "/api/auth/register":
                self._handle_register(conn, body)
                return
            if path == "/api/auth/login":
                self._handle_login(conn, body)
                return

            user, auth_src, session_id = self._authenticate(conn)
            if not user:
                self._send_error_json(HTTPStatus.UNAUTHORIZED, "Authentication required.", "unauthorized")
                return
            if not self._require_csrf_if_cookie(auth_src):
                self._send_error_json(HTTPStatus.FORBIDDEN, "Missing required X-Requested-With header.", "csrf_failed")
                return

            if path == "/api/auth/logout":
                self._handle_logout(conn, user["id"], session_id)
                return
            if path == "/api/assistant/ask":
                self._handle_ask_assistant(conn, user["id"], body)
                return
            if path == "/api/risk-assessments":
                self._handle_create_risk_assessment(conn, user["id"], body)
                return

            self._send_error_json(HTTPStatus.NOT_FOUND, "Endpoint not found.", "not_found")
        finally:
            conn.close()

    def do_DELETE(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path

        if not path.startswith("/api/"):
            self._send_error_json(HTTPStatus.NOT_FOUND, "Endpoint not found.", "not_found")
            return

        if not self._check_rate_limit("api", self.server.settings.api_rate_limit):
            return

        conn = get_connection(self.server.settings.db_path)
        try:
            user, auth_src, _sid = self._authenticate(conn)
            if not user:
                self._send_error_json(HTTPStatus.UNAUTHORIZED, "Authentication required.", "unauthorized")
                return
            if not self._require_csrf_if_cookie(auth_src):
                self._send_error_json(HTTPStatus.FORBIDDEN, "Missing required X-Requested-With header.", "csrf_failed")
                return

            if path == "/api/records":
                self._handle_delete_all_records(conn, user["id"])
                return

            if path.startswith("/api/records/"):
                parts = [p for p in path.split("/") if p]
                if len(parts) == 4:
                    self._handle_delete_record(conn, user["id"], parts[2], parts[3])
                    return

            if path == "/api/account":
                self._handle_delete_account(conn, user["id"])
                return

            self._send_error_json(HTTPStatus.NOT_FOUND, "Endpoint not found.", "not_found")
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # Route Handlers
    # ------------------------------------------------------------------
    def _create_session(self, conn: sqlite3.Connection, user_id: str) -> str:
        raw_token, token_hash = generate_session_token()
        expires_at = (
            datetime.now(timezone.utc) + timedelta(seconds=self.server.settings.session_ttl_seconds)
        ).isoformat()
        conn.execute(
            """
            INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (new_record_id("sess"), user_id, token_hash, utc_now_iso(), expires_at),
        )
        return raw_token

    def _handle_register(self, conn: sqlite3.Connection, body: dict[str, Any]) -> None:
        email = validate_email(body.get("email", ""))
        if not email:
            self._send_error_json(HTTPStatus.BAD_REQUEST, "Please provide a valid email address.", "invalid_email")
            return

        password = body.get("password", "")
        pw_err = validate_password_strength(password)
        if pw_err:
            self._send_error_json(HTTPStatus.BAD_REQUEST, pw_err, "weak_password")
            return

        raw_display_name = body.get("display_name", "")
        if not isinstance(raw_display_name, str):
            self._send_error_json(
                HTTPStatus.BAD_REQUEST,
                "Display name must be a string.",
                "invalid_name",
            )
            return
        display_name = raw_display_name.strip() or email.split("@")[0]
        if len(display_name) > 80:
            self._send_error_json(HTTPStatus.BAD_REQUEST, "Display name must be 80 characters or fewer.", "invalid_name")
            return

        existing = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
        if existing:
            self._send_error_json(HTTPStatus.CONFLICT, "An account with this email already exists.", "email_exists")
            return

        user_id = new_record_id("usr")
        now = utc_now_iso()
        try:
            conn.execute(
                """
                INSERT INTO users (id, email, display_name, password_hash, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (user_id, email, display_name, hash_password(password), now),
            )
            raw_token = self._create_session(conn, user_id)
            self._audit(conn, user_id, "register", "user", user_id)
            conn.commit()
        except sqlite3.IntegrityError:
            conn.rollback()
            self._send_error_json(
                HTTPStatus.CONFLICT,
                "An account with this email already exists.",
                "email_exists",
            )
            return

        cookie = self._cookie_header(raw_token, self.server.settings.session_ttl_seconds)
        self._send_json(
            HTTPStatus.CREATED,
            {
                "user": {
                    "id": user_id,
                    "email": email,
                    "display_name": display_name,
                    "created_at": now,
                },
                "token": raw_token,
            },
            extra_headers=[("Set-Cookie", cookie)],
        )

    def _handle_login(self, conn: sqlite3.Connection, body: dict[str, Any]) -> None:
        email = validate_email(body.get("email", ""))
        password = body.get("password", "")
        if not email or not isinstance(password, str) or not password:
            self._send_error_json(HTTPStatus.UNAUTHORIZED, "Invalid email or password.", "invalid_credentials")
            return

        row = conn.execute(
            "SELECT id, email, display_name, password_hash, created_at FROM users WHERE email = ?",
            (email,),
        ).fetchone()
        if not row or not verify_password(row["password_hash"], password):
            self._send_error_json(HTTPStatus.UNAUTHORIZED, "Invalid email or password.", "invalid_credentials")
            return

        raw_token = self._create_session(conn, row["id"])
        self._audit(conn, row["id"], "login", "session", None)
        conn.commit()

        cookie = self._cookie_header(raw_token, self.server.settings.session_ttl_seconds)
        self._send_json(
            HTTPStatus.OK,
            {
                "user": {
                    "id": row["id"],
                    "email": row["email"],
                    "display_name": row["display_name"],
                    "created_at": row["created_at"],
                },
                "token": raw_token,
            },
            extra_headers=[("Set-Cookie", cookie)],
        )

    def _handle_logout(self, conn: sqlite3.Connection, user_id: str, session_id: str | None) -> None:
        if session_id:
            conn.execute("DELETE FROM sessions WHERE id = ? AND user_id = ?", (session_id, user_id))
        self._audit(conn, user_id, "logout", "session", session_id)
        conn.commit()
        clear_cookie = self._cookie_header("", 0)
        self._send_json(HTTPStatus.OK, {"logged_out": True}, extra_headers=[("Set-Cookie", clear_cookie)])

    def _handle_ask_assistant(self, conn: sqlite3.Connection, user_id: str, body: dict[str, Any]) -> None:
        question = body.get("question")
        if not isinstance(question, str) or not question.strip():
            self._send_error_json(HTTPStatus.BAD_REQUEST, "A non-empty question string is required.", "invalid_question")
            return
        cleaned_q = question.strip()
        if len(cleaned_q) > 1000:
            self._send_error_json(HTTPStatus.BAD_REQUEST, "Question must be 1000 characters or fewer.", "question_too_long")
            return

        save_value = body.get("save", True)
        if not isinstance(save_value, bool):
            self._send_error_json(
                HTTPStatus.BAD_REQUEST,
                "The save field must be a boolean.",
                "invalid_save",
            )
            return
        save_record = save_value
        answer = answer_health_question(cleaned_q)
        record_id = None
        created_at = utc_now_iso()

        if save_record:
            record_id = new_record_id("qa")
            conn.execute(
                """
                INSERT INTO assistant_queries (
                    id, user_id, question, safety_level, response_title, response_json, disclaimer, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    record_id,
                    user_id,
                    cleaned_q,
                    answer["safety_level"],
                    answer["title"],
                    json.dumps(answer, ensure_ascii=False),
                    answer["disclaimer"],
                    created_at,
                ),
            )
            self._audit(conn, user_id, "ask_question", "assistant", record_id)
            conn.commit()

        self._send_json(
            HTTPStatus.OK,
            {
                "record_id": record_id,
                "saved": save_record,
                "created_at": created_at,
                "question": cleaned_q,
                "answer": answer,
            },
        )

    def _handle_create_risk_assessment(self, conn: sqlite3.Connection, user_id: str, body: dict[str, Any]) -> None:
        domain = body.get("domain")
        selections = body.get("selections")
        if not isinstance(domain, str):
            self._send_error_json(HTTPStatus.BAD_REQUEST, "Risk domain is required.", "invalid_domain")
            return

        result, err = evaluate_risk_assessment(domain, selections)
        if err or result is None:
            self._send_error_json(HTTPStatus.BAD_REQUEST, err or "Invalid assessment input.", "invalid_assessment")
            return

        record_id = new_record_id("risk")
        created_at = utc_now_iso()
        conn.execute(
            """
            INSERT INTO risk_assessments (
                id, user_id, domain, domain_title, selections_json, index_score,
                range_low, range_high, tier, tier_label, breakdown_json, prompts_json,
                disclaimer, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                record_id,
                user_id,
                result["domain"],
                result["domain_title"],
                json.dumps(result["selections"], ensure_ascii=False),
                result["index_score"],
                result["range_low"],
                result["range_high"],
                result["tier"],
                result["tier_label"],
                json.dumps(result["breakdown"], ensure_ascii=False),
                json.dumps(result["suggested_doctor_questions"], ensure_ascii=False),
                result["disclaimer"],
                created_at,
            ),
        )
        self._audit(conn, user_id, "create_risk_assessment", "risk", record_id)
        conn.commit()

        self._send_json(
            HTTPStatus.CREATED,
            {
                "record": {
                    "id": record_id,
                    "record_type": "risk",
                    "created_at": created_at,
                    **result,
                }
            },
        )

    def _serialize_risk_row(self, r: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": r["id"],
            "record_type": "risk",
            "domain": r["domain"],
            "domain_title": r["domain_title"],
            "selections": json.loads(r["selections_json"]),
            "index_score": r["index_score"],
            "range_low": r["range_low"],
            "range_high": r["range_high"],
            "tier": r["tier"],
            "tier_label": r["tier_label"],
            "breakdown": json.loads(r["breakdown_json"]),
            "suggested_doctor_questions": json.loads(r["prompts_json"]),
            "disclaimer": r["disclaimer"],
            "created_at": r["created_at"],
        }

    def _serialize_assistant_row(self, r: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": r["id"],
            "record_type": "assistant",
            "question": r["question"],
            "safety_level": r["safety_level"],
            "response_title": r["response_title"],
            "answer": json.loads(r["response_json"]),
            "disclaimer": r["disclaimer"],
            "created_at": r["created_at"],
        }

    def _handle_list_records(self, conn: sqlite3.Connection, user_id: str, query_str: str) -> None:
        qs = parse_qs(query_str)
        rec_type = (qs.get("type", ["all"])[0] or "all").lower()
        if rec_type not in ("all", "risk", "assistant"):
            self._send_error_json(HTTPStatus.BAD_REQUEST, "Invalid type filter. Use all, risk, or assistant.", "bad_request")
            return

        try:
            limit = min(100, max(1, int(qs.get("limit", ["50"])[0])))
            offset = max(0, int(qs.get("offset", ["0"])[0]))
        except ValueError:
            self._send_error_json(HTTPStatus.BAD_REQUEST, "Invalid pagination parameters.", "bad_request")
            return

        records: list[dict[str, Any]] = []
        if rec_type in ("all", "risk"):
            rows = conn.execute(
                "SELECT * FROM risk_assessments WHERE user_id = ? ORDER BY created_at DESC",
                (user_id,),
            ).fetchall()
            records.extend(self._serialize_risk_row(r) for r in rows)

        if rec_type in ("all", "assistant"):
            rows = conn.execute(
                "SELECT * FROM assistant_queries WHERE user_id = ? ORDER BY created_at DESC",
                (user_id,),
            ).fetchall()
            records.extend(self._serialize_assistant_row(r) for r in rows)

        records.sort(key=lambda item: item["created_at"], reverse=True)
        total = len(records)
        paged = records[offset : offset + limit]

        self._audit(conn, user_id, "list_records", rec_type, None)
        conn.commit()
        self._send_json(HTTPStatus.OK, {"total": total, "limit": limit, "offset": offset, "records": paged})

    def _handle_get_record(self, conn: sqlite3.Connection, user_id: str, rec_type: str, rec_id: str) -> None:
        if rec_type == "risk":
            row = conn.execute(
                "SELECT * FROM risk_assessments WHERE id = ? AND user_id = ?",
                (rec_id, user_id),
            ).fetchone()
            if not row:
                self._send_error_json(HTTPStatus.NOT_FOUND, "Record not found.", "not_found")
                return
            self._send_json(HTTPStatus.OK, {"record": self._serialize_risk_row(row)})
            return

        if rec_type == "assistant":
            row = conn.execute(
                "SELECT * FROM assistant_queries WHERE id = ? AND user_id = ?",
                (rec_id, user_id),
            ).fetchone()
            if not row:
                self._send_error_json(HTTPStatus.NOT_FOUND, "Record not found.", "not_found")
                return
            self._send_json(HTTPStatus.OK, {"record": self._serialize_assistant_row(row)})
            return

        self._send_error_json(HTTPStatus.BAD_REQUEST, "Record type must be 'risk' or 'assistant'.", "bad_request")

    def _handle_delete_record(self, conn: sqlite3.Connection, user_id: str, rec_type: str, rec_id: str) -> None:
        if rec_type == "risk":
            cur = conn.execute("DELETE FROM risk_assessments WHERE id = ? AND user_id = ?", (rec_id, user_id))
        elif rec_type == "assistant":
            cur = conn.execute("DELETE FROM assistant_queries WHERE id = ? AND user_id = ?", (rec_id, user_id))
        else:
            self._send_error_json(HTTPStatus.BAD_REQUEST, "Record type must be 'risk' or 'assistant'.", "bad_request")
            return

        if cur.rowcount == 0:
            self._send_error_json(HTTPStatus.NOT_FOUND, "Record not found.", "not_found")
            return

        self._audit(conn, user_id, "delete_record", rec_type, rec_id)
        conn.commit()
        self._send_json(HTTPStatus.OK, {"deleted": True, "record_type": rec_type, "id": rec_id})

    def _handle_delete_all_records(self, conn: sqlite3.Connection, user_id: str) -> None:
        c1 = conn.execute("DELETE FROM risk_assessments WHERE user_id = ?", (user_id,)).rowcount
        c2 = conn.execute("DELETE FROM assistant_queries WHERE user_id = ?", (user_id,)).rowcount
        self._audit(conn, user_id, "delete_all_records", "all", None)
        conn.commit()
        self._send_json(
            HTTPStatus.OK,
            {"deleted": True, "removed_risk_assessments": c1, "removed_assistant_queries": c2},
        )

    def _handle_delete_account(self, conn: sqlite3.Connection, user_id: str) -> None:
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        conn.commit()
        clear_cookie = self._cookie_header("", 0)
        self._send_json(HTTPStatus.OK, {"account_deleted": True}, extra_headers=[("Set-Cookie", clear_cookie)])

    # ------------------------------------------------------------------
    # Static Frontend Serving (optional, path-traversal safe)
    # ------------------------------------------------------------------
    def _serve_static(self, req_path: str) -> None:
        if not self.server.settings.serve_static:
            self._send_error_json(HTTPStatus.NOT_FOUND, "Not found.", "not_found")
            return

        try:
            decoded_path = unquote(req_path)
        except (UnicodeDecodeError, ValueError):
            self._send_error_json(HTTPStatus.BAD_REQUEST, "Invalid path.", "bad_request")
            return

        clean = "index.html" if decoded_path in ("", "/") else decoded_path.lstrip("/")
        if clean.startswith("backend") or clean.startswith("tests") or clean.startswith("."):
            self._send_error_json(HTTPStatus.FORBIDDEN, "Forbidden.", "forbidden")
            return

        try:
            target = (BASE_DIR / clean).resolve()
            root = BASE_DIR.resolve()
            target.relative_to(root)
        except ValueError:
            self._send_error_json(HTTPStatus.FORBIDDEN, "Forbidden.", "forbidden")
            return

        if not target.is_file():
            self._send_error_json(HTTPStatus.NOT_FOUND, "File not found.", "not_found")
            return

        mime, _ = mimetypes.guess_type(str(target))
        data = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self._apply_common_headers(is_api=False)
        self.send_header("Content-Type", f"{mime or 'application/octet-stream'}; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def create_server(settings: Settings | None = None) -> CareBridgeServer:
    cfg = settings or get_settings()
    return CareBridgeServer((cfg.host, cfg.port), CareBridgeHandler, cfg)
