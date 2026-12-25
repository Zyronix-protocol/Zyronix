"""Automated backup and restore drill for Zyronix Indexer and Nexus (#85).

Exercises:
1. Bounded deterministic synthetic workloads writing concurrently to both SQLite databases.
2. Consistent online SQLite backups taken while writes are active (WAL mode).
3. Restore of both databases to new isolated paths (never overwriting live databases).
4. SQLite integrity_check, foreign_key_check, schema, and concurrent-write boundary checks.
5. Nexus session and challenge invalidation (both purged rows and durable auth_epoch check,
   surviving process restart, while new sessions/challenges work normally).
6. Indexer resume after restore without missing or duplicating events, plus Testnet reset detection.
"""
import argparse
import base64
import json
import sqlite3
import sys
import tempfile
import threading
import time
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "services" / "indexer"))
sys.path.insert(0, str(ROOT / "ops" / "drills"))

from stellar_sdk import Keypair  # noqa: E402

from indexer import Indexer, Gap, rpc_client  # noqa: E402
from ops import backup_database as backup_indexer, restore_database as restore_indexer  # noqa: E402
from rpc_double import DeterministicRPCDouble, TESTNET_PASSPHRASE  # noqa: E402
from services.nexus import auth as nexus_auth  # noqa: E402
from services.nexus.api import Nexus  # noqa: E402
from services.nexus.ops import backup_database as backup_nexus, restore_database as restore_nexus  # noqa: E402
from services.nexus.store import current_auth_epoch  # noqa: E402

SYNTHETIC_CONTRACT = "CCSZUZGOJ46QNY2IVJJHRG7WFFNTKCBTR7GPBORNL4BJ7ZJP6UM2MDWR"
SYNTHETIC_ORIGIN = "http://127.0.0.1:8090"


def _wsgi_call(app: Nexus, method: str, path: str, *, body=None, cookie=None, csrf=None):
    raw = b"" if body is None else json.dumps(body).encode("utf-8")
    environ = {
        "REQUEST_METHOD": method,
        "PATH_INFO": path,
        "QUERY_STRING": "",
        "HTTP_HOST": app.host,
        "CONTENT_LENGTH": str(len(raw)) if method != "GET" else "",
        "wsgi.input": _BytesReader(raw),
        "REMOTE_ADDR": "127.0.0.1",
    }
    if method != "GET":
        environ["HTTP_ORIGIN"] = app.origin
        environ["CONTENT_TYPE"] = "application/json"
    if cookie:
        environ["HTTP_COOKIE"] = cookie
    if csrf:
        environ["HTTP_X_NEXUS_CSRF"] = csrf

    captured = {}

    def start_response(status_line, headers):
        captured["status"] = int(status_line.split(" ", 1)[0])
        captured["headers"] = headers

    chunks = app(environ, start_response)
    payload = json.loads(b"".join(chunks).decode("utf-8"))
    return captured["status"], payload, captured["headers"]


class _BytesReader:
    def __init__(self, data: bytes):
        self._data = data
        self._pos = 0

    def read(self, n=-1):
        if n < 0:
            chunk = self._data[self._pos:]
            self._pos = len(self._data)
            return chunk
        chunk = self._data[self._pos:self._pos + n]
        self._pos += len(chunk)
        return chunk


def _extract_cookie(headers, name: str) -> str:
    for key, val in headers:
        if key == "Set-Cookie" and val.startswith(name + "="):
            return val.split(";", 1)[0]
    raise RuntimeError(f"missing Set-Cookie {name}")


def _nexus_login(app: Nexus, keypair: Keypair):
    st, ch, hdrs = _wsgi_call(app, "POST", "/v1/auth/challenge", body={"account": keypair.public_key})
    assert st == 201, ch
    ch_cookie = _extract_cookie(hdrs, app.challenge_cookie)
    sig = base64.b64encode(keypair.sign_message(ch["message"])).decode("ascii")
    st, sess, hdrs = _wsgi_call(
        app, "POST", "/v1/auth/exchange",
        body={"challenge_id": ch["challenge_id"], "signature": sig},
        cookie=ch_cookie,
    )
    assert st == 200, sess
    sess_cookie = _extract_cookie(hdrs, app.session_cookie)
    return sess_cookie, sess["csrf_token"]


def run_drill(work_dir: Path | None = None) -> dict:
    """Execute the full automated backup and restore drill and return a structured report."""
    own_tmp = tempfile.TemporaryDirectory() if work_dir is None else None
    base = Path(own_tmp.name) if own_tmp is not None else Path(work_dir)
    base.mkdir(parents=True, exist_ok=True)

    rpc_double = DeterministicRPCDouble(SYNTHETIC_CONTRACT, oldest_ledger=100, latest_ledger=110)
    for ledger in range(100, 106):
        rpc_double.add_event(ledger, 1)
    rpc_url = rpc_double.start()

    try:
        # 1. Initialize live Indexer and Nexus databases in WAL mode.
        live_indexer_db = base / "live_indexer.db"
        live_nexus_db = base / "live_nexus.db"

        with closing(sqlite3.connect(live_indexer_db)) as db:
            db.execute("PRAGMA journal_mode=WAL")
            idx = Indexer(db, SYNTHETIC_CONTRACT, TESTNET_PASSPHRASE, "v1")
            idx.sync(rpc_client(rpc_url), start=100, window=5)

        now_clock = [1_700_000_000]
        nexus_app = Nexus(live_nexus_db, SYNTHETIC_ORIGIN, clock=lambda: now_clock[0])
        owner_kp = Keypair.random()
        session_cookie, csrf = _nexus_login(nexus_app, owner_kp)

        # Create pre-snapshot organization and pending challenge (to verify both session AND challenge invalidation).
        st, org, _ = _wsgi_call(
            nexus_app, "POST", "/v1/organizations",
            body={"name": "Pre-Snapshot Org"},
            cookie=session_cookie, csrf=csrf,
        )
        assert st == 201, org
        org_id = org["id"]

        pending_kp = Keypair.random()
        st, pending_ch, pending_hdrs = _wsgi_call(
            nexus_app, "POST", "/v1/auth/challenge",
            body={"account": pending_kp.public_key},
        )
        assert st == 201, pending_ch
        pending_ch_cookie = _extract_cookie(pending_hdrs, nexus_app.challenge_cookie)
        pending_sig = base64.b64encode(pending_kp.sign_message(pending_ch["message"])).decode("ascii")

        # Record pre-backup boundary.
        pre_backup_org_ids = {org_id}
        pre_backup_indexed_through = 104

        # 2. Start bounded concurrent writers for BOTH databases while taking online backups.
        stop_writers = threading.Event()
        writer_errors = []
        created_project_ids = []
        writer_started = threading.Event()

        def nexus_writer():
            writer_started.set()
            for i in range(6):
                if stop_writers.is_set():
                    break
                try:
                    st_p, proj, _ = _wsgi_call(
                        nexus_app, "POST", f"/v1/organizations/{org_id}/projects",
                        body={"name": f"Concurrent Project {i}"},
                        cookie=session_cookie, csrf=csrf,
                    )
                    if st_p == 201:
                        created_project_ids.append(proj["id"])
                except Exception as exc:
                    writer_errors.append(f"nexus_writer: {exc}")
                time.sleep(0.01)

        def indexer_writer():
            for ledger in range(106, 112):
                if stop_writers.is_set():
                    break
                try:
                    rpc_double.add_event(ledger, 1)
                    with closing(sqlite3.connect(live_indexer_db, timeout=10)) as db:
                        Indexer(db, SYNTHETIC_CONTRACT, TESTNET_PASSPHRASE, "v1").sync(
                            rpc_client(rpc_url), window=2
                        )
                except Exception as exc:
                    writer_errors.append(f"indexer_writer: {exc}")
                time.sleep(0.01)

        t_nexus = threading.Thread(target=nexus_writer, daemon=True)
        t_indexer = threading.Thread(target=indexer_writer, daemon=True)
        t_nexus.start()
        t_indexer.start()
        writer_started.wait(timeout=2)
        time.sleep(0.015)

        # Take SQLite-consistent online backups while writers are active.
        indexer_backup_path = base / "backups" / "indexer.backup.db"
        nexus_backup_path = base / "backups" / "nexus.backup.db"
        indexer_backup_info = backup_indexer(live_indexer_db, indexer_backup_path)
        nexus_backup_info = backup_nexus(live_nexus_db, nexus_backup_path)

        t_nexus.join(timeout=5)
        t_indexer.join(timeout=5)
        stop_writers.set()
        if writer_errors:
            raise RuntimeError(f"concurrent writer errors: {writer_errors}")

        # 3. Restore BOTH databases to new isolated paths (never overwriting live DBs).
        restored_indexer_path = base / "restored" / "indexer.restored.db"
        restored_nexus_path = base / "restored" / "nexus.restored.db"
        indexer_restore_info = restore_indexer(
            indexer_backup_path, restored_indexer_path,
            contract=SYNTHETIC_CONTRACT, network=TESTNET_PASSPHRASE, events="v1",
        )
        nexus_restore_info = restore_nexus(
            nexus_backup_path, restored_nexus_path,
            origin=SYNTHETIC_ORIGIN, network_id=nexus_auth.NETWORK_ID, now=now_clock[0],
        )

        # Verify live databases were not overwritten or modified by restore.
        assert restored_indexer_path != live_indexer_db
        assert restored_nexus_path != live_nexus_db

        # 4. Verify concurrent-write consistency boundary in restored Nexus & Indexer.
        with closing(sqlite3.connect(restored_nexus_path)) as db:
            restored_orgs = {row[0] for row in db.execute("SELECT id FROM organizations").fetchall()}
            restored_projects = {row[0] for row in db.execute("SELECT id FROM projects").fetchall()}
            assert pre_backup_org_ids <= restored_orgs, "pre-backup organization missing after restore"
            assert restored_projects <= set(created_project_ids), "unexpected project in restored DB"
            restored_epoch = current_auth_epoch(db)
            assert restored_epoch == nexus_restore_info["new_auth_epoch"]
            assert restored_epoch > nexus_restore_info["previous_auth_epoch"]

        assert indexer_restore_info["indexed_through"] >= pre_backup_indexed_through

        # 5. Verify Nexus session and challenge invalidation (including across restart + stale-epoch row reinsertion).
        restored_nexus_app = Nexus(restored_nexus_path, SYNTHETIC_ORIGIN, clock=lambda: now_clock[0])

        # 5a. Pre-restore session cookie must be rejected (401).
        st_old_sess, _, _ = _wsgi_call(restored_nexus_app, "GET", "/v1/session", cookie=session_cookie)
        assert st_old_sess == 401, f"old session was accepted after restore: {st_old_sess}"

        # 5b. Pre-restore challenge must be rejected (401).
        st_old_ch, _, _ = _wsgi_call(
            restored_nexus_app, "POST", "/v1/auth/exchange",
            body={"challenge_id": pending_ch["challenge_id"], "signature": pending_sig},
            cookie=pending_ch_cookie,
        )
        assert st_old_ch == 401, f"old challenge was accepted after restore: {st_old_ch}"

        # 5c. Even if a stale pre-restore session row is present with old auth_epoch=1, it MUST be rejected!
        with closing(sqlite3.connect(restored_nexus_path)) as db, db:
            stale_token = nexus_auth.token()
            db.execute(
                "INSERT INTO sessions (token_digest, account, expires_at, absolute_expiration, auth_epoch)"
                " VALUES (?, ?, ?, ?, ?)",
                (nexus_auth.digest(stale_token), owner_kp.public_key, now_clock[0] + 600, now_clock[0] + 3600, 1),
            )
        st_stale_epoch, _, _ = _wsgi_call(
            restored_nexus_app, "GET", "/v1/session",
            cookie=f"{restored_nexus_app.session_cookie}={stale_token}",
        )
        assert st_stale_epoch == 401, f"stale-epoch session row was accepted: {st_stale_epoch}"

        # 5d. Restart Nexus on the same restored path and confirm invalidation persists + new login works.
        restarted_nexus_app = Nexus(restored_nexus_path, SYNTHETIC_ORIGIN, clock=lambda: now_clock[0])
        st_after_restart, _, _ = _wsgi_call(restarted_nexus_app, "GET", "/v1/session", cookie=session_cookie)
        assert st_after_restart == 401, "old session revived after restart"

        new_cookie, new_csrf = _nexus_login(restarted_nexus_app, owner_kp)
        st_org_get, org_after, _ = _wsgi_call(
            restarted_nexus_app, "GET", f"/v1/organizations/{org_id}", cookie=new_cookie
        )
        assert st_org_get == 200 and org_after["id"] == org_id, "restored org inaccessible after fresh login"

        # 6. Verify Indexer recovery after restore: resume without missing or duplicating events.
        # Add post-restore events (ledgers 112..114) and test RPC interruption + recovery.
        for ledger in range(112, 115):
            rpc_double.add_event(ledger, 1)

        # Simulate brief RPC outage, then recover.
        rpc_double.set_unavailable(True)
        outage_detected = False
        try:
            with closing(sqlite3.connect(restored_indexer_path)) as db:
                Indexer(db, SYNTHETIC_CONTRACT, TESTNET_PASSPHRASE, "v1").sync(rpc_client(rpc_url), window=50)
        except Exception:
            outage_detected = True
        assert outage_detected, "expected RPC outage error"

        rpc_double.set_unavailable(False)
        with closing(sqlite3.connect(restored_indexer_path)) as db:
            idx_restored = Indexer(db, SYNTHETIC_CONTRACT, TESTNET_PASSPHRASE, "v1")
            resumed_status = idx_restored.sync(rpc_client(rpc_url), window=50)
            # Run a second sync at tip to verify idempotency.
            idempotent_status = idx_restored.sync(rpc_client(rpc_url), window=50)
            all_ids = [row[0] for row in db.execute("SELECT id FROM events ORDER BY id").fetchall()]

        expected_ids = sorted(ev["id"] for ev in rpc_double.events)
        assert all_ids == expected_ids, f"event mismatch after restore+resume: {len(all_ids)} vs {len(expected_ids)}"
        assert len(all_ids) == len(set(all_ids)), "duplicate events detected"
        assert resumed_status["gap"] is None and idempotent_status["gap"] is None

        # 7. Verify Testnet reset detection on restored indexer.
        rpc_double.simulate_testnet_reset(new_latest=5)
        reset_detected = False
        with closing(sqlite3.connect(restored_indexer_path)) as db:
            idx_reset = Indexer(db, SYNTHETIC_CONTRACT, TESTNET_PASSPHRASE, "v1")
            try:
                idx_reset.sync(rpc_client(rpc_url), window=50)
            except Gap as exc:
                reset_detected = (exc.kind == "testnet_reset")
        assert reset_detected, "expected Testnet reset to be detected as gap_kind=testnet_reset"

        return {
            "drill_passed": True,
            "indexer_backup": indexer_backup_info,
            "indexer_restore": indexer_restore_info,
            "indexer_resumed_event_count": len(all_ids),
            "indexer_testnet_reset_detected": reset_detected,
            "nexus_backup": nexus_backup_info,
            "nexus_restore": nexus_restore_info,
            "nexus_old_session_rejected": True,
            "nexus_old_challenge_rejected": True,
            "nexus_stale_epoch_row_rejected": True,
            "nexus_invalidation_persisted_across_restart": True,
            "nexus_new_session_verified": True,
        }
    finally:
        rpc_double.stop()
        if own_tmp is not None:
            own_tmp.cleanup()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work-dir", type=Path, help="optional directory to preserve drill artifacts")
    args = parser.parse_args()
    report = run_drill(args.work_dir)
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0 if report["drill_passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
