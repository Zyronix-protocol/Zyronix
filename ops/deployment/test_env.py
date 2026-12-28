import tempfile
import unittest
from pathlib import Path

from ops.deployment.env import validated_settings


class DeploymentEnvironmentTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=Path.cwd())
        self.addCleanup(self.temp.cleanup)
        self.private = Path(self.temp.name) / "private"
        self.private.mkdir(mode=0o700)
        self.values = {
            "ZYRONIX_STAGE": "testnet",
            "NEXUS_ORIGIN": "https://demo.example.invalid",
            "NEXUS_DATABASE": str(self.private / "nexus.db"),
            "NEXUS_PORT": "8090",
            "ZYRONIX_TESTNET_RPC_URL": "https://soroban-testnet.stellar.org",
        }

    def test_valid_public_settings(self):
        settings = validated_settings(self.values)
        self.assertEqual(settings.stage, "testnet")
        self.assertEqual(settings.database, self.private / "nexus.db")

    def test_public_origin_must_be_https(self):
        self.values["NEXUS_ORIGIN"] = "http://127.0.0.1:8090"
        with self.assertRaisesRegex(ValueError, "HTTPS"):
            validated_settings(self.values)

    def test_public_origin_must_not_be_loopback(self):
        self.values["NEXUS_ORIGIN"] = "https://localhost"
        with self.assertRaisesRegex(ValueError, "non-loopback"):
            validated_settings(self.values)

    def test_public_directory_must_be_private(self):
        self.private.chmod(0o755)
        with self.assertRaisesRegex(ValueError, "0700"):
            validated_settings(self.values)

    def test_rpc_url_rejects_credentials_and_queries(self):
        for url in ("https://token@example.invalid", "https://example.invalid/?key=secret"):
            self.values["ZYRONIX_TESTNET_RPC_URL"] = url
            with self.assertRaisesRegex(ValueError, "RPC_URL"):
                validated_settings(self.values)

    def test_local_configuration(self):
        self.values["ZYRONIX_STAGE"] = "local"
        self.values["NEXUS_ORIGIN"] = "http://127.0.0.1:8090"
        self.assertEqual(validated_settings(self.values).stage, "local")


if __name__ == "__main__":
    unittest.main()
