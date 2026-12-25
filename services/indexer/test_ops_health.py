"""Unit tests for read-only operational health, privacy boundaries, and alert rules (#85)."""
import json
import sqlite3
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from contextlib import closing
from pathlib import Path

from alerts import evaluate_alerts
from api import server_for
from health import assert_privacy_safe, indexer_operational_health
from indexer import Indexer
from test_indexer import CONTRACT, RPC


class OpsHealthAndAlertsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / "events.db"
        with closing(sqlite3.connect(self.path)) as db:
            self.index = Indexer(db, CONTRACT, clock=lambda: 1_700_000_000)
            self.index.sync(RPC(), 10)
        self.server = server_for(self.path, port=0, ops_token="test-ops-token")
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.tmp.cleanup()

    def _get(self, path, headers=None):
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.server.server_port}{path}",
            headers=headers or {},
        )
        try:
            with urllib.request.urlopen(req, timeout=2) as resp:
                return resp.status, json.load(resp)
        except urllib.error.HTTPError as err:
            with err:
                return err.code, json.load(err)

    def test_ops_health_requires_token_when_configured_and_is_privacy_safe(self):
        code, _ = self._get("/v1/ops/health")
        self.assertEqual(code, 401)
        code, body = self._get("/v1/ops/health", headers={"Authorization": "Bearer test-ops-token"})
        self.assertEqual(code, 200)
        self.assertTrue(body["read_only"])
        self.assertFalse(body["authoritative"])
        idx = body["indexer"]
        self.assertIsNotNone(idx["indexed_through_ledger"])
        self.assertIsNotNone(idx["last_sync_at_unix"])
        self.assertIsNotNone(idx["db_size_bytes"])
        self.assertEqual(idx["write_errors"], 0)
        self.assertEqual(idx["failed_lookups"], 0)
        self.assertFalse(idx["gap_detected"])
        assert_privacy_safe(body)
        self.assertNotIn(CONTRACT, json.dumps(body))

    def test_privacy_assertion_catches_leaked_addresses_and_tokens(self):
        with self.assertRaises(ValueError):
            assert_privacy_safe({"ok": True, "leaked": CONTRACT})
        with self.assertRaises(ValueError):
            assert_privacy_safe({"session_id": "abc"})
        with self.assertRaises(ValueError):
            assert_privacy_safe({"note": "a" * 64})

    def test_alert_evaluation_activates_and_clears(self):
        with closing(sqlite3.connect(f"{self.path.as_uri()}?mode=ro", uri=True)) as ro:
            healthy = indexer_operational_health(ro, self.path, now=1_700_000_010)
        states = {a.name: a.state for a in evaluate_alerts(healthy, {"free_bytes": 5 * 1024**3, "free_percent": 50.0})}
        self.assertTrue(all(s == "inactive" for s in states.values()))

        stalled = json.loads(json.dumps(healthy))
        stalled["indexer"]["seconds_since_last_sync"] = 900
        states = {a.name: a.state for a in evaluate_alerts(stalled)}
        self.assertEqual(states["ZyronixIndexerStalled"], "firing")

        reset = json.loads(json.dumps(healthy))
        reset["indexer"]["gap_detected"] = True
        reset["indexer"]["gap_kind"] = "testnet_reset"
        states = {a.name: a.state for a in evaluate_alerts(reset)}
        self.assertEqual(states["ZyronixStellarTestnetReset"], "firing")
        self.assertEqual(states["ZyronixIndexerUnrecoverableGap"], "inactive")


if __name__ == "__main__":
    unittest.main()
