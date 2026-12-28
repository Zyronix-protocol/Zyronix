"""Validate Nexus deployment settings before starting its loopback listener.

The reverse proxy and persistent volume are operator supplied. This module does
not turn a local SQLite file into durable storage by itself.
"""

import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

from services.nexus.api import validate_origin

STAGES = frozenset({"local", "test", "preview", "testnet"})


@dataclass(frozen=True)
class Settings:
    stage: str
    origin: str
    database: Path
    port: int
    rpc_url: str


def validated_settings(env=None):
    values = os.environ if env is None else env
    stage = values.get("ZYRONIX_STAGE", "")
    if stage not in STAGES:
        raise ValueError("ZYRONIX_STAGE must be local, test, preview or testnet")
    origin = values.get("NEXUS_ORIGIN", "")
    host, secure = validate_origin(origin)
    if stage in {"preview", "testnet"} and not secure:
        raise ValueError("preview and testnet require an exact HTTPS Nexus origin")
    if stage in {"preview", "testnet"} and host.split(":", 1)[0] in {"localhost", "127.0.0.1"}:
        raise ValueError("preview and testnet require a non-loopback Nexus origin")
    if stage in {"local", "test"} and secure:
        raise ValueError("local and test must use an HTTP loopback Nexus origin")
    path = Path(values.get("NEXUS_DATABASE", ""))
    if not path.is_absolute() or path.name in {"", ".", ".."}:
        raise ValueError("NEXUS_DATABASE must be an absolute file path")
    path = path.resolve()
    if stage in {"preview", "testnet"}:
        if path.is_relative_to(Path("/tmp")) or path.is_relative_to(Path("/run")):
            raise ValueError("preview and testnet databases require a persistent volume")
        if not path.parent.is_dir() or path.parent.stat().st_mode & 0o077:
            raise ValueError("Nexus database directory must exist and have mode 0700")
    port_text = values.get("NEXUS_PORT", "")
    if not re.fullmatch(r"[0-9]{1,5}", port_text) or not 1 <= int(port_text) <= 65535:
        raise ValueError("NEXUS_PORT must be 1..65535")
    rpc_url = values.get("ZYRONIX_TESTNET_RPC_URL", "")
    parsed = urlsplit(rpc_url)
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password
            or parsed.fragment or rpc_url != f"https://{parsed.netloc}{parsed.path}"):
        raise ValueError("ZYRONIX_TESTNET_RPC_URL must be an HTTPS URL without credentials, query or fragment")
    return Settings(stage, origin, path, int(port_text), rpc_url)


def main():
    try:
        settings = validated_settings()
    except ValueError as error:
        print(f"invalid deployment configuration: {error}", file=sys.stderr)
        return 2
    if sys.argv[1:] == ["check"]:
        print(f"valid {settings.stage} Nexus configuration")
        return 0
    if sys.argv[1:] == ["nexus"]:
        os.execv(sys.executable, [sys.executable, "-m", "services.nexus.api",
                                  "--database", str(settings.database),
                                  "--origin", settings.origin,
                                  "--port", str(settings.port)])
    print("usage: python -m ops.deployment.env {check|nexus}", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
