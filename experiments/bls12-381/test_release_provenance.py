"""Tests for independent WASM rebuild comparison and signed provenance verification (#86)."""
import base64
import hashlib
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import release_manifest as rm
import verify_provenance as vp

WASM_MODULE = rm.WASM_MAGIC + b"\x00\x61\x73\x6d" + b"\x00" * 64
EXPECTED_REPO = "Zyronix-protocol/Zyronix"
EXPECTED_WORKFLOW = ".github/workflows/release-provenance.yml"


def _generate_ec_keypair(directory: Path) -> tuple[Path, Path]:
    """Generate a disposable test ECDSA P-256 keypair via OpenSSL for synthetic DSSE fixtures."""
    priv = directory / "test-priv.pem"
    pub = directory / "test-pub.pem"
    subprocess.run(
        ["openssl", "ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", str(priv)],
        check=True, capture_output=True, timeout=30,
    )
    subprocess.run(
        ["openssl", "ec", "-in", str(priv), "-pubout", "-out", str(pub)],
        check=True, capture_output=True, timeout=30,
    )
    return priv, pub


def _sign_dsse(statement: dict, priv_key: Path) -> dict:
    payload_type = "application/vnd.in-toto+json"
    payload_bytes = json.dumps(statement, sort_keys=True, separators=(",", ":")).encode("utf-8")
    pae = vp.dsse_pae(payload_type, payload_bytes)
    with tempfile.TemporaryDirectory() as tmp:
        pae_path = Path(tmp) / "pae.bin"
        sig_path = Path(tmp) / "sig.bin"
        pae_path.write_bytes(pae)
        subprocess.run(
            ["openssl", "dgst", "-sha256", "-sign", str(priv_key), "-out", str(sig_path), str(pae_path)],
            check=True, capture_output=True, timeout=30,
        )
        sig_b64 = base64.b64encode(sig_path.read_bytes()).decode("ascii")
    return {
        "mediaType": "application/vnd.dev.sigstore.bundle+json;version=0.3",
        "dsseEnvelope": {
            "payloadType": payload_type,
            "payload": base64.b64encode(payload_bytes).decode("ascii"),
            "signatures": [{"sig": sig_b64}],
        },
    }


def _build_statement(subjects: list[dict], repository: str, workflow: str, revision: str) -> dict:
    return {
        "_type": vp.IN_TOTO_STATEMENT_TYPE,
        "subject": subjects,
        "predicateType": vp.SLSA_PROVENANCE_V1,
        "predicate": {
            "buildDefinition": {
                "buildType": "https://actions.github.io/buildtypes/workflow/v1",
                "externalParameters": {
                    "workflow": {
                        "ref": "refs/heads/main",
                        "repository": f"https://github.com/{repository}",
                        "path": workflow,
                    }
                },
                "resolvedDependencies": [
                    {
                        "uri": f"git+https://github.com/{repository}@refs/heads/main",
                        "digest": {"gitCommit": revision},
                    }
                ],
            },
            "runDetails": {
                "builder": {"id": "https://github.com/actions/runner/github-hosted"},
            },
        },
    }


class ReproducibleRebuildComparisonTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.base_a = self.root / "env_a" / "experiments" / "bls12-381"
        self.base_b = self.root / "env_b" / "experiments" / "bls12-381"
        for base in (self.base_a, self.base_b):
            for spec in rm.ARTIFACTS.values():
                p = base / spec["path"]
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(WASM_MODULE)
        for name in rm.INPUTS:
            (self.root / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(rm.ROOT / name, self.root / name)
        git = ["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid"]
        subprocess.run(["git", "init", "-q"], cwd=self.root, check=True)
        subprocess.run(["git", "add", *rm.INPUTS], cwd=self.root, check=True)
        subprocess.run([*git, "commit", "-qm", "repro-fixture"], cwd=self.root, check=True)

    def tearDown(self):
        self.tmp.cleanup()

    def test_identical_independent_builds_match(self):
        manifest_a = rm.create(self.base_a, self.root, repository=EXPECTED_REPO)
        manifest_b = rm.create(self.base_b, self.root, repository=EXPECTED_REPO)
        matched, report = rm.compare(manifest_a, manifest_b, env_a="clean-env-a", env_b="clean-env-b")
        self.assertTrue(matched)
        self.assertEqual(report["mismatches"], [])
        self.assertEqual(len(report["artifacts"]), len(rm.ARTIFACTS))
        self.assertTrue(all(a["matched"] for a in report["artifacts"]))

    def test_hash_mismatch_fails_and_preserves_diagnostics(self):
        manifest_a = rm.create(self.base_a, self.root, repository=EXPECTED_REPO)
        gate_b = self.base_b / rm.ARTIFACTS["zyronix_capability_gate"]["path"]
        gate_b.write_bytes(WASM_MODULE + b"\xff")
        manifest_b = rm.create(self.base_b, self.root, repository=EXPECTED_REPO)

        matched, report = rm.compare(manifest_a, manifest_b, env_a="clean-env-a", env_b="clean-env-b")
        self.assertFalse(matched)
        self.assertTrue(any("zyronix_capability_gate: sha256 mismatch" in m for m in report["mismatches"]))
        self.assertTrue(any("zyronix_capability_gate: byte size mismatch" in m for m in report["mismatches"]))
        self.assertIn("clean-env-a", report["environments"])
        self.assertIn("clean-env-b", report["environments"])
        self.assertIn("toolchain", report["environments"]["clean-env-a"])
        self.assertIn("build_config", report["environments"]["clean-env-a"])


class ProvenanceVerificationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.base = self.root / "experiments" / "bls12-381"
        self.artifact_paths = []
        for spec in rm.ARTIFACTS.values():
            p = self.base / spec["path"]
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(WASM_MODULE)
            self.artifact_paths.append(p)
        for name in rm.INPUTS:
            (self.root / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(rm.ROOT / name, self.root / name)
        git = ["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid"]
        subprocess.run(["git", "init", "-q"], cwd=self.root, check=True)
        subprocess.run(["git", "add", *rm.INPUTS], cwd=self.root, check=True)
        subprocess.run([*git, "commit", "-qm", "prov-fixture"], cwd=self.root, check=True)

        self.manifest = rm.create(self.base, self.root, repository=EXPECTED_REPO)
        self.revision = self.manifest["source"]["commit"]
        self.manifest_path = self.root / "release-manifest.json"
        self.manifest_path.write_text(rm.deterministic_json(self.manifest), encoding="utf-8")

        self.priv_key, self.pub_key = _generate_ec_keypair(self.root)
        self.bundle_path = self.root / "provenance.sigstore.json"
        self._write_signed_bundle(EXPECTED_REPO, EXPECTED_WORKFLOW, self.revision)

    def tearDown(self):
        self.tmp.cleanup()

    def _write_signed_bundle(self, repository, workflow, revision, *, omit_artifact=None):
        subjects = [{"name": self.manifest_path.name, "digest": {"sha256": vp.sha256_file(self.manifest_path)}}]
        for p in self.artifact_paths:
            if p.name == omit_artifact:
                continue
            subjects.append({"name": p.name, "digest": {"sha256": vp.sha256_file(p)}})
        statement = _build_statement(subjects, repository, workflow, revision)
        bundle = _sign_dsse(statement, self.priv_key)
        self.bundle_path.write_text(json.dumps(bundle, indent=2), encoding="utf-8")

    def test_valid_provenance_passes(self):
        result = vp.verify_provenance(
            manifest_path=self.manifest_path,
            artifact_paths=self.artifact_paths,
            bundle_path=self.bundle_path,
            expected_repository=EXPECTED_REPO,
            expected_workflow=EXPECTED_WORKFLOW,
            expected_revision=self.revision,
            test_public_key=self.pub_key,
        )
        self.assertTrue(result["verified"])
        self.assertEqual(result["repository"], EXPECTED_REPO)
        self.assertEqual(result["workflow"], EXPECTED_WORKFLOW)
        self.assertEqual(result["revision"], self.revision)
        self.assertEqual(len(result["artifacts"]), len(rm.ARTIFACTS))

    def test_altered_wasm_artifact_fails(self):
        self.artifact_paths[0].write_bytes(WASM_MODULE + b"\x01")
        with self.assertRaisesRegex(vp.ProvenanceError, "does not match manifest"):
            vp.verify_provenance(
                manifest_path=self.manifest_path,
                artifact_paths=self.artifact_paths,
                bundle_path=self.bundle_path,
                expected_repository=EXPECTED_REPO,
                expected_workflow=EXPECTED_WORKFLOW,
                expected_revision=self.revision,
                test_public_key=self.pub_key,
            )

    def test_altered_manifest_fails(self):
        tampered = dict(self.manifest, status="signed_claimed")
        self.manifest_path.write_text(rm.deterministic_json(tampered), encoding="utf-8")
        with self.assertRaisesRegex(vp.ProvenanceError, "manifest digest"):
            vp.verify_provenance(
                manifest_path=self.manifest_path,
                artifact_paths=self.artifact_paths,
                bundle_path=self.bundle_path,
                expected_repository=EXPECTED_REPO,
                expected_workflow=EXPECTED_WORKFLOW,
                expected_revision=self.revision,
                test_public_key=self.pub_key,
            )

    def test_wrong_repository_fails_even_with_valid_signature(self):
        self._write_signed_bundle("attacker-fork/Zyronix", EXPECTED_WORKFLOW, self.revision)
        with self.assertRaisesRegex(vp.ProvenanceError, "provenance repository"):
            vp.verify_provenance(
                manifest_path=self.manifest_path,
                artifact_paths=self.artifact_paths,
                bundle_path=self.bundle_path,
                expected_repository=EXPECTED_REPO,
                expected_workflow=EXPECTED_WORKFLOW,
                expected_revision=self.revision,
                test_public_key=self.pub_key,
            )

    def test_wrong_workflow_fails_even_with_valid_signature(self):
        self._write_signed_bundle(EXPECTED_REPO, ".github/workflows/untrusted.yml", self.revision)
        with self.assertRaisesRegex(vp.ProvenanceError, "provenance workflow"):
            vp.verify_provenance(
                manifest_path=self.manifest_path,
                artifact_paths=self.artifact_paths,
                bundle_path=self.bundle_path,
                expected_repository=EXPECTED_REPO,
                expected_workflow=EXPECTED_WORKFLOW,
                expected_revision=self.revision,
                test_public_key=self.pub_key,
            )

    def test_wrong_revision_fails(self):
        other_rev = "0" * 40
        self._write_signed_bundle(EXPECTED_REPO, EXPECTED_WORKFLOW, other_rev)
        with self.assertRaisesRegex(vp.ProvenanceError, "provenance revision"):
            vp.verify_provenance(
                manifest_path=self.manifest_path,
                artifact_paths=self.artifact_paths,
                bundle_path=self.bundle_path,
                expected_repository=EXPECTED_REPO,
                expected_workflow=EXPECTED_WORKFLOW,
                expected_revision=self.revision,
                test_public_key=self.pub_key,
            )

    def test_invalid_signature_fails(self):
        bundle = json.loads(self.bundle_path.read_text(encoding="utf-8"))
        bundle["dsseEnvelope"]["signatures"][0]["sig"] = base64.b64encode(b"bad-signature").decode("ascii")
        self.bundle_path.write_text(json.dumps(bundle), encoding="utf-8")
        with self.assertRaisesRegex(vp.ProvenanceError, "signature verification failed"):
            vp.verify_provenance(
                manifest_path=self.manifest_path,
                artifact_paths=self.artifact_paths,
                bundle_path=self.bundle_path,
                expected_repository=EXPECTED_REPO,
                expected_workflow=EXPECTED_WORKFLOW,
                expected_revision=self.revision,
                test_public_key=self.pub_key,
            )

    def test_missing_signature_fails(self):
        bundle = json.loads(self.bundle_path.read_text(encoding="utf-8"))
        bundle["dsseEnvelope"]["signatures"] = []
        self.bundle_path.write_text(json.dumps(bundle), encoding="utf-8")
        with self.assertRaisesRegex(vp.ProvenanceError, "missing signatures"):
            vp.verify_provenance(
                manifest_path=self.manifest_path,
                artifact_paths=self.artifact_paths,
                bundle_path=self.bundle_path,
                expected_repository=EXPECTED_REPO,
                expected_workflow=EXPECTED_WORKFLOW,
                expected_revision=self.revision,
                test_public_key=self.pub_key,
            )

    def test_artifact_missing_from_provenance_subjects_fails(self):
        self._write_signed_bundle(
            EXPECTED_REPO, EXPECTED_WORKFLOW, self.revision,
            omit_artifact=self.artifact_paths[0].name,
        )
        with self.assertRaisesRegex(vp.ProvenanceError, "missing from signed provenance subjects"):
            vp.verify_provenance(
                manifest_path=self.manifest_path,
                artifact_paths=self.artifact_paths,
                bundle_path=self.bundle_path,
                expected_repository=EXPECTED_REPO,
                expected_workflow=EXPECTED_WORKFLOW,
                expected_revision=self.revision,
                test_public_key=self.pub_key,
            )


if __name__ == "__main__":
    unittest.main()
