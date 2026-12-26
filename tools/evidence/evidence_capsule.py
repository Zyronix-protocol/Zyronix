#!/usr/bin/env python3
"""Pack and check the public verified-review exercise, without network access."""

import argparse
import base64
import binascii
import hashlib
import hmac
import json
from pathlib import Path
import re
import sys

VERSION = "zyronix-review-evidence-capsule-v1"
PATHS = (
    "docs/deployments/verified-review-testnet.json",
    "docs/deployments/verified-review-public-proofs.json",
    "services/indexer/fixtures/verified-review-testnet-events.json",
)
MAX_FILE = 4 * 1024 * 1024
MAX_CAPSULE = 17 * 1024 * 1024
ROOT = Path(__file__).resolve().parents[2]


def digest(data):
    return hashlib.sha256(data).hexdigest()


def canonical(value):
    return (json.dumps(value, sort_keys=True, separators=(",", ":"),
                       ensure_ascii=True, allow_nan=False) + "\n").encode("ascii")


def read_limited(path, limit):
    with path.open("rb") as source:
        data = source.read(limit + 1)
    if len(data) > limit:
        raise ValueError("input exceeds byte limit")
    return data


def build(root=ROOT):
    root = root.resolve()
    entries = []
    for name in PATHS:
        path = root / name
        if path.resolve() != path or not path.is_file():
            raise ValueError("expected regular public artifact: " + name)
        data = read_limited(path, MAX_FILE)
        entries.append({
            "path": name,
            "bytes": len(data),
            "sha256": digest(data),
            "content_base64": base64.b64encode(data).decode("ascii"),
        })
    result = canonical({"version": VERSION, "artifacts": entries})
    if len(result) > MAX_CAPSULE:
        raise ValueError("capsule exceeds byte limit")
    return result


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result


def verify(raw, expected_sha256):
    if len(raw) > MAX_CAPSULE:
        raise ValueError("capsule exceeds byte limit")
    if not isinstance(expected_sha256, str) or not re.fullmatch(
        r"[0-9a-f]{64}", expected_sha256
    ):
        raise ValueError("expected SHA-256 must be 64 lowercase hex characters")
    if not hmac.compare_digest(digest(raw), expected_sha256):
        raise ValueError("capsule does not match independently supplied SHA-256")
    try:
        value = json.loads(raw.decode("ascii"), object_pairs_hook=unique_object)
    except (UnicodeError, RecursionError) as error:
        raise ValueError("invalid capsule encoding or nesting") from error
    if (type(value) is not dict or set(value) != {"version", "artifacts"}
            or value["version"] != VERSION or type(value["artifacts"]) is not list
            or len(value["artifacts"]) != len(PATHS)):
        raise ValueError("unsupported capsule schema")
    summary = []
    for entry, name in zip(value["artifacts"], PATHS):
        if (type(entry) is not dict
                or set(entry) != {"path", "bytes", "sha256", "content_base64"}
                or entry["path"] != name or type(entry["bytes"]) is not int
                or not 0 <= entry["bytes"] <= MAX_FILE
                or type(entry["sha256"]) is not str
                or not re.fullmatch(r"[0-9a-f]{64}", entry["sha256"])
                or type(entry["content_base64"]) is not str):
            raise ValueError("invalid or unexpected artifact metadata")
        if len(entry["content_base64"]) > 4 * ((MAX_FILE + 2) // 3):
            raise ValueError("artifact exceeds byte limit")
        try:
            data = base64.b64decode(entry["content_base64"], validate=True)
        except (ValueError, binascii.Error) as error:
            raise ValueError("invalid artifact base64") from error
        if (len(data) != entry["bytes"]
                or base64.b64encode(data).decode("ascii") != entry["content_base64"]
                or not hmac.compare_digest(digest(data), entry["sha256"])):
            raise ValueError("artifact integrity mismatch: " + name)
        summary.append({key: entry[key] for key in ("path", "bytes", "sha256")})
    if canonical(value) != raw:
        raise ValueError("capsule is not canonically encoded")
    return {
        "version": VERSION,
        "capsule_sha256": expected_sha256,
        "status": "integrity_only",
        "authorization_checked": False,
        "proofs_verified": False,
        "ledger_verified": False,
        "artifacts": summary,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("build", help="write canonical capsule to stdout")
    check = commands.add_parser("verify", help="check a pinned capsule offline")
    check.add_argument("capsule", type=Path)
    check.add_argument("--expected-sha256", required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == "build":
            sys.stdout.buffer.write(build())
        else:
            result = verify(read_limited(args.capsule, MAX_CAPSULE),
                            args.expected_sha256)
            print(json.dumps(result, indent=2))
    except (OSError, ValueError) as error:
        print("evidence capsule: " + str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
