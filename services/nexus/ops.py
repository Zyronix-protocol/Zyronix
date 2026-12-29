"""Consistent SQLite online backup and epoch-invalidating restore for Nexus (#85).

Uses SQLite's online backup API (safe with WAL mode and active writers).
Restoring always targets a new path, verifies SQLite integrity and foreign keys,
increments the durable deployment.auth_epoch so pre-restore sessions and challenges
cannot be revived even if their rows remain, and purges stale credential rows.
"""
import argparse
import json
import os
import sqlite3
import sys
import time
from contextlib import closing
from pathlib import Path

from . import auth
from .store import SCHEMA_VERSION, Store, audit, bump_auth_epoch, current_auth_epoch

REQUIRED_TABLES = (
    "deployment", "challenges", "sessions", "organizations",
    "memberships", "projects", "audit_events", "agent_heads", "agent_versions",
    "model_heads", "model_versions", "benchmark_heads", "benchmark_versions", "evaluations",
    "evaluation_proofs", "evaluation_certificates",
)


def _ensure_private_file(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    os.close(fd)
    os.chmod(path, 0o600)


def backup_database(source_path: Path, backup_path: Path) -> dict:
    """Create a WAL-consistent online SQLite backup of the Nexus database."""
    src_path = Path(source_path).resolve()
    dst_path = Path(backup_path).resolve()
    if src_path == dst_path:
        raise ValueError("backup destination must be distinct from the live database")
    if dst_path.exists():
        raise FileExistsError(f"refusing to overwrite existing backup path: {dst_path}")
    if not src_path.is_file():
        raise FileNotFoundError(f"source Nexus database not found: {src_path}")

    _ensure_private_file(dst_path)
    with closing(sqlite3.connect(f"{src_path.as_uri()}?mode=ro", uri=True, timeout=10)) as src:
        with closing(sqlite3.connect(str(dst_path), timeout=10)) as dst:
            src.backup(dst)

    with closing(sqlite3.connect(f"{dst_path.as_uri()}?mode=ro", uri=True, timeout=5)) as check_db:
        integrity = [row[0] for row in check_db.execute("PRAGMA integrity_check").fetchall()]
        if integrity != ["ok"]:
            raise sqlite3.DatabaseError(f"backup failed integrity check: {integrity}")
        schema = check_db.execute("PRAGMA user_version").fetchone()[0]
        epoch = current_auth_epoch(check_db) if schema >= 3 else None

    return {
        "backup_path": str(dst_path),
        "bytes": dst_path.stat().st_size,
        "integrity_check": "ok",
        "schema_version": schema,
        "auth_epoch": epoch,
    }


def restore_database(
    backup_path: Path,
    restore_path: Path,
    *,
    origin: str,
    network_id: str = auth.NETWORK_ID,
    now: int | None = None,
    purge_rows: bool = True,
) -> dict:
    """Restore a Nexus backup to a new isolated path and invalidate all prior sessions/challenges.

    Never overwrites an existing database. Bumps deployment.auth_epoch durably in SQLite
    so pre-restore sessions and challenges are rejected even if rows exist, and purges
    stale session/challenge rows by default while preserving all tenant/org/agent records.
    """
    src_path = Path(backup_path).resolve()
    dst_path = Path(restore_path).resolve()
    if src_path == dst_path:
        raise ValueError("restore destination must be distinct from the backup file")
    if dst_path.exists():
        raise FileExistsError(f"refusing to overwrite existing database at restore path: {dst_path}")
    if not src_path.is_file():
        raise FileNotFoundError(f"backup database not found: {src_path}")

    _ensure_private_file(dst_path)
    with closing(sqlite3.connect(f"{src_path.as_uri()}?mode=ro", uri=True, timeout=10)) as src:
        with closing(sqlite3.connect(str(dst_path), timeout=10)) as dst:
            src.backup(dst)

    store = Store(dst_path, origin, network_id)
    store.migrate()

    timestamp = int(time.time() if now is None else now)
    with closing(store.connect()) as db:
        integrity = [row[0] for row in db.execute("PRAGMA integrity_check").fetchall()]
        if integrity != ["ok"]:
            raise sqlite3.DatabaseError(f"restored Nexus database failed integrity_check: {integrity}")
        fk_errors = db.execute("PRAGMA foreign_key_check").fetchall()
        if fk_errors:
            raise sqlite3.DatabaseError(f"restored Nexus database failed foreign_key_check: {len(fk_errors)} violations")

        tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        missing = [t for t in REQUIRED_TABLES if t not in tables]
        if missing:
            raise sqlite3.DatabaseError(f"restored Nexus database missing tables: {missing}")

        db.execute("BEGIN IMMEDIATE")
        store.validate(db)
        previous_epoch = current_auth_epoch(db)
        new_epoch = bump_auth_epoch(db)
        purged_sessions = 0
        purged_challenges = 0
        if purge_rows:
            purged_sessions = db.execute("DELETE FROM sessions").rowcount
            purged_challenges = db.execute("DELETE FROM challenges").rowcount
        audit(db, timestamp, "system:restore", "nexus.database_restored")
        org_count = db.execute("SELECT COUNT(*) FROM organizations").fetchone()[0]
        project_count = db.execute("SELECT COUNT(*) FROM projects").fetchone()[0]
        agent_count = db.execute("SELECT COUNT(*) FROM agent_heads").fetchone()[0]
        db.commit()

    return {
        "restored_path": str(dst_path),
        "integrity_check": "ok",
        "foreign_key_check": "ok",
        "schema_version": SCHEMA_VERSION,
        "previous_auth_epoch": previous_epoch,
        "new_auth_epoch": new_epoch,
        "purged_sessions": purged_sessions,
        "purged_challenges": purged_challenges,
        "preserved_organizations": org_count,
        "preserved_projects": project_count,
        "preserved_agents": agent_count,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    b = sub.add_parser("backup", help="take a consistent online SQLite backup of Nexus")
    b.add_argument("--source", type=Path, required=True)
    b.add_argument("--dest", type=Path, required=True)
    r = sub.add_parser("restore", help="restore a Nexus backup to a new path and invalidate old sessions/challenges")
    r.add_argument("--backup", type=Path, required=True)
    r.add_argument("--dest", type=Path, required=True)
    r.add_argument("--origin", required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == "backup":
            report = backup_database(args.source, args.dest)
        else:
            report = restore_database(args.backup, args.dest, origin=args.origin)
        print(json.dumps(report, indent=2, sort_keys=True))
        return 0
    except (OSError, ValueError, sqlite3.Error) as exc:
        print(json.dumps({"error": str(exc)}, indent=2), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
