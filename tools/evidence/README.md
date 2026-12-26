# Portable verified-review evidence capsule

This dependency-free Python 3 tool packages the three already-public artifacts
from the [signed Testnet review exercise](../../docs/verified-review-testnet.md):
the receipt, nine public proofs, and event capture. It preserves the original
bytes rather than transforming the proof or event schemas. It does not read
private witnesses, user uploads, wallets or arbitrary source paths.

## Build and check

From the repository root:

```sh
python3 tools/evidence/evidence_capsule.py build > review-capsule.json
sha256sum review-capsule.json
python3 tools/evidence/evidence_capsule.py verify review-capsule.json \
  --expected-sha256 8664aa59d149e29fa107f11c8af4810034dd0a38d56687eef729f8ea4b5630ba
python3 -m unittest discover -s tools/evidence -v
```

The digest above is for the [public artifacts at commit
12fab1b](https://github.com/Zyronix-protocol/Zyronix/tree/12fab1bdce58b454ab5b25d09bd825b300b65e55).
The capsule is 124,074 bytes. Obtain the expected digest independently from a
trusted, authenticated publication or a pinned checkout; a digest supplied
alongside an untrusted capsule is **not** an authenticity guarantee. Never
automatically trust a digest computed from the received file.

## Format and limits

Version `zyronix-review-evidence-capsule-v1` is canonical ASCII JSON with
sorted object keys, compact separators, and exactly one trailing LF. The
artifact array contains the three fixed repository-relative names in declared
order; each entry has a byte count, lowercase SHA-256, and canonical base64
of the original bytes. There is no timestamp or environmental metadata.
The entire file is pinned by an external SHA-256, not a self-reported checksum.
Each artifact is limited to 4 MiB and the capsule to 17 MiB. Verification
rejects duplicates, extra fields, reordered/missing paths, malformed base64,
size mismatches, unsupported versions, and a mismatched external digest.
No artifact is extracted or written by the verifier.

## Trust boundary

A successful check reports `integrity_only`, with
`authorization_checked`, `proofs_verified` and `ledger_verified` all false.
It proves only consistency with the independently obtained digest and the
capsule's byte-level schema. It does not prove consensus, proof correctness,
issuer trust, setup integrity, deployment identity or current authorization.
The historical profiles were disabled; never use them to authorize an action.

For mathematical proof checks, receipt reconstruction, and optional retained
ledger history checks, use the separate commands under
[Check the evidence](../../docs/verified-review-testnet.md#check-the-evidence).
This package does not replace them or the live policy gate.
