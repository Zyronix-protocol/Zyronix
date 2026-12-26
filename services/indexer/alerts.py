"""Zero-dependency alert rule evaluator for Zyronix operational health (#85).

Evaluates the same four operational conditions documented in ops/monitoring/alerts.yml:
1. ZyronixIndexerStalled
2. ZyronixIndexerUnrecoverableGap
3. ZyronixStellarTestnetReset
4. ZyronixLowDiskSpaceWarning / ZyronixLowDiskSpaceCritical

Every alert activates when its condition is present and clears automatically when resolved.
"""
import argparse
import json
import shutil
import sys
from dataclasses import asdict, dataclass
from pathlib import Path

DEFAULT_THRESHOLDS = {
    "max_lag_ledgers": 50,
    "max_seconds_since_last_sync": 300,
    "disk_warn_free_percent": 20.0,
    "disk_warn_free_bytes": 1024 * 1024 * 1024,  # 1 GiB
    "disk_crit_free_percent": 10.0,
    "disk_crit_free_bytes": 256 * 1024 * 1024,   # 256 MiB
}


@dataclass(frozen=True)
class AlertEvaluation:
    name: str
    state: str  # "firing" or "inactive"
    severity: str
    evaluation_window: str
    threshold: str
    recovery_condition: str
    response: str
    details: dict


def disk_snapshot(path: Path) -> dict:
    usage = shutil.disk_usage(path)
    free_percent = (usage.free / usage.total * 100.0) if usage.total > 0 else 0.0
    return {
        "total_bytes": usage.total,
        "free_bytes": usage.free,
        "free_percent": round(free_percent, 2),
    }


def evaluate_alerts(health_report: dict, disk: dict | None = None, *, thresholds: dict | None = None) -> list[AlertEvaluation]:
    """Evaluate all operational alert rules against a read-only health snapshot and disk metrics."""
    cfg = {**DEFAULT_THRESHOLDS, **(thresholds or {})}

    if "indexer" in health_report:
        idx = health_report["indexer"]
        lag = idx.get("lag_ledgers")
        sync_age = idx.get("seconds_since_last_sync")
        gap_detected = bool(idx.get("gap_detected"))
        gap_kinds = [idx["gap_kind"]] if idx.get("gap_kind") else []
    elif "summary" in health_report:
        summary = health_report["summary"]
        lag = summary.get("max_lag_ledgers")
        sync_age = summary.get("max_seconds_since_last_sync")
        gap_detected = bool(summary.get("gap_detected"))
        gap_kinds = list(summary.get("gap_kinds") or [])
    else:
        lag, sync_age, gap_detected, gap_kinds = None, None, False, []

    stalled = (
        (lag is not None and lag > cfg["max_lag_ledgers"])
        or (sync_age is not None and sync_age > cfg["max_seconds_since_last_sync"])
    )
    testnet_reset = gap_detected and ("testnet_reset" in gap_kinds)
    unrecoverable_gap = gap_detected and any(k != "testnet_reset" for k in (gap_kinds or ["unrecoverable_gap"]))

    results = [
        AlertEvaluation(
            name="ZyronixIndexerStalled",
            state="firing" if stalled else "inactive",
            severity="warning",
            evaluation_window="5m",
            threshold=f"lag_ledgers > {cfg['max_lag_ledgers']} or seconds_since_last_sync > {cfg['max_seconds_since_last_sync']}",
            recovery_condition=(
                f"lag_ledgers <= {cfg['max_lag_ledgers']} and seconds_since_last_sync <= {cfg['max_seconds_since_last_sync']}"
            ),
            response=(
                "Inspect RPC connectivity, indexer logs, synchronization state, and last_sync_at_unix; "
                "resume bounded sync once RPC recovers."
            ),
            details={"lag_ledgers": lag, "seconds_since_last_sync": sync_age},
        ),
        AlertEvaluation(
            name="ZyronixIndexerUnrecoverableGap",
            state="firing" if unrecoverable_gap else "inactive",
            severity="critical",
            evaluation_window="1m",
            threshold="gap_detected == true and gap_kind != testnet_reset",
            recovery_condition="gap_detected == false on a reconciled database",
            response=(
                "Preserve the database as evidence, inspect source-chain history, reconcile events, "
                "and reindex cleanly without skipping missing ledgers."
            ),
            details={"gap_detected": gap_detected, "gap_kinds": gap_kinds},
        ),
        AlertEvaluation(
            name="ZyronixStellarTestnetReset",
            state="firing" if testnet_reset else "inactive",
            severity="critical",
            evaluation_window="1m",
            threshold="gap_detected == true and gap_kind == testnet_reset",
            recovery_condition="Fresh post-reset database synced with gap_detected == false",
            response=(
                "Confirm Testnet reset, archive pre-reset DB, verify post-reset contract IDs, "
                "and initialize a fresh indexer database at a post-reset retained ledger."
            ),
            details={"gap_detected": gap_detected, "gap_kinds": gap_kinds},
        ),
    ]

    if disk is not None:
        free_bytes = disk.get("free_bytes", 0)
        free_pct = disk.get("free_percent", 0.0)
        low_warn = free_pct < cfg["disk_warn_free_percent"] or free_bytes < cfg["disk_warn_free_bytes"]
        low_crit = free_pct < cfg["disk_crit_free_percent"] or free_bytes < cfg["disk_crit_free_bytes"]
        results.append(AlertEvaluation(
            name="ZyronixLowDiskSpaceWarning",
            state="firing" if low_warn else "inactive",
            severity="warning",
            evaluation_window="5m",
            threshold=f"free_percent < {cfg['disk_warn_free_percent']}% or free_bytes < {cfg['disk_warn_free_bytes']}",
            recovery_condition=f"free_percent >= {cfg['disk_warn_free_percent']}% and free_bytes >= {cfg['disk_warn_free_bytes']}",
            response="Inspect db_size_bytes growth and expand persistence volume; never auto-delete DB or WAL files.",
            details={"free_bytes": free_bytes, "free_percent": free_pct},
        ))
        results.append(AlertEvaluation(
            name="ZyronixLowDiskSpaceCritical",
            state="firing" if low_crit else "inactive",
            severity="critical",
            evaluation_window="1m",
            threshold=f"free_percent < {cfg['disk_crit_free_percent']}% or free_bytes < {cfg['disk_crit_free_bytes']}",
            recovery_condition=f"free_percent >= {cfg['disk_crit_free_percent']}% and free_bytes >= {cfg['disk_crit_free_bytes']}",
            response="Pause non-essential writers, take an online SQLite backup to another volume, and expand storage.",
            details={"free_bytes": free_bytes, "free_percent": free_pct},
        ))
    return results


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--health-json", type=Path, required=True, help="path to JSON from health.py or /v1/ops/health")
    parser.add_argument("--volume-path", type=Path, help="optional persistence directory to check free disk space")
    args = parser.parse_args(argv)
    health_data = json.loads(args.health_json.read_text(encoding="utf-8"))
    disk = disk_snapshot(args.volume_path) if args.volume_path else None
    evaluations = [asdict(e) for e in evaluate_alerts(health_data, disk)]
    firing = [e for e in evaluations if e["state"] == "firing"]
    print(json.dumps({"firing_count": len(firing), "alerts": evaluations}, indent=2, sort_keys=True))
    return 1 if firing else 0


if __name__ == "__main__":
    sys.exit(main())
