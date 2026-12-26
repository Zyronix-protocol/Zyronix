import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import evidence_capsule as capsule


class EvidenceCapsuleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = capsule.build()

    def test_real_public_artifacts_and_deterministic_output(self):
        self.assertEqual(self.raw, capsule.build())
        self.assertEqual(capsule.digest(self.raw),
                         "8664aa59d149e29fa107f11c8af4810034dd0a38d56687eef729f8ea4b5630ba")
        result = capsule.verify(self.raw, capsule.digest(self.raw))
        self.assertEqual(result["status"], "integrity_only")
        self.assertFalse(result["authorization_checked"])
        self.assertFalse(result["proofs_verified"])
        self.assertFalse(result["ledger_verified"])
        for entry in result["artifacts"]:
            data = (capsule.ROOT / entry["path"]).read_bytes()
            self.assertEqual(entry["sha256"], capsule.digest(data))
            self.assertEqual(entry["bytes"], len(data))

    def test_independent_pin_detects_tampering(self):
        with self.assertRaisesRegex(ValueError, "independently supplied"):
            capsule.verify(self.raw + b" ", capsule.digest(self.raw))

    def test_invalid_pin(self):
        with self.assertRaises(ValueError):
            capsule.verify(self.raw, "not-a-digest")

    def test_schema_and_content_rejections_even_with_new_pin(self):
        mutations = (
            lambda v: v.update(version="v2"),
            lambda v: v.update(extra=True),
            lambda v: v["artifacts"].reverse(),
            lambda v: v["artifacts"].append(v["artifacts"][0]),
            lambda v: v["artifacts"][0].update(path="../private"),
            lambda v: v["artifacts"][0].update(bytes=True),
            lambda v: v["artifacts"][0].update(bytes=0),
            lambda v: v["artifacts"][0].update(sha256="0" * 64),
            lambda v: v["artifacts"][0].update(content_base64="!!!!"),
            lambda v: v["artifacts"][0].update(content_base64="YQ=="),
        )
        for mutate in mutations:
            with self.subTest(mutation=mutate):
                value = json.loads(self.raw)
                mutate(value)
                raw = capsule.canonical(value)
                with self.assertRaises(ValueError):
                    capsule.verify(raw, capsule.digest(raw))

    def test_duplicate_key(self):
        raw = self.raw.replace(b'"version":', b'"version":"other","version":')
        with self.assertRaisesRegex(ValueError, "duplicate"):
            capsule.verify(raw, capsule.digest(raw))

    def test_noncanonical_encoding(self):
        raw = json.dumps(json.loads(self.raw)).encode()
        with self.assertRaisesRegex(ValueError, "canonically"):
            capsule.verify(raw, capsule.digest(raw))

    def test_bounded_inputs(self):
        raw = b"x" * (capsule.MAX_CAPSULE + 1)
        with self.assertRaisesRegex(ValueError, "byte limit"):
            capsule.verify(raw, capsule.digest(raw))

    def test_build_rejects_symlink_and_missing_artifacts(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with self.assertRaises(ValueError):
                capsule.build(root)
            path = root / capsule.PATHS[0]
            path.parent.mkdir(parents=True)
            path.symlink_to(capsule.ROOT / capsule.PATHS[0])
            with self.assertRaises(ValueError):
                capsule.build(root)

    def test_cli(self):
        with tempfile.TemporaryDirectory() as temp:
            file = Path(temp) / "capsule.json"
            file.write_bytes(self.raw)
            script = Path(capsule.__file__)
            cmd = [sys.executable, str(script), "verify", str(file),
                   "--expected-sha256"]
            valid = subprocess.run(cmd + [capsule.digest(self.raw)],
                                   capture_output=True, check=True)
            self.assertEqual(json.loads(valid.stdout)["status"], "integrity_only")
            invalid = subprocess.run(cmd + ["0" * 64], capture_output=True)
            self.assertEqual(invalid.returncode, 1)
            self.assertEqual(invalid.stdout, b"")
            built = subprocess.run([sys.executable, str(script), "build"],
                                   capture_output=True, check=True)
            self.assertEqual(built.stdout, self.raw)


if __name__ == "__main__":
    unittest.main()
