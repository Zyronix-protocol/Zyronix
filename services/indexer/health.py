"""Read-only, privacy-safe operational health reporting for the Indexer and Nexus.

Opens SQLite strictly in read-only mode (mode=ro, PRAGMA query_only=ON) and exposes only
aggregate operational metrics. Never exposes wallet addresses, contract addresses, session IDs,
challenge IDs, organization IDs, or tenant content.
"""
import argparse
import json
import re
import sqlite3
import sys
import time
from contextlib import closing
from pathlib import Path

HEALTH_SCHEMA_VERSION = "zyronix-ops-health-v1"
STRKEY_RE = re.compile(r"\b[GC][A-Z2-7]{55}\b")
HEX64_RE = re.compile(r"\b[0-9a-fA-F]{64}\b")
FORBIDDEN_KEYS = frozenset({
    "account", "address", "wallet", "subject", "contract", "session", "session_id",
    "challenge", "challenge_id", "organization", "organization_id", "org", "tenant",
    "token", "token_digest", "browser_digest", "cookie", "csrf", "csrf_token", "tx_hash",
})


def sqlite_file_size_bytes(db_path: Path | None) -> int | None:
    """Total size in bytes of the SQLite database file plus any active -wal/-shm sidecars."""
    if db_path is None:
        return None
    path = Path(db_path)
    if not path.is_file():
        return None
    total = path.stat().st_size
    for suffix in ("-wal", "-shm"):
        sidecar = Path(str(path) + suffix)
        if sidecar.is_file():
            total += sidecar.stat().st_size
    return total


def _connect_ro(path: Path) -> sqlite3.Connection:
    db = sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True, timeout=5)
    db.execute("PRAGMA query_only=ON")
    return db


def _int_or_none(value) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def indexer_operational_health(db: sqlite3.Connection, db_path: Path | None = None, *, now: float | None = None) -> dict:
    """Compute read-only, privacy-safe operational health for one indexer database."""
    current_time = int(time.time() if now is None else now)
    meta = dict(db.execute("SELECT key, value FROM meta").fetchall())
    schema = _int_or_none(meta.get("schema"))
    if schema not in (1, 2, 3):
        raise RuntimeError("Unsupported index schema")
    event_profile = meta.get("events", "v1")
    indexed_through = _int_or_none(meta.get("last"))
    observed_latest = _int_or_none(meta.get("observed_latest"))
    lag_ledgers = (
        max(0, observed_latest - indexed_through)
        if observed_latest is not None and indexed_through is not None
        else None
    )
    gap_detected = meta.get("gap") is not None
    gap_kind = meta.get("gap_kind") if gap_detected else None
    if gap_detected and gap_kind is None:
        gap_text = (meta.get("gap") or "").lower()
        if "reset" in gap_text or "hash changed" in gap_text or "passphrase" in gap_text:
            gap_kind = "testnet_reset"
        elif "retention" in gap_text or "older than retained" in gap_text:
            gap_kind = "retention_gap"
        else:
            gap_kind = "unrecoverable_gap"

    last_sync_at = _int_or_none(meta.get("last_sync_at"))
    seconds_since_last_sync = max(0, current_time - last_sync_at) if last_sync_at is not None else None
    failed_lookups = _int_or_none(meta.get("failed_lookups"))
    write_errors = _int_or_none(meta.get("write_errors"))

    tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    if "tx_results" in tables:
        unresolved_lookups = db.execute(
            """SELECT COUNT(DISTINCT e.tx_hash)
               FROM events e LEFT JOIN tx_results r ON r.tx_hash = e.tx_hash
               WHERE COALESCE(json_type(e.payload, '$.inSuccessfulContractCall'), 'null') = 'null'
                 AND (r.tx_hash IS NULL OR r.status NOT IN ('SUCCESS', 'FAILED') OR r.ledger IS NOT e.ledger)"""
        ).fetchone()[0]
    else:
        unresolved_lookups = None

    event_count = db.execute("SELECT COUNT(*) FROM events").fetchone()[0]
    db_size_bytes = sqlite_file_size_bytes(db_path)

    if gap_detected:
        status = "unhealthy"
    elif indexed_through is None:
        status = "degraded"
    else:
        status = "ok"

    return {
        "schema_version": HEALTH_SCHEMA_VERSION,
        "status": status,
        "read_only": True,
        "authoritative": False,
        "indexer": {
            "event_profile": event_profile,
            "db_schema_version": schema,
            "indexed_through_ledger": indexed_through,
            "observed_latest_ledger": observed_latest,
            "lag_ledgers": lag_ledgers,
            "gap_detected": gap_detected,
            "gap_count": 1 if gap_detected else 0,
            "gap_kind": gap_kind,
            "last_sync_at_unix": last_sync_at,
            "seconds_since_last_sync": seconds_since_last_sync,
            "failed_lookups": failed_lookups,
            "unresolved_lookups": unresolved_lookups,
            "db_size_bytes": db_size_bytes,
            "write_errors": write_errors,
            "event_count": event_count,
        },
    }


def multi_operational_health(config: dict, *, now: float | None = None) -> dict:
    """Aggregate read-only operational health across all configured indexer databases without exposing addresses."""
    current_time = int(time.time() if now is None else now)
    entries = []
    for idx, entry in enumerate(config["contracts"]):
        with closing(_connect_ro(entry["db"])) as db:
            one = indexer_operational_health(db, entry["db"], now=current_time)["indexer"]
            one["index_slot"] = idx
            entries.append(one)

    lags = [e["lag_ledgers"] for e in entries if e["lag_ledgers"] is not None]
    sync_ages = [e["seconds_since_last_sync"] for e in entries if e["seconds_since_last_sync"] is not None]
    failed_vals = [e["failed_lookups"] for e in entries if e["failed_lookups"] is not None]
    unresolved_vals = [e["unresolved_lookups"] for e in entries if e["unresolved_lookups"] is not None]
    sizes = [e["db_size_bytes"] for e in entries if e["db_size_bytes"] is not None]
    write_errs = [e["write_errors"] for e in entries if e["write_errors"] is not None]
    gap_count = sum(e["gap_count"] for e in entries)
    gap_kinds = sorted({e["gap_kind"] for e in entries if e["gap_kind"] is not None})

    if gap_count > 0:
        overall = "unhealthy"
    elif any(e["indexed_through_ledger"] is None for e in entries):
        overall = "degraded"
    else:
        overall = "ok"

    return {
        "schema_version": HEALTH_SCHEMA_VERSION,
        "status": overall,
        "read_only": True,
        "authoritative": False,
        "summary": {
            "database_count": len(entries),
            "max_lag_ledgers": max(lags) if lags else None,
            "gap_detected": gap_count > 0,
            "gap_count": gap_count,
            "gap_kinds": gap_kinds,
            "max_seconds_since_last_sync": max(sync_ages) if sync_ages else None,
            "failed_lookups": sum(failed_vals) if failed_vals else None,
            "unresolved_lookups": sum(unresolved_vals) if unresolved_vals else None,
            "total_db_size_bytes": sum(sizes) if sizes else None,
            "write_errors": sum(write_errs) if write_errs else None,
        },
        "databases": entries,
    }


def nexus_operational_health(db_path: Path) -> dict:
    """Read-only, privacy-safe operational health for a Nexus SQLite database."""
    path = Path(db_path)
    required_tables = (
        "deployment", "challenges", "sessions", "organizations",
        "memberships", "projects", "audit_events", "agent_heads", "agent_versions",
    )
    with closing(_connect_ro(path)) as db:
        schema_version = db.execute("PRAGMA user_version").fetchone()[0]
        tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        missing = [t for t in required_tables if t not in tables]
        auth_epoch = None
        if "deployment" in tables:
            cols = {row[1] for row in db.execute("PRAGMA table_info(deployment)").fetchall()}
            if "auth_epoch" in cols:
                row = db.execute("SELECT auth_epoch FROM deployment WHERE singleton = 1").fetchone()
                if row is not None:
                    auth_epoch = int(row[0])
        ready = len(missing) == 0 and schema_version >= 1
    return {
        "ready": ready,
        "db_schema_version": schema_version,
        "auth_epoch": auth_epoch,
        "db_size_bytes": sqlite_file_size_bytes(path),
        "missing_table_count": len(missing),
        "write_errors": None,
        "read_only": True,
    }


def assert_privacy_safe(payload: dict) -> None:
    """Raise ValueError if payload contains forbidden identity keys, Stellar StrKeys, or 64-hex tokens."""
    def walk(node, path="root"):
        if isinstance(node, dict):
            for key, value in node.items():
                if key.lower() in FORBIDDEN_KEYS:
                    raise ValueError(f"forbidden sensitive key {key!r} at {path}")
                walk(value, f"{path}.{key}")
        elif isinstance(node, list):
            for i, item in enumerate(node):
                walk(item, f"{path}[{i}]")
        elif isinstance(node, str):
            if STRKEY_RE.search(node):
                raise ValueError(f"Stellar address leaked at {path}")
            if HEX64_RE.search(node):
                raise ValueError(f"64-hex identifier/token leaked at {path}")
    walk(payload)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--indexer-db", type=Path, help="path to a single indexer SQLite database")
    parser.add_argument("--config", type=Path, help="path to multi-contract coordinator config JSON")
    parser.add_argument("--nexus-db", type=Path, help="optional path to Nexus SQLite database")
    args = parser.parse_args(argv)
    if not args.indexer_db and not args.config and not args.nexus_db:
        parser.error("provide --indexer-db, --config, or --nexus-db")
    try:
        report = {}
        if args.config:
            from multi import load_config
            report = multi_operational_health(load_config(args.config))
        elif args.indexer_db:
            with closing(_connect_ro(args.indexer_db)) as db:
                report = indexer_operational_health(db, args.indexer_db)
        else:
            report = {"schema_version": HEALTH_SCHEMA_VERSION, "read_only": True, "authoritative": False}
        if args.nexus_db:
            report["nexus"] = nexus_operational_health(args.nexus_db)
            if "status" not in report:
                report["status"] = "ok" if report["nexus"]["ready"] else "unhealthy"
            elif not report["nexus"]["ready"]:
                report["status"] = "unhealthy"
        assert_privacy_safe(report)
        print(json.dumps(report, indent=2, sort_keys=True))
        return 0 if report.get("status") == "ok" else 1
    except (OSError, RuntimeError, ValueError, sqlite3.Error) as exc:
        print(json.dumps({"status": "unhealthy", "error": str(exc)}, indent=2), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
