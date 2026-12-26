"""Unsigned release manifest, lockfile SBOM, rebuild comparison and WASM size budgets for the BLS12-381 experiment.

Records what was built and from which source; the manifest itself is not a signature, an audit or a deployment claim.
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tomllib
from pathlib import Path

VERSION = "zyronix-bls-release-manifest-v1"
DEFAULT_REPOSITORY = "Zyronix-protocol/Zyronix"
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TARGET = "wasm32v1-none"
# Reviewed byte ceilings for the release WASM. Raising one is a deliberate, reviewed change.
ARTIFACTS = {
    "zyronix_bls_experiment": {"path": f"target/{TARGET}/release/zyronix_bls_experiment.wasm", "budget_bytes": 57344},
    "zyronix_capability_gate": {"path": f"target/{TARGET}/release/zyronix_capability_gate.wasm", "budget_bytes": 12288},
    "zyronix_agent_passport": {"path": f"target/{TARGET}/release/zyronix_agent_passport.wasm", "budget_bytes": 24576},
    "zyronix_review_delegation": {"path": f"target/{TARGET}/release/zyronix_review_delegation.wasm", "budget_bytes": 32768},
}
INPUTS = ("experiments/bls12-381/Cargo.toml", "experiments/bls12-381/Cargo.lock",
          "experiments/bls12-381/gate/Cargo.toml", "experiments/bls12-381/prover/Cargo.toml",
          "experiments/bls12-381/passport/Cargo.toml",
          "experiments/bls12-381/delegation/Cargo.toml",
          "rust-toolchain.toml")
BUILD = (f"cargo build --locked --release --target {TARGET} --lib",
         f"cargo build --locked --release --target {TARGET} -p zyronix-capability-gate",
         f"cargo build --locked --release --target {TARGET} -p zyronix-agent-passport",
         f"cargo build --locked --release --target {TARGET} -p zyronix-review-delegation")
COMMIT = re.compile(r"[0-9a-f]{40}")
REPO_NAME = re.compile(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+")
WASM_MAGIC = b"\0asm\1\0\0\0"
REPRODUCIBLE_ENV_DEFAULTS = {
    "CARGO_INCREMENTAL": "0",
    "TZ": "UTC",
    "LC_ALL": "C",
}


def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def run(*args, cwd=HERE):
    return subprocess.run(args, cwd=cwd, capture_output=True, text=True, check=True, timeout=60).stdout.strip()


def deterministic_json(data):
    """Emit canonical deterministic JSON suitable for hashing and signing."""
    return json.dumps(data, indent=2, sort_keys=True) + "\n"


def toolchain(root=ROOT):
    pin = tomllib.loads((root / "rust-toolchain.toml").read_text())["toolchain"]
    return {
        "channel": pin["channel"],
        "target": TARGET,
        "rustc": run("rustc", "-V"),
        "cargo": run("cargo", "-V"),
    }


def build_config(root=ROOT):
    """Capture deterministic release profile and build flags without host-specific paths."""
    cargo_toml = tomllib.loads((root / "experiments/bls12-381/Cargo.toml").read_text())
    release_profile = dict(sorted(cargo_toml.get("profile", {}).get("release", {}).items()))
    env_capture = {}
    for key, default in REPRODUCIBLE_ENV_DEFAULTS.items():
        env_capture[key] = os.environ.get(key, default)
    if "SOURCE_DATE_EPOCH" in os.environ:
        env_capture["SOURCE_DATE_EPOCH"] = os.environ["SOURCE_DATE_EPOCH"]
    return {
        "target": TARGET,
        "profile_release": release_profile,
        "env": env_capture,
        "wasm_opt": "none",
    }


def source(root=ROOT, repository=None):
    commit = run("git", "rev-parse", "HEAD", cwd=root)
    if not COMMIT.fullmatch(commit):
        raise ValueError("source commit is not a full SHA-1 revision")
    dirty = bool(run("git", "status", "--porcelain", "--untracked-files=no", cwd=root))
    repo = repository or os.environ.get("GITHUB_REPOSITORY") or DEFAULT_REPOSITORY
    if not REPO_NAME.fullmatch(repo):
        raise ValueError(f"invalid repository identity: {repo}")
    return {"commit": commit, "dirty": dirty, "repository": repo}


def artifact(name, base=HERE):
    spec = ARTIFACTS[name]
    path = base / spec["path"]
    data = path.read_bytes()
    if not data.startswith(WASM_MAGIC):
        raise ValueError(f"{name}: not a WebAssembly module")
    return {"name": name, "path": spec["path"], "sha256": hashlib.sha256(data).hexdigest(),
            "bytes": len(data), "budget_bytes": spec["budget_bytes"]}


def create(base=HERE, root=ROOT, repository=None):
    src = source(root, repository=repository)
    if src["dirty"]:
        raise ValueError("tracked files are modified; build a release only from a committed revision")
    pin = toolchain(root)
    if not pin["rustc"].startswith(f"rustc {pin['channel']} "):
        raise ValueError(f"rustc does not match the pinned toolchain {pin['channel']}")
    return {
        "version": VERSION,
        "status": "unsigned_unreviewed",
        "source": src,
        "toolchain": pin,
        "build_config": build_config(root),
        "build": list(BUILD),
        "inputs": {p: sha256(root / p) for p in sorted(INPUTS)},
        "artifacts": [artifact(name, base) for name in ARTIFACTS],
    }


def check(manifest=None, base=HERE):
    """Return a list of problems: budget overruns and, given a manifest, digest drift against it."""
    problems, recorded = [], {}
    if manifest is not None:
        if manifest.get("version") != VERSION:
            return ["unsupported manifest version"]
        artifacts = manifest.get("artifacts", [])
        recorded = {a["name"]: a for a in artifacts}
        if len(artifacts) != len(ARTIFACTS) or set(recorded) != set(ARTIFACTS):
            problems.append("manifest artifact set differs from the release set")
    for name in ARTIFACTS:
        current = artifact(name, base)
        if current["bytes"] > current["budget_bytes"]:
            problems.append(f"{name}: {current['bytes']} bytes exceeds budget {current['budget_bytes']}")
        if name in recorded:
            for field in ("sha256", "path", "bytes", "budget_bytes"):
                if type(recorded[name].get(field)) is not type(current[field]) or recorded[name].get(field) != current[field]:
                    problems.append(f"{name}: {field} {current[field]} differs from manifest {recorded[name].get(field)}")
    return problems


def compare(first, second, *, env_a="env-a", env_b="env-b"):
    """Compare two independently built manifests and return (reproducible, diagnostic_report)."""
    mismatches = []
    if first.get("version") != VERSION or second.get("version") != VERSION:
        mismatches.append("manifest version mismatch or unsupported version")

    src_a, src_b = first.get("source", {}), second.get("source", {})
    if src_a.get("commit") != src_b.get("commit"):
        mismatches.append(f"source commit differs: {env_a}={src_a.get('commit')} vs {env_b}={src_b.get('commit')}")
    if src_a.get("repository") != src_b.get("repository"):
        mismatches.append(f"repository differs: {env_a}={src_a.get('repository')} vs {env_b}={src_b.get('repository')}")
    if src_a.get("dirty") or src_b.get("dirty"):
        mismatches.append("one or both builds ran from a dirty working tree")

    tc_a, tc_b = first.get("toolchain", {}), second.get("toolchain", {})
    for field in ("channel", "target", "rustc"):
        if tc_a.get(field) != tc_b.get(field):
            mismatches.append(f"toolchain.{field} differs: {env_a}={tc_a.get(field)} vs {env_b}={tc_b.get(field)}")

    if first.get("inputs") != second.get("inputs"):
        mismatches.append("locked input file digests differ between environments")

    if first.get("build_config") != second.get("build_config"):
        mismatches.append("build_config differs between environments")

    arts_a = {a["name"]: a for a in first.get("artifacts", []) if isinstance(a, dict) and "name" in a}
    arts_b = {a["name"]: a for a in second.get("artifacts", []) if isinstance(a, dict) and "name" in a}
    if set(arts_a) != set(ARTIFACTS) or set(arts_b) != set(ARTIFACTS):
        mismatches.append("artifact sets do not match the authoritative release set")

    artifact_comparisons = []
    for name in ARTIFACTS:
        a = arts_a.get(name, {})
        b = arts_b.get(name, {})
        hash_match = (a.get("sha256") is not None and a.get("sha256") == b.get("sha256"))
        size_match = (a.get("bytes") is not None and a.get("bytes") == b.get("bytes"))
        if not hash_match:
            mismatches.append(f"{name}: sha256 mismatch ({env_a}={a.get('sha256')} vs {env_b}={b.get('sha256')})")
        if not size_match:
            mismatches.append(f"{name}: byte size mismatch ({env_a}={a.get('bytes')} vs {env_b}={b.get('bytes')})")
        artifact_comparisons.append({
            "name": name,
            "matched": hash_match and size_match,
            env_a: {"sha256": a.get("sha256"), "bytes": a.get("bytes")},
            env_b: {"sha256": b.get("sha256"), "bytes": b.get("bytes")},
        })

    reproducible = len(mismatches) == 0
    report = {
        "reproducible": reproducible,
        "source": {
            env_a: src_a,
            env_b: src_b,
        },
        "environments": {
            env_a: {
                "toolchain": tc_a,
                "build_config": first.get("build_config"),
                "inputs": first.get("inputs"),
            },
            env_b: {
                "toolchain": tc_b,
                "build_config": second.get("build_config"),
                "inputs": second.get("inputs"),
            },
        },
        "artifacts": artifact_comparisons,
        "mismatches": mismatches,
    }
    return reproducible, report


def sbom(lockfile=HERE / "Cargo.lock"):
    """CycloneDX inventory of every locked package (runtime, dev and build tooling alike)."""
    packages = tomllib.loads(Path(lockfile).read_text()).get("package", [])
    components = []
    for package in sorted(packages, key=lambda p: (p["name"], p["version"])):
        component = {"type": "library", "name": package["name"], "version": package["version"],
                     "purl": f"pkg:cargo/{package['name']}@{package['version']}"}
        if "checksum" in package:
            component["hashes"] = [{"alg": "SHA-256", "content": package["checksum"]}]
        if "source" not in package:
            component["scope"] = "excluded"  # workspace member, built from this source tree
        components.append(component)
    return {"bomFormat": "CycloneDX", "specVersion": "1.5", "version": 1,
            "metadata": {"component": {"type": "application", "name": "zyronix-bls-experiment"},
                         "properties": [{"name": "zyronix:inventory", "value": "Cargo.lock, all targets"}]},
            "components": components}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    create_cmd = commands.add_parser("create", help="print a manifest for the current release build")
    create_cmd.add_argument("--repository", help="override repository identity (owner/repo)")
    verify = commands.add_parser("check", help="compare built WASM with a manifest and the size budgets")
    verify.add_argument("--manifest", required=True)
    commands.add_parser("budget", help="check only the size budgets (no manifest)")
    commands.add_parser("sbom", help="print a CycloneDX inventory of Cargo.lock")
    cmp_cmd = commands.add_parser("compare", help="compare two independently built release manifests")
    cmp_cmd.add_argument("--first", required=True, help="path to first build manifest JSON")
    cmp_cmd.add_argument("--second", required=True, help="path to second build manifest JSON")
    cmp_cmd.add_argument("--env-a", default="env-a", help="label for first build environment")
    cmp_cmd.add_argument("--env-b", default="env-b", help="label for second build environment")
    cmp_cmd.add_argument("--report", help="optional path to write JSON diagnostic comparison report")
    args = parser.parse_args(argv)
    try:
        if args.command == "create":
            print(deterministic_json(create(repository=args.repository)), end="")
        elif args.command == "sbom":
            print(deterministic_json(sbom()), end="")
        elif args.command == "compare":
            first = json.loads(Path(args.first).read_text())
            second = json.loads(Path(args.second).read_text())
            matched, report = compare(first, second, env_a=args.env_a, env_b=args.env_b)
            rendered = deterministic_json(report)
            if args.report:
                Path(args.report).write_text(rendered)
            print(rendered, end="")
            if not matched:
                for mismatch in report["mismatches"]:
                    print(f"mismatch: {mismatch}", file=sys.stderr)
                return 1
        else:
            problems = check(json.loads(Path(args.manifest).read_text()) if args.command == "check" else None)
            for problem in problems:
                print(problem, file=sys.stderr)
            if problems:
                return 1
            for name in ARTIFACTS:
                a = artifact(name)
                print(f"{name}: {a['bytes']}/{a['budget_bytes']} bytes sha256={a['sha256']}")
    except (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.SubprocessError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
