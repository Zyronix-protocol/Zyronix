"""Consistent SQLite online backup and verified restore for the Zyronix Indexer (#85).

Uses SQLite's online backup API (safe with WAL mode and active writers).
Restoring always targets a new path, verifies SQLite integrity and pinned contract/network/profile
metadata, preserves the synchronization cursor, and never silently clears a recorded gap.
"""
import argparse
import json
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

from indexer import EVENT_PROFILES, TESTNET

REQUIRED_TABLES = ("meta", "events")


def backup_database(source_path: Path, backup_path: Path) -> dict:
    """Create a WAL-consistent online SQLite backup of an indexer database."""
    src_path = Path(source_path).resolve()
    dst_path = Path(backup_path).resolve()
    if src_path == dst_path:
        raise ValueError("backup destination must be distinct from the live database")
    if dst_path.exists():
        raise FileExistsError(f"refusing to overwrite existing backup path: {dst_path}")
    if not src_path.is_file():
        raise FileNotFoundError(f"source indexer database not found: {src_path}")

    dst_path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(f"{src_path.as_uri()}?mode=ro", uri=True, timeout=10)) as src:
        with closing(sqlite3.connect(str(dst_path), timeout=10)) as dst:
            src.backup(dst)

    with closing(sqlite3.connect(f"{dst_path.as_uri()}?mode=ro", uri=True, timeout=5)) as check_db:
        integrity = [row[0] for row in check_db.execute("PRAGMA integrity_check").fetchall()]
        if integrity != ["ok"]:
            raise sqlite3.DatabaseError(f"indexer backup failed integrity_check: {integrity}")
        meta = dict(check_db.execute("SELECT key, value FROM meta").fetchall())
        event_count = check_db.execute("SELECT COUNT(*) FROM events").fetchone()[0]

    return {
        "backup_path": str(dst_path),
        "bytes": dst_path.stat().st_size,
        "integrity_check": "ok",
        "indexed_through": int(meta["last"]) if "last" in meta else None,
        "event_count": event_count,
        "gap_detected": "gap" in meta,
    }


def restore_database(
    backup_path: Path,
    restore_path: Path,
    *,
    contract: str,
    network: str = TESTNET,
    events: str = "v1",
) -> dict:
    """Restore an indexer backup to a new isolated path and verify integrity and pinned metadata."""
    src_path = Path(backup_path).resolve()
    dst_path = Path(restore_path).resolve()
    if src_path == dst_path:
        raise ValueError("restore destination must be distinct from the backup file")
    if dst_path.exists():
        raise FileExistsError(f"refusing to overwrite existing database at restore path: {dst_path}")
    if not src_path.is_file():
        raise FileNotFoundError(f"indexer backup not found: {src_path}")
    if events not in EVENT_PROFILES:
        raise ValueError(f"unsupported event profile: {events}")

    dst_path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(f"{src_path.as_uri()}?mode=ro", uri=True, timeout=10)) as src:
        with closing(sqlite3.connect(str(dst_path), timeout=10)) as dst:
            src.backup(dst)

    with closing(sqlite3.connect(str(dst_path), timeout=5)) as db:
        integrity = [row[0] for row in db.execute("PRAGMA integrity_check").fetchall()]
        if integrity != ["ok"]:
            raise sqlite3.DatabaseError(f"restored indexer database failed integrity_check: {integrity}")
        tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        missing = [t for t in REQUIRED_TABLES if t not in tables]
        if missing:
            raise sqlite3.DatabaseError(f"restored indexer database missing tables: {missing}")
        meta = dict(db.execute("SELECT key, value FROM meta").fetchall())
        if meta.get("contract") != contract:
            raise ValueError("restored indexer contract does not match expected configuration")
        if meta.get("network") != network:
            raise ValueError("restored indexer network does not match expected configuration")
        if meta.get("events", "v1") != events:
            raise ValueError("restored indexer event profile does not match expected configuration")
        event_count = db.execute("SELECT COUNT(*) FROM events").fetchone()[0]
        db.execute("PRAGMA journal_mode=WAL")

    return {
        "restored_path": str(dst_path),
        "integrity_check": "ok",
        "schema_version": int(meta["schema"]) if "schema" in meta else None,
        "event_profile": meta.get("events", "v1"),
        "first_ledger": int(meta["first"]) if "first" in meta else None,
        "indexed_through": int(meta["last"]) if "last" in meta else None,
        "anchor_hash": meta.get("hash"),
        "gap_detected": "gap" in meta,
        "gap_kind": meta.get("gap_kind"),
        "event_count": event_count,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    b = sub.add_parser("backup", help="take a consistent online SQLite backup of an indexer database")
    b.add_argument("--source", type=Path, required=True)
    b.add_argument("--dest", type=Path, required=True)
    r = sub.add_parser("restore", help="restore an indexer backup to a new path and verify pinned metadata")
    r.add_argument("--backup", type=Path, required=True)
    r.add_argument("--dest", type=Path, required=True)
    r.add_argument("--contract", required=True)
    r.add_argument("--network", default=TESTNET)
    r.add_argument("--events", default="v1", choices=sorted(EVENT_PROFILES))
    args = parser.parse_args(argv)
    try:
        if args.command == "backup":
            report = backup_database(args.source, args.dest)
        else:
            report = restore_database(
                args.backup, args.dest, contract=args.contract, network=args.network, events=args.events,
            )
        print(json.dumps(report, indent=2, sort_keys=True))
        return 0
    except (OSError, ValueError, sqlite3.Error) as exc:
        print(json.dumps({"error": str(exc)}, indent=2), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
