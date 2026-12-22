# CareBridge Secure Backend

Python REST API for the CareBridge healthcare assistance and risk awareness platform.

## Security & Privacy Architecture
- **Password Hashing**: `Argon2id` via `argon2-cffi` (`time_cost=3`, `memory_cost=64 MiB`).
- **Session Management**: Cryptographically random opaque tokens (`secrets.token_urlsafe(32)`), stored in SQLite **only as SHA-256 hashes**, with TTL expiration and `HttpOnly; SameSite=Lax` cookie or `Authorization: Bearer` support.
- **CSRF Protection**: Cookie-authenticated `POST` / `DELETE` requests require `X-Requested-With: CareBridge`.
- **Tenant Isolation**: Every record query filters strictly by `user_id` from the verified session (`WHERE id = ? AND user_id = ?`).
- **Input & Payload Hardening**: Strict allowlist validation on risk domains/options, 64 KB max JSON body limit, parameterized SQLite queries (`PRAGMA foreign_keys = ON`, WAL mode).
- **Rate Limiting & Headers**: In-memory sliding-window rate limiter (`429 Too Many Requests`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` on `/api/*`, and strict CORS origin allowlist.
- **Medical Safety Guardrails**: Server-side classifiers enforce urgent emergency escalation (`urgent`) and non-diagnostic/non-prescribing boundaries (`boundary`) with persistent disclaimers.
- **Privacy-Preserving Audit Logs**: Records action metadata without storing passwords, session tokens, or health question text.

## Running the Server
```powershell
cd "c:\Users\twish\OneDrive\Desktop\SDN"
python -m backend.run
```

By default, the server listens on `http://127.0.0.1:8000` and also serves the CareBridge frontend.

### Environment Variables
- `CAREBRIDGE_HOST` (default `127.0.0.1`)
- `CAREBRIDGE_PORT` (default `8000`)
- `CAREBRIDGE_DB_PATH` (default `backend/carebridge.db`)
- `CAREBRIDGE_ALLOWED_ORIGINS` (comma-separated CORS origins)
- `CAREBRIDGE_COOKIE_SECURE` (`true` behind HTTPS)

## API Endpoints
| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Health check |
| `POST` | `/api/auth/register` | Public | Create account (`email`, `password`, `display_name`) |
| `POST` | `/api/auth/login` | Public | Sign in and issue session token/cookie |
| `POST` | `/api/auth/logout` | Required | Revoke current session |
| `GET` | `/api/auth/me` | Required | Get current user profile |
| `POST` | `/api/assistant/ask` | Required | Ask general health question (`{question, save?}`) |
| `POST` | `/api/risk-assessments` | Required | Submit risk awareness factors (`{domain, selections}`) |
| `GET` | `/api/records` | Required | List saved records (`?type=all\|risk\|assistant&limit=50&offset=0`) |
| `GET` | `/api/records/{type}/{id}` | Required | Get single saved record (`risk` or `assistant`) |
| `DELETE` | `/api/records/{type}/{id}` | Required | Delete single saved record |
| `DELETE` | `/api/records` | Required | Delete all saved records for current user |
| `DELETE` | `/api/account` | Required | Delete user account and cascade all records |

## Running Tests
```powershell
python -m unittest discover -s tests -v
```
