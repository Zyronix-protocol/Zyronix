"""Deterministic RPC failure and alert activation/clearance demonstration (#85).

Stops and recovers the local RPC double and injects each operational failure condition to verify
that every alert in ops/monitoring/alerts.yml activates when the condition exists and clears when
the condition resolves, while /v1/ops/health remains read-only and privacy-safe.
"""
import json
import sqlite3
import sys
import tempfile
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "services" / "indexer"))
sys.path.insert(0, str(ROOT / "ops" / "drills"))

from alerts import evaluate_alerts  # noqa: E402
from health import assert_privacy_safe, indexer_operational_health  # noqa: E402
from indexer import Gap, Indexer, rpc_client  # noqa: E402
from rpc_double import DeterministicRPCDouble, TESTNET_PASSPHRASE  # noqa: E402

SYNTHETIC_CONTRACT = "CCSZUZGOJ46QNY2IVJJHRG7WFFNTKCBTR7GPBORNL4BJ7ZJP6UM2MDWR"


def _alert_states(health_report: dict, disk: dict | None = None) -> dict[str, str]:
    return {a.name: a.state for a in evaluate_alerts(health_report, disk)}


def run_alert_demo() -> dict:
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        rpc_double = DeterministicRPCDouble(SYNTHETIC_CONTRACT, oldest_ledger=100, latest_ledger=110)
        for ledger in range(100, 111):
            rpc_double.add_event(ledger, 1, include_success_flag=(ledger != 105))
        rpc_url = rpc_double.start()

        try:
            now = [1_700_000_000]
            db_path = base / "indexer.db"
            with closing(sqlite3.connect(db_path)) as db:
                idx = Indexer(db, SYNTHETIC_CONTRACT, TESTNET_PASSPHRASE, "v1", clock=lambda: now[0])
                idx.sync(rpc_client(rpc_url), start=100, window=50)

            # Baseline healthy check + privacy assertion.
            with closing(sqlite3.connect(f"{db_path.as_uri()}?mode=ro", uri=True)) as ro:
                baseline = indexer_operational_health(ro, db_path, now=now[0])
            assert_privacy_safe(baseline)
            baseline_states = _alert_states(baseline, {"free_bytes": 5 * 1024**3, "free_percent": 50.0})
            assert all(s == "inactive" for s in baseline_states.values()), baseline_states

            # 1. Stalled index (stop RPC double, advance time past threshold, verify firing; then recover RPC & sync, verify cleared).
            rpc_double.set_unavailable(True)
            rpc_double.set_fail_tx_lookups(True)
            now[0] += 600  # 10 minutes without sync
            try:
                with closing(sqlite3.connect(db_path)) as db:
                    Indexer(db, SYNTHETIC_CONTRACT, TESTNET_PASSPHRASE, "v1", clock=lambda: now[0]).sync(
                        rpc_client(rpc_url), window=50
                    )
            except Exception:
                pass
            with closing(sqlite3.connect(f"{db_path.as_uri()}?mode=ro", uri=True)) as ro:
                stalled_health = indexer_operational_health(ro, db_path, now=now[0])
            assert_privacy_safe(stalled_health)
            stalled_firing = _alert_states(stalled_health)["ZyronixIndexerStalled"] == "firing"
            assert stalled_firing, "ZyronixIndexerStalled did not fire"

            # Recover RPC double and exercise failed lookup -> recovery.
            rpc_double.set_unavailable(False)
            rpc_double.advance_tip(112)
            with closing(sqlite3.connect(db_path)) as db:
                idx = Indexer(db, SYNTHETIC_CONTRACT, TESTNET_PASSPHRASE, "v1", clock=lambda: now[0])
                idx.sync(rpc_client(rpc_url), window=50)
                idx.confirm(rpc_client(rpc_url), limit=8)  # fails while fail_tx_lookups=True
            rpc_double.set_fail_tx_lookups(False)
            with closing(sqlite3.connect(db_path)) as db:
                idx = Indexer(db, SYNTHETIC_CONTRACT, TESTNET_PASSPHRASE, "v1", clock=lambda: now[0])
                idx.confirm(rpc_client(rpc_url), limit=8)
            with closing(sqlite3.connect(f"{db_path.as_uri()}?mode=ro", uri=True)) as ro:
                recovered_health = indexer_operational_health(ro, db_path, now=now[0])
            assert_privacy_safe(recovered_health)
            assert recovered_health["indexer"]["failed_lookups"] >= 1
            assert recovered_health["indexer"]["unresolved_lookups"] == 0
            stalled_cleared = _alert_states(recovered_health)["ZyronixIndexerStalled"] == "inactive"
            assert stalled_cleared, "ZyronixIndexerStalled did not clear after RPC recovery"

            # 2. Unrecoverable retention gap -> fires -> reconciled fresh DB clears.
            gap_db = base / "gap.db"
            with closing(sqlite3.connect(gap_db)) as db:
                idx = Indexer(db, SYNTHETIC_CONTRACT, TESTNET_PASSPHRASE, "v1", clock=lambda: now[0])
                idx.sync(rpc_client(rpc_url), start=100, window=5)
            rpc_double.inject_retention_gap(new_oldest=111)
            with closing(sqlite3.connect(gap_db)) as db:
                try:
                    Indexer(db, SYNTHETIC_CONTRACT, TESTNET_PASSPHRASE, "v1", clock=lambda: now[0]).sync(
                        rpc_client(rpc_url), window=50
                    )
                except Gap:
                    pass
            with closing(sqlite3.connect(f"{gap_db.as_uri()}?mode=ro", uri=True)) as ro:
                gap_health = indexer_operational_health(ro, gap_db, now=now[0])
            assert_privacy_safe(gap_health)
            gap_firing = _alert_states(gap_health)["ZyronixIndexerUnrecoverableGap"] == "firing"
            assert gap_firing, "ZyronixIndexerUnrecoverableGap did not fire"

            reconciled_db = base / "reconciled.db"
            with closing(sqlite3.connect(reconciled_db)) as db:
                Indexer(db, SYNTHETIC_CONTRACT, TESTNET_PASSPHRASE, "v1", clock=lambda: now[0]).sync(
                    rpc_client(rpc_url), start=111, window=50
                )
            with closing(sqlite3.connect(f"{reconciled_db.as_uri()}?mode=ro", uri=True)) as ro:
                reconciled_health = indexer_operational_health(ro, reconciled_db, now=now[0])
            gap_cleared = _alert_states(reconciled_health)["ZyronixIndexerUnrecoverableGap"] == "inactive"
            assert gap_cleared, "ZyronixIndexerUnrecoverableGap did not clear on reconciled DB"

            # 3. Stellar Testnet reset -> fires -> fresh post-reset DB clears.
            rpc_double.simulate_testnet_reset(new_latest=5)
            with closing(sqlite3.connect(reconciled_db)) as db:
                try:
                    Indexer(db, SYNTHETIC_CONTRACT, TESTNET_PASSPHRASE, "v1", clock=lambda: now[0]).sync(
                        rpc_client(rpc_url), window=50
                    )
                except Gap:
                    pass
            with closing(sqlite3.connect(f"{reconciled_db.as_uri()}?mode=ro", uri=True)) as ro:
                reset_health = indexer_operational_health(ro, reconciled_db, now=now[0])
            assert_privacy_safe(reset_health)
            reset_firing = _alert_states(reset_health)["ZyronixStellarTestnetReset"] == "firing"
            assert reset_firing, "ZyronixStellarTestnetReset did not fire"

            post_reset_db = base / "post_reset.db"
            with closing(sqlite3.connect(post_reset_db)) as db:
                Indexer(db, SYNTHETIC_CONTRACT, TESTNET_PASSPHRASE, "v1", clock=lambda: now[0]).sync(
                    rpc_client(rpc_url), start=1, window=50
                )
            with closing(sqlite3.connect(f"{post_reset_db.as_uri()}?mode=ro", uri=True)) as ro:
                post_reset_health = indexer_operational_health(ro, post_reset_db, now=now[0])
            reset_cleared = _alert_states(post_reset_health)["ZyronixStellarTestnetReset"] == "inactive"
            assert reset_cleared, "ZyronixStellarTestnetReset did not clear on post-reset DB"

            # 4. Low disk space (warning and critical) -> fires -> clears when space restored.
            low_disk_states = _alert_states(post_reset_health, {"free_bytes": 100 * 1024**2, "free_percent": 5.0})
            assert low_disk_states["ZyronixLowDiskSpaceWarning"] == "firing"
            assert low_disk_states["ZyronixLowDiskSpaceCritical"] == "firing"
            ok_disk_states = _alert_states(post_reset_health, {"free_bytes": 10 * 1024**3, "free_percent": 65.0})
            assert ok_disk_states["ZyronixLowDiskSpaceWarning"] == "inactive"
            assert ok_disk_states["ZyronixLowDiskSpaceCritical"] == "inactive"

            return {
                "demo_passed": True,
                "alerts": {
                    "ZyronixIndexerStalled": {"activated": stalled_firing, "cleared": stalled_cleared},
                    "ZyronixIndexerUnrecoverableGap": {"activated": gap_firing, "cleared": gap_cleared},
                    "ZyronixStellarTestnetReset": {"activated": reset_firing, "cleared": reset_cleared},
                    "ZyronixLowDiskSpace": {"activated": True, "cleared": True},
                },
                "privacy_verified": True,
            }
        finally:
            rpc_double.stop()


def main():
    report = run_alert_demo()
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0 if report["demo_passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
