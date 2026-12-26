# Atlas16 — experimental hidden-score evaluation

Atlas16 is a separate experimental Groth16 relation. It evaluates sixteen ordered private binary classification rows and proves that at least a public minimum number are correct. It does not reveal the exact correct count. It is **not** compatible with the existing v1 certificate semantics and must not be registered as a v1 profile. No contract for this BN254 relation is deployed. A separate BLS12-381 version is used by the experimental [Core V2](core-v2-integration.md) issuer on Testnet.

## Statement

Private: two unsigned 8-bit weights, bias, threshold, sixteen ordered rows with two unsigned 8-bit features and Boolean labels, and two independent BN254 scalar salts.

Public inputs in order: model commitment, benchmark commitment, context, minimum_correct, evidence. The public minimum is an integer from 1 through 16. The same Poseidon configuration as the reference implementation uses different domain tags 11 (model), 12 (benchmark), 13 (evidence). Model packing is four little-endian bytes. The dataset is packed into two ordered chunks of eight rows each, 24 bytes per field element, preventing the ambiguity of reducing a 48-byte concatenation modulo Fr. Domain 12 absorbs both chunks and the benchmark salt. Domain 13 binds context and both salts.

The classifier comparison is the same bounded unsigned relation as v1. Let C be the sum of sixteen Boolean correct flags and M the public minimum. Four Boolean bits reconstruct M-1, so M is in [1,16]. Five Boolean bits reconstruct C+16-M, which is in [0,31]. The high bit is constrained to one, which is equivalent to C >= M. C is not a public output.

## Reproduce

    cargo build --locked -p zyronix-prover
    python3 -m venv .venv-verify
    .venv-verify/bin/python -m pip install -r tools/verify/requirements.txt
    ZYRONIX_VERIFY_PYTHON="$PWD/.venv-verify/bin/python" bash scripts/atlas-proof-smoke.sh target/debug/zyronix-prover

Or use a private temporary directory and the following commands:

    umask 077
    work=$(mktemp -d)
    python3 tools/ml/prepare.py prepare-atlas examples/ml/model.json examples/ml/atlas16.csv "$work/witness.secret"
    target/debug/zyronix-prover atlas-setup "$work/key.secret" > "$work/vk.json"
    target/debug/zyronix-prover atlas-commitments "$work/witness.secret"
    target/debug/zyronix-prover atlas-prove "$work/key.secret" "$work/witness.secret" "$(printf '%064d' 1)" 12 > "$work/evaluation.json"
    .venv-verify/bin/python tools/verify/verify.py --relation atlas16-threshold "$work/vk.json" "$work/evaluation.json"
    target/debug/zyronix-prover atlas-describe

The scalar context 1 is offline only. The verifier explicitly selects the relation and checks the supplied key. The prover checks key query dimensions to reject accidental cross-relation use; this is not key provenance authentication. The existing reference setup manifest describes the v1 relation, not Atlas.

## Measurements

| Metric | Reference v1 | Atlas16 |
| --- | ---: | ---: |
| Benchmark rows | 4 | 16 |
| R1CS constraints | 1,636 | 2,127 |
| Private witness variables | 1,630 | 2,107 |
| Public inputs | 5 | 5 |
| Proof point bytes | 256 | 256 |
| Score disclosure | Exact count | Minimum bound only |

These are measured setup-mode constraint counts and wire-format sizes, not production throughput estimates. On-chain certification costs for this BN254 relation have not been measured; its native pairing is exercised by a host interoperability test. Versioned Atlas profiles and certificates exist only in Core V2, for the separate BLS12-381 relation. One such certification on Testnet simulated 68,896,349 instructions and was charged 369,299 stroops (`certify_first` in the [receipt](deployments/delegation-testnet.json)). That is a single synthetic run, not a cost forecast.

## Security and next integration

Use a new reviewed circuit/profile version and a domain-bound on-chain context. Keep an explicit metric tag and benchmark size in policy semantics, and ensure v1 certificates cannot accept Atlas threshold claims. A threshold proof leaks the bound and success; repeated threshold queries may reveal more, including the exact score. Benchmark provenance, salts, setup, key admission and independent circuit review remain required. No Mainnet or production trust claims are made.

See [scaling](scaling.md), [privacy](privacy.md) and [reference whitepaper](whitepaper.md).
