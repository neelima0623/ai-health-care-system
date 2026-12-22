"""CLI entrypoint to start the CareBridge secure backend server."""

from __future__ import annotations

from .app import create_server
from .config import get_settings


def main() -> None:
    settings = get_settings()
    server = create_server(settings)
    print(f"CareBridge secure backend listening on http://{settings.host}:{settings.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down CareBridge server.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
