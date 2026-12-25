"""Independent consumer verification for signed Zyronix release WASM provenance.

Verifies signature validity, repository identity, workflow identity, source revision,
manifest integrity, and WASM artifact hashes on any machine that did not build the artifact.

SECURITY LIMITATION:
A valid provenance signature establishes where an artifact came from and which build
identity produced it. It does not establish that the source code is secure, that the
circuit or contract has been independently audited, or that the trusted setup has been
reviewed.
"""
import argparse
import base64
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

try:
    import release_manifest as rm
except ImportError:
    from . import release_manifest as rm

IN_TOTO_STATEMENT_TYPE = "https://in-toto.io/Statement/v1"
SLSA_PROVENANCE_V1 = "https://slsa.dev/provenance/v1"
COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")
REPO_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


class ProvenanceError(ValueError):
    """Raised when any provenance verification check fails."""


def sha256_file(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def dsse_pae(payload_type: str, payload: bytes) -> bytes:
    """Compute the DSSE Pre-Authentication Encoding (PAE)."""
    pt = payload_type.encode("utf-8")
    return b"DSSEv1 " + str(len(pt)).encode("ascii") + b" " + pt + b" " + str(len(payload)).encode("ascii") + b" " + payload


def _extract_dsse_envelope(bundle: dict) -> dict:
    if not isinstance(bundle, dict):
        raise ProvenanceError("provenance bundle must be a JSON object")
    envelope = bundle.get("dsseEnvelope")
    if envelope is None and "payload" in bundle and "signatures" in bundle:
        envelope = bundle
    if not isinstance(envelope, dict):
        raise ProvenanceError("missing dsseEnvelope in provenance bundle")
    payload_type = envelope.get("payloadType")
    payload_b64 = envelope.get("payload")
    signatures = envelope.get("signatures")
    if not isinstance(payload_type, str) or not payload_type:
        raise ProvenanceError("missing or invalid DSSE payloadType")
    if not isinstance(payload_b64, str) or not payload_b64:
        raise ProvenanceError("missing or invalid DSSE payload")
    if not isinstance(signatures, list) or not signatures:
        raise ProvenanceError("missing signatures in DSSE envelope")
    for sig in signatures:
        if not isinstance(sig, dict) or not isinstance(sig.get("sig"), str) or not sig["sig"]:
            raise ProvenanceError("malformed signature entry in DSSE envelope")
    try:
        payload_bytes = base64.b64decode(payload_b64, validate=True)
    except Exception as exc:
        raise ProvenanceError(f"invalid base64 DSSE payload: {exc}") from exc
    return {
        "payloadType": payload_type,
        "payload_bytes": payload_bytes,
        "signatures": signatures,
    }


def _parse_in_toto_statement(payload_bytes: bytes) -> dict:
    try:
        statement = json.loads(payload_bytes.decode("utf-8"))
    except Exception as exc:
        raise ProvenanceError(f"invalid JSON in DSSE payload: {exc}") from exc
    if not isinstance(statement, dict):
        raise ProvenanceError("in-toto statement must be a JSON object")
    if statement.get("_type") != IN_TOTO_STATEMENT_TYPE:
        raise ProvenanceError(f"unsupported statement _type: {statement.get('_type')}")
    if statement.get("predicateType") != SLSA_PROVENANCE_V1:
        raise ProvenanceError(f"unsupported predicateType: {statement.get('predicateType')}")
    subjects = statement.get("subject")
    if not isinstance(subjects, list) or not subjects:
        raise ProvenanceError("in-toto statement contains no subjects")
    return statement


def _extract_provenance_claims(statement: dict) -> dict:
    """Extract repository, workflow path, source revision, and subjects from SLSA v1 predicate."""
    predicate = statement.get("predicate")
    if not isinstance(predicate, dict):
        raise ProvenanceError("missing predicate in in-toto statement")
    build_def = predicate.get("buildDefinition")
    if not isinstance(build_def, dict):
        raise ProvenanceError("missing buildDefinition in SLSA predicate")
    ext_params = build_def.get("externalParameters")
    if not isinstance(ext_params, dict):
        raise ProvenanceError("missing externalParameters in SLSA predicate")
    workflow = ext_params.get("workflow")
    if not isinstance(workflow, dict):
        raise ProvenanceError("missing workflow parameters in SLSA predicate")

    repo_url = workflow.get("repository", "")
    workflow_path = workflow.get("path", "")
    if not isinstance(repo_url, str) or not isinstance(workflow_path, str):
        raise ProvenanceError("invalid workflow repository or path in SLSA predicate")

    # Normalize https://github.com/owner/repo -> owner/repo
    repo_match = re.fullmatch(r"https://github\.com/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+?)(?:\.git)?/?", repo_url)
    repository = repo_match.group(1) if repo_match else repo_url

    # Extract git commit SHA from resolvedDependencies
    resolved = build_def.get("resolvedDependencies", [])
    commits = set()
    if isinstance(resolved, list):
        for dep in resolved:
            if not isinstance(dep, dict):
                continue
            digest = dep.get("digest")
            if isinstance(digest, dict):
                sha = digest.get("gitCommit") or digest.get("sha1")
                if isinstance(sha, str) and COMMIT_RE.fullmatch(sha):
                    commits.add(sha)

    if len(commits) != 1:
        raise ProvenanceError(f"expected exactly one 40-hex gitCommit in resolvedDependencies, found {sorted(commits)}")
    revision = next(iter(commits))

    subjects = {}
    for subj in statement["subject"]:
        if not isinstance(subj, dict):
            raise ProvenanceError("malformed subject in in-toto statement")
        name = subj.get("name")
        digest = subj.get("digest", {})
        sha = digest.get("sha256") if isinstance(digest, dict) else None
        if not isinstance(name, str) or not isinstance(sha, str) or not SHA256_RE.fullmatch(sha):
            raise ProvenanceError(f"malformed subject digest entry: {subj}")
        subjects[name] = sha

    return {
        "repository": repository,
        "workflow": workflow_path,
        "revision": revision,
        "subjects": subjects,
    }


def _verify_signature_gh(artifact_path: Path, bundle_path: Path, expected_repository: str,
                         expected_workflow: str, expected_revision: str):
    """Verify Sigstore/GitHub artifact attestation cryptographically via `gh attestation verify`."""
    gh = shutil.which("gh")
    if not gh:
        raise ProvenanceError("`gh` CLI is required for Sigstore/GitHub attestation verification (not found on PATH)")
    signer_workflow = f"{expected_repository}/{expected_workflow}"
    cmd = [
        gh, "attestation", "verify", str(artifact_path),
        "--bundle", str(bundle_path),
        "--repo", expected_repository,
        "--signer-workflow", signer_workflow,
        "--source-digest", expected_revision,
        "--format", "json",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or "unknown error").strip()
        raise ProvenanceError(f"gh attestation verify failed: {detail}")


def _verify_signature_openssl_test(envelope: dict, public_key_path: Path):
    """Verify a DSSE signature using an explicit PEM public key via OpenSSL (for offline test fixtures only)."""
    openssl = shutil.which("openssl")
    if not openssl:
        raise ProvenanceError("openssl binary not found for offline public-key verification")
    pae = dsse_pae(envelope["payloadType"], envelope["payload_bytes"])
    sig_b64 = envelope["signatures"][0]["sig"]
    try:
        sig_bytes = base64.b64decode(sig_b64, validate=True)
    except Exception as exc:
        raise ProvenanceError(f"invalid base64 signature: {exc}") from exc
    with tempfile.TemporaryDirectory() as tmp:
        pae_file = Path(tmp) / "pae.bin"
        sig_file = Path(tmp) / "sig.bin"
        pae_file.write_bytes(pae)
        sig_file.write_bytes(sig_bytes)
        proc = subprocess.run(
            [openssl, "dgst", "-sha256", "-verify", str(public_key_path), "-signature", str(sig_file), str(pae_file)],
            capture_output=True, text=True, timeout=30,
        )
        if proc.returncode != 0:
            raise ProvenanceError(f"cryptographic signature verification failed: {(proc.stderr or proc.stdout).strip()}")


def verify_provenance(
    *,
    manifest_path: Path,
    artifact_paths: list[Path],
    bundle_path: Path,
    expected_repository: str,
    expected_workflow: str,
    expected_revision: str,
    signature_verifier=None,
    test_public_key: Path | None = None,
) -> dict:
    """Fail-closed provenance verification across signature, identity, revision, manifest, and WASM artifacts."""
    if not REPO_RE.fullmatch(expected_repository):
        raise ProvenanceError(f"invalid expected repository: {expected_repository}")
    if not expected_workflow or not isinstance(expected_workflow, str):
        raise ProvenanceError("expected workflow must be non-empty")
    if not COMMIT_RE.fullmatch(expected_revision):
        raise ProvenanceError("expected revision must be a 40-character lowercase hex commit SHA")
    if not artifact_paths:
        raise ProvenanceError("at least one WASM artifact path must be provided")

    manifest_path = Path(manifest_path)
    bundle_path = Path(bundle_path)
    if not manifest_path.is_file():
        raise ProvenanceError(f"manifest not found: {manifest_path}")
    if not bundle_path.is_file():
        raise ProvenanceError(f"provenance bundle not found: {bundle_path}")

    # 1. Load and validate release manifest structure.
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception as exc:
        raise ProvenanceError(f"invalid manifest JSON: {exc}") from exc
    if manifest.get("version") != rm.VERSION:
        raise ProvenanceError(f"unsupported manifest version: {manifest.get('version')}")
    manifest_source = manifest.get("source", {})
    if manifest_source.get("dirty"):
        raise ProvenanceError("manifest was built from a dirty source tree")
    if manifest_source.get("commit") != expected_revision:
        raise ProvenanceError(
            f"manifest commit {manifest_source.get('commit')} does not match expected revision {expected_revision}"
        )
    if manifest_source.get("repository") != expected_repository:
        raise ProvenanceError(
            f"manifest repository {manifest_source.get('repository')} does not match expected repository {expected_repository}"
        )

    # 2. Parse DSSE bundle and SLSA v1 in-toto statement.
    try:
        bundle = json.loads(bundle_path.read_text(encoding="utf-8"))
    except Exception as exc:
        raise ProvenanceError(f"invalid provenance bundle JSON: {exc}") from exc
    envelope = _extract_dsse_envelope(bundle)
    statement = _parse_in_toto_statement(envelope["payload_bytes"])
    claims = _extract_provenance_claims(statement)

    # 3. Verify cryptographic signature (NEVER skipped!).
    if signature_verifier is not None:
        signature_verifier(envelope, bundle, expected_repository, expected_workflow, expected_revision)
    elif test_public_key is not None:
        _verify_signature_openssl_test(envelope, Path(test_public_key))
    else:
        _verify_signature_gh(manifest_path, bundle_path, expected_repository, expected_workflow, expected_revision)

    # 4. Verify repository, workflow, and source revision claims in signed statement.
    if claims["repository"] != expected_repository:
        raise ProvenanceError(
            f"provenance repository {claims['repository']!r} does not match expected {expected_repository!r}"
        )
    if claims["workflow"] != expected_workflow:
        raise ProvenanceError(
            f"provenance workflow {claims['workflow']!r} does not match expected {expected_workflow!r}"
        )
    if claims["revision"] != expected_revision:
        raise ProvenanceError(
            f"provenance revision {claims['revision']!r} does not match expected {expected_revision!r}"
        )

    # 5. Verify manifest hash is bound as a subject in the signed provenance statement.
    manifest_sha = sha256_file(manifest_path)
    subject_hashes = set(claims["subjects"].values())
    manifest_subject_sha = claims["subjects"].get(manifest_path.name)
    if manifest_subject_sha is None:
        # Allow matching by relative or canonical name if exact filename differs, but digest must still match.
        if manifest_sha not in subject_hashes:
            raise ProvenanceError(f"manifest {manifest_path.name} (sha256={manifest_sha}) is not in signed provenance subjects")
    elif manifest_subject_sha != manifest_sha:
        raise ProvenanceError(
            f"manifest digest {manifest_sha} does not match signed provenance subject digest {manifest_subject_sha}"
        )

    # 6. Verify every supplied WASM artifact against BOTH the manifest AND the signed provenance subjects.
    manifest_artifacts = {
        Path(a["path"]).name: a for a in manifest.get("artifacts", [])
        if isinstance(a, dict) and "path" in a and "sha256" in a
    }
    verified_artifacts = []
    for raw_path in artifact_paths:
        art_path = Path(raw_path)
        if not art_path.is_file():
            raise ProvenanceError(f"artifact not found: {art_path}")
        raw_bytes = art_path.read_bytes()
        if not raw_bytes.startswith(rm.WASM_MAGIC):
            raise ProvenanceError(f"{art_path.name}: not a WebAssembly module")
        actual_sha = hashlib.sha256(raw_bytes).hexdigest()
        actual_size = len(raw_bytes)

        manifest_entry = manifest_artifacts.get(art_path.name)
        if manifest_entry is None:
            raise ProvenanceError(f"artifact {art_path.name} is not listed in release manifest")
        if manifest_entry.get("sha256") != actual_sha:
            raise ProvenanceError(
                f"artifact {art_path.name} sha256 {actual_sha} does not match manifest {manifest_entry.get('sha256')}"
            )
        if manifest_entry.get("bytes") != actual_size:
            raise ProvenanceError(
                f"artifact {art_path.name} size {actual_size} does not match manifest {manifest_entry.get('bytes')}"
            )

        provenance_sha = claims["subjects"].get(art_path.name)
        if provenance_sha is None:
            raise ProvenanceError(f"artifact {art_path.name} is missing from signed provenance subjects")
        if provenance_sha != actual_sha:
            raise ProvenanceError(
                f"artifact {art_path.name} sha256 {actual_sha} does not match signed provenance subject {provenance_sha}"
            )
        verified_artifacts.append({
            "name": art_path.name,
            "sha256": actual_sha,
            "bytes": actual_size,
        })

    return {
        "verified": True,
        "manifest": {"name": manifest_path.name, "sha256": manifest_sha},
        "repository": expected_repository,
        "workflow": expected_workflow,
        "revision": expected_revision,
        "artifacts": verified_artifacts,
        "security_note": (
            "Provenance verification confirms build origin and artifact integrity only; "
            "it is not a code audit, circuit review, or trusted-setup attestation."
        ),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", required=True, help="path to release-manifest.json")
    parser.add_argument("--artifact", action="append", required=True,
                        help="path to a release WASM artifact (repeatable)")
    parser.add_argument("--bundle", required=True, help="path to Sigstore/in-toto provenance bundle JSON")
    parser.add_argument("--repository", required=True, help="expected GitHub repository (owner/repo)")
    parser.add_argument("--workflow", required=True, help="expected workflow path (e.g. .github/workflows/release-provenance.yml)")
    parser.add_argument("--revision", required=True, help="expected 40-hex git commit SHA")
    parser.add_argument("--test-public-key", help="test-only PEM public key for offline fixture verification")
    args = parser.parse_args(argv)
    try:
        result = verify_provenance(
            manifest_path=Path(args.manifest),
            artifact_paths=[Path(p) for p in args.artifact],
            bundle_path=Path(args.bundle),
            expected_repository=args.repository,
            expected_workflow=args.workflow,
            expected_revision=args.revision,
            test_public_key=Path(args.test_public_key) if args.test_public_key else None,
        )
        print(json.dumps(result, indent=2, sort_keys=True))
        return 0
    except (ProvenanceError, OSError, ValueError) as exc:
        print(json.dumps({"verified": False, "error": str(exc)}, indent=2, sort_keys=True), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
