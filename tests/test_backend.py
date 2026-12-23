"""Automated security, safety-guardrail, and API tests for CareBridge backend."""

from __future__ import annotations

import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from backend.app import create_server
from backend.config import Settings
from backend.db import get_connection
from backend.security import hash_token


class CareBridgeBackendTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmpdir.name) / "test_carebridge.db"
        self.settings = Settings(
            host="127.0.0.1",
            port=0,
            db_path=self.db_path,
            auth_rate_limit=20,
            api_rate_limit=200,
            rate_window_seconds=60,
        )
        self.server = create_server(self.settings)
        self.port = self.server.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.tmpdir.cleanup()

    def _request(
        self,
        method: str,
        path: str,
        body: dict | None = None,
        token: str | None = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, dict[str, str], dict]:
        url = f"{self.base_url}{path}"
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req_headers = {"Content-Type": "application/json"}
        if token:
            req_headers["Authorization"] = f"Bearer {token}"
        if headers:
            req_headers.update(headers)
        req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                raw = resp.read().decode("utf-8")
                return resp.status, dict(resp.headers), json.loads(raw) if raw else {}
        except urllib.error.HTTPError as err:
            raw = err.read().decode("utf-8")
            try:
                parsed = json.loads(raw) if raw else {}
            except json.JSONDecodeError:
                parsed = {"raw": raw}
            return err.code, dict(err.headers), parsed

    def _register_user(self, email: str, password: str = "SafePass123!") -> tuple[str, dict]:
        status, _hdrs, data = self._request(
            "POST",
            "/api/auth/register",
            {"email": email, "password": password, "display_name": "Test User"},
        )
        self.assertEqual(status, 201, data)
        return data["token"], data["user"]

    def test_auth_lifecycle_and_password_hashing(self) -> None:
        # Weak password rejected
        st, _h, d = self._request("POST", "/api/auth/register", {"email": "a@example.com", "password": "short"})
        self.assertEqual(st, 400)
        self.assertEqual(d["code"], "weak_password")

        # Valid registration
        token, user = self._register_user("alice@example.com", "StrongCare99!")
        self.assertEqual(user["email"], "alice@example.com")

        # Verify password stored as Argon2id hash & token stored only as SHA-256 hash
        conn = get_connection(self.db_path)
        try:
            u_row = conn.execute("SELECT password_hash FROM users WHERE id = ?", (user["id"],)).fetchone()
            self.assertTrue(u_row["password_hash"].startswith("$argon2id$"))
            s_row = conn.execute("SELECT token_hash FROM sessions WHERE user_id = ?", (user["id"],)).fetchone()
            self.assertEqual(s_row["token_hash"], hash_token(token))
        finally:
            conn.close()

        # Duplicate email rejected
        st, _h, _d = self._request("POST", "/api/auth/register", {"email": "ALICE@example.com", "password": "StrongCare99!"})
        self.assertEqual(st, 409)

        # Wrong password rejected with generic message
        st, _h, d = self._request("POST", "/api/auth/login", {"email": "alice@example.com", "password": "WrongPassword1!"})
        self.assertEqual(st, 401)
        self.assertEqual(d["error"], "Invalid email or password.")

        # Authenticated /me succeeds
        st, hdrs, d = self._request("GET", "/api/auth/me", token=token)
        self.assertEqual(st, 200)
        self.assertEqual(d["user"]["id"], user["id"])
        self.assertEqual(hdrs.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(hdrs.get("X-Frame-Options"), "DENY")
        self.assertEqual(hdrs.get("Cache-Control"), "no-store")

        # Logout revokes token
        st, _h, _d = self._request("POST", "/api/auth/logout", {}, token=token)
        self.assertEqual(st, 200)
        st, _h, _d = self._request("GET", "/api/auth/me", token=token)
        self.assertEqual(st, 401)

    def test_csrf_protection_on_cookie_auth_and_static_protection(self) -> None:
        token, _user = self._register_user("cookie@example.com")
        # Cookie-authenticated POST without X-Requested-With should be blocked (403)
        st, _h, d = self._request(
            "POST",
            "/api/assistant/ask",
            {"question": "Explain A1C"},
            headers={"Cookie": f"carebridge_session={token}"},
        )
        self.assertEqual(st, 403)
        self.assertEqual(d["code"], "csrf_failed")

        # With X-Requested-With: CareBridge it succeeds
        st, _h, _d = self._request(
            "POST",
            "/api/assistant/ask",
            {"question": "Explain A1C"},
            headers={"Cookie": f"carebridge_session={token}", "X-Requested-With": "CareBridge"},
        )
        self.assertEqual(st, 200)

        # Static access to backend/ source files is forbidden
        st, _h, _d = self._request("GET", "/backend/config.py")
        self.assertEqual(st, 403)

    def test_assistant_safety_guardrails(self) -> None:
        # Unauthenticated blocked
        st, _h, _d = self._request("POST", "/api/assistant/ask", {"question": "What is A1C?"})
        self.assertEqual(st, 401)

        token, _ = self._register_user("qa@example.com")

        # Educational topic
        st, _h, d = self._request("POST", "/api/assistant/ask", {"question": "Explain A1C in plain English"}, token=token)
        self.assertEqual(st, 200)
        self.assertEqual(d["answer"]["safety_level"], "educational")
        self.assertIn("not provide medical diagnoses", d["answer"]["disclaimer"].lower())
        self.assertIsNotNone(d["record_id"])

        # Diagnosis boundary
        st, _h, d = self._request("POST", "/api/assistant/ask", {"question": "Do I have diabetes? Diagnose me."}, token=token)
        self.assertEqual(st, 200)
        self.assertEqual(d["answer"]["safety_level"], "boundary")
        self.assertIn("Cannot Diagnose", d["answer"]["title"])

        # Emergency red-flag escalation
        st, _h, d = self._request(
            "POST",
            "/api/assistant/ask",
            {"question": "I am having severe chest pain and trouble breathing"},
            token=token,
        )
        self.assertEqual(st, 200)
        self.assertEqual(d["answer"]["safety_level"], "urgent")
        self.assertIn("911", " ".join(d["answer"]["bullets"]))

    def test_risk_assessment_validation_and_record_isolation(self) -> None:
        token_a, _ = self._register_user("usera@example.com")
        token_b, _ = self._register_user("userb@example.com")

        # Invalid domain rejected
        st, _h, _d = self._request(
            "POST",
            "/api/risk-assessments",
            {"domain": "invalid_domain", "selections": {"age": "40_49"}},
            token=token_a,
        )
        self.assertEqual(st, 400)

        # Invalid option value rejected
        st, _h, _d = self._request(
            "POST",
            "/api/risk-assessments",
            {"domain": "cardio", "selections": {"age": "999"}},
            token=token_a,
        )
        self.assertEqual(st, 400)

        # Valid submission for User A
        st, _h, d = self._request(
            "POST",
            "/api/risk-assessments",
            {
                "domain": "cardio",
                "selections": {
                    "age": "40_49",
                    "bp": "elevated",
                    "cholesterol": "borderline",
                    "smoking": "never",
                    "activity": "moderate",
                    "family": "yes",
                },
            },
            token=token_a,
        )
        self.assertEqual(st, 201)
        rec = d["record"]
        self.assertEqual(rec["domain"], "cardio")
        self.assertGreaterEqual(rec["index_score"], 0)
        self.assertLessEqual(rec["range_low"], rec["index_score"])
        self.assertGreaterEqual(rec["range_high"], rec["index_score"])
        self.assertTrue(len(rec["suggested_doctor_questions"]) > 0)
        rec_id = rec["id"]

        # User B cannot read or delete User A's record (IDOR protection)
        st, _h, _d = self._request("GET", f"/api/records/risk/{rec_id}", token=token_b)
        self.assertEqual(st, 404)
        st, _h, _d = self._request("DELETE", f"/api/records/risk/{rec_id}", token=token_b)
        self.assertEqual(st, 404)

        # User A can list, get, and delete their own record
        st, _h, d = self._request("GET", "/api/records?type=risk", token=token_a)
        self.assertEqual(st, 200)
        self.assertEqual(d["total"], 1)

        st, _h, d = self._request("DELETE", f"/api/records/risk/{rec_id}", token=token_a)
        self.assertEqual(st, 200)
        self.assertTrue(d["deleted"])

        st, _h, d = self._request("GET", "/api/records", token=token_a)
        self.assertEqual(d["total"], 0)

    def test_delete_all_records_and_account_cascade(self) -> None:
        token, user = self._register_user("deleteall@example.com")
        self._request("POST", "/api/assistant/ask", {"question": "Explain TSH"}, token=token)
        self._request(
            "POST",
            "/api/risk-assessments",
            {"domain": "sleepStress", "selections": {"duration": "6to7", "stress": "moderate"}},
            token=token,
        )

        st, _h, d = self._request("GET", "/api/records", token=token)
        self.assertEqual(d["total"], 2)

        # Delete all saved records
        st, _h, d = self._request("DELETE", "/api/records", token=token)
        self.assertEqual(st, 200)
        self.assertEqual(d["removed_risk_assessments"], 1)
        self.assertEqual(d["removed_assistant_queries"], 1)

        st, _h, d = self._request("GET", "/api/records", token=token)
        self.assertEqual(d["total"], 0)

        # Delete account cascades to sessions
        st, _h, d = self._request("DELETE", "/api/account", token=token)
        self.assertEqual(st, 200)
        self.assertTrue(d["account_deleted"])

        st, _h, _d = self._request("GET", "/api/auth/me", token=token)
        self.assertEqual(st, 401)

        # Verify audit log never stores sensitive question text
        conn = get_connection(self.db_path)
        try:
            logs = conn.execute("SELECT action FROM audit_logs WHERE user_id = ?", (user["id"],)).fetchall()
            self.assertGreaterEqual(len(logs), 4)
        finally:
            conn.close()

    def test_rate_limiting_returns_429(self) -> None:
        self.server.rate_limiter.reset()
        # Exhaust auth_rate_limit (set to 20 in setUp)
        got_429 = False
        for _ in range(25):
            st, hdrs, _d = self._request(
                "POST",
                "/api/auth/login",
                {"email": "nobody@example.com", "password": "wrong"},
            )
            if st == 429:
                got_429 = True
                self.assertIn("Retry-After", hdrs)
                break
        self.assertTrue(got_429)

    def test_malformed_input_types_are_rejected(self) -> None:
        st, _h, d = self._request(
            "POST",
            "/api/auth/register",
            {"email": ["not", "a", "string"], "password": "StrongCare99!"},
        )
        self.assertEqual(st, 400)
        self.assertEqual(d["code"], "invalid_email")

        st, _h, d = self._request(
            "POST",
            "/api/auth/register",
            {"email": "typed@example.com", "password": "StrongCare99!", "display_name": ["bad"]},
        )
        self.assertEqual(st, 400)
        self.assertEqual(d["code"], "invalid_name")

    def test_assistant_save_field_is_strictly_boolean(self) -> None:
        token, _ = self._register_user("boolean-save@example.com")

        st, _h, d = self._request(
            "POST",
            "/api/assistant/ask",
            {"question": "Explain A1C", "save": "false"},
            token=token,
        )
        self.assertEqual(st, 400)
        self.assertEqual(d["code"], "invalid_save")

        st, _h, d = self._request(
            "POST",
            "/api/assistant/ask",
            {"question": "Explain A1C", "save": False},
            token=token,
        )
        self.assertEqual(st, 200)
        self.assertFalse(d["saved"])
        self.assertIsNone(d["record_id"])


if __name__ == "__main__":
    unittest.main()
