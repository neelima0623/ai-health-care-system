"""Configuration settings for the CareBridge secure backend."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Settings:
    host: str = os.environ.get("CAREBRIDGE_HOST", "127.0.0.1")
    port: int = int(os.environ.get("CAREBRIDGE_PORT", "8000"))
    db_path: Path = Path(
        os.environ.get("CAREBRIDGE_DB_PATH", str(BASE_DIR / "backend" / "carebridge.db"))
    )
    session_ttl_seconds: int = int(
        os.environ.get("CAREBRIDGE_SESSION_TTL", str(7 * 24 * 3600))
    )
    max_body_bytes: int = int(os.environ.get("CAREBRIDGE_MAX_BODY_BYTES", str(64 * 1024)))
    cookie_secure: bool = os.environ.get("CAREBRIDGE_COOKIE_SECURE", "false").lower() == "true"
    serve_static: bool = os.environ.get("CAREBRIDGE_SERVE_STATIC", "true").lower() == "true"
    allowed_origins: tuple[str, ...] = field(
        default_factory=lambda: tuple(
            o.strip()
            for o in os.environ.get(
                "CAREBRIDGE_ALLOWED_ORIGINS",
                "http://127.0.0.1:8000,http://localhost:8000,http://127.0.0.1:8765,http://localhost:8765",
            ).split(",")
            if o.strip()
        )
    )
    auth_rate_limit: int = int(os.environ.get("CAREBRIDGE_AUTH_RATE_LIMIT", "15"))
    api_rate_limit: int = int(os.environ.get("CAREBRIDGE_API_RATE_LIMIT", "120"))
    rate_window_seconds: int = int(os.environ.get("CAREBRIDGE_RATE_WINDOW", "60"))


def get_settings() -> Settings:
    return Settings()
