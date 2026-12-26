"""End-to-end unittest wrapper for the backup/restore drill and RPC alert demo (#85)."""
import unittest

from alert_demo import run_alert_demo
from backup_restore_drill import run_drill


class OperationalDrillsTests(unittest.TestCase):
    def test_automated_backup_and_restore_drill(self):
        report = run_drill()
        self.assertTrue(report["drill_passed"])
        self.assertTrue(report["nexus_old_session_rejected"])
        self.assertTrue(report["nexus_old_challenge_rejected"])
        self.assertTrue(report["nexus_stale_epoch_row_rejected"])
        self.assertTrue(report["nexus_invalidation_persisted_across_restart"])
        self.assertTrue(report["nexus_new_session_verified"])
        self.assertTrue(report["indexer_testnet_reset_detected"])

    def test_rpc_failure_and_alert_activation_clearance_demo(self):
        report = run_alert_demo()
        self.assertTrue(report["demo_passed"])
        self.assertTrue(report["privacy_verified"])
        for name, states in report["alerts"].items():
            with self.subTest(alert=name):
                self.assertTrue(states["activated"])
                self.assertTrue(states["cleared"])


if __name__ == "__main__":
    unittest.main()
