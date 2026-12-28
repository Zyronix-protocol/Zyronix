# Contributing to Zyronix

Zyronix is an Apache-2.0 open-source protocol. Contributions are welcome from Stellar and Rust engineers, ML researchers, cryptographers, Python/TypeScript developers, security researchers, UI designers, technical writers and operators. Small, reproducible improvements are more valuable than large unreviewed changes.

## Before you start

Read [README](README.md), [product](PRODUCT.md), [architecture](docs/architecture.md), [reference relation](docs/whitepaper.md), [privacy model](docs/privacy.md) and [security policy](SECURITY.md). Browse [issues](https://github.com/Zyronix-protocol/Zyronix/issues) and [roadmap](ROADMAP.md). Discuss protocol-breaking changes before implementation. Security vulnerabilities should be reported privately rather than as ordinary public issues.

## Development workflow

1. Fork the repository and use main as the baseline. For external contributions, create a narrowly scoped branch in your fork. Do not force-push or rewrite shared history.
2. Pick a genuine issue or propose one with behavior, affected files, acceptance criteria, security implications and a reproduction method.
3. Install the pinned toolchain and dependencies from README. Read [usage](docs/usage.md) for a no-wallet proof smoke test.
4. Implement the smallest complete vertical slice. Keep interfaces consistent across SDKs, contracts, CLI and docs.
5. Add positive, negative and boundary tests. Record actual commands and output. Never mark tests passed without executing them.
6. Run relevant suites, format code, and inspect the diff for accidental secrets or large generated artifacts.
7. Submit a PR against main with a concise technical explanation, linked issue, tests, migration implications and limitations.
8. Address review comments. Maintainers integrate passing, reviewed changes according to repository permissions and required checks.

## Issue triage and ownership

Use the [active backlog](https://github.com/Zyronix-protocol/Zyronix/issues?q=is%3Aissue%20is%3Aopen). Read issue comments, related changes and dependencies before starting. Comment with the scope and test plan; do not claim an issue exclusively without maintainer agreement. Maintainers use enhancement, bug, documentation, accessibility and help wanted labels according to the work; help wanted is not a skill-level guarantee. Reserve good first issue for genuinely bounded, low-risk starter work. New issues need concrete behavior, relevant files, dependencies, measurable acceptance criteria and security/privacy considerations. Avoid duplicates, fake contribution metrics and public disclosure of vulnerabilities.

Issues carry one `difficulty:` label and at least one `area:` label where they apply. Start with #67, #68 or #69 if you are new. Advanced issues change protocol, circuit or authorization semantics and need specialist review. See the linked tracks in [README.md](README.md#find-your-contribution-track).

## Choose a contribution track

| Track | Starting points | Evidence expected |
| --- | --- | --- |
| Stellar / Rust | contracts/zyronix, experiments/bls12-381, crates/sdk | Auth, malformed inputs, replay, cross-contract policy tests, actual WASM build |
| ZK / cryptography | crates/prover, experiments/bls12-381/prover, tools/verify, tools/provenance | Exact relation, field bounds, canonical vectors, independent verification, setup assumptions |
| ML | tools/ml, examples/ml | Determinism, holdout separation, integer-domain constraints, diagnostic-versus-proven distinction |
| Python and API | sdk/python, services/indexer, scripts | Input validation, rollback, continuity, bounded pagination, errors |
| TypeScript | sdk/typescript, cli, explorer | Wire compatibility, unsigned transaction correctness, simulation errors, explicit subject |
| Product and design | apps/website, assets/brand | Approved palette, accessibility, accurate reference scope, responsive layout |
| Documentation | docs | Reproducible commands, grounded technical facts, correct links, limitations |
| DevSecOps | .github/workflows | Least privilege, real tests, pinned dependencies, no secrets exposed |

## Required tests

For deployment or release changes, start with the
[experimental deployment runbook](docs/deployment-testnet.md) and
[V8.6 evidence report](docs/release-v8.6-report.md). Exercise all four
environment stages and the restore drill. A release-WASM change must pass
the two independent CI builds, hash comparison, provenance negative tests
and protected-branch signing gate. Report a mismatched hash with the affected
artifact, byte difference and build paths; do not normalize a binary after
building to make it match. Do not put a SQLite database on an ephemeral
serverless filesystem or silently substitute a new database engine.

Use the complete test matrix in [README](README.md). For ML changes run the Python ML suite and the fresh Rust proof smoke script. For Groth16 changes run the Rust workspace tests, independent verifier suite and fresh proof pipeline. For manifest changes run the provenance suite and the smoke script. For storage operations run receipt-derived XDR and TTL tests. For explorer changes run TypeScript and verdict tests and build the combined site.

Test the exact network/protocol context for contract changes. A local host test is not evidence of live Testnet deployment. A changed public score or nonce must never pass just because the proof deserializes.

## Core V2 test workflow

The BLS experiment is a separate Cargo workspace. From `experiments/bls12-381`, run the pinned CI commands relevant to your change, including `cargo test --locked -p zyronix-bls-prover`, `cargo test --locked --test certification`, `cargo test --locked --test challenge`, `cargo test --locked --test policy_gate`, `cargo build --locked --release --target wasm32v1-none --lib`, and the independent verifier smoke pipeline in its README. Use the exact commands in `.github/workflows/ci.yml` for release-WASM tests. Do not remove v1 tests or Mainnet restrictions. For live deployments use the [Testnet reproduction guide](docs/bls-testnet.md); explicit Testnet writes must use a fresh test signer or an authorized test account. Local host results and simulations are not live receipts.

## Cryptographic change checklist

- Specify the mathematical relation, private witness, public input order, field arithmetic, commitment domains and maximum ranges.
- Show constraints enforce comparisons and arithmetic without modular wraparound.
- Demonstrate that changing each relevant public input invalidates proof verification.
- Validate canonical base/scalar fields, curve points, subgroup membership and identity handling.
- Record setup and verification-key provenance. Never substitute a Boolean, mock proof or backend signature for genuine cryptographic verification.
- Consider circuit/contract/network/subject binding and replay. Preserve or explicitly migrate previous profiles.
- Measure real constraints and verification resources. Avoid introducing a proving framework solely for novelty.
- Treat the reference setup as unreviewed. A self-consistent manifest is not an MPC transcript verification.

## Privacy and security

Use synthetic examples. Keep private model files, benchmark data, witness files, salts, local keys, signing secrets and sensitive logs outside Git. Create private artifacts outside the working tree with restrictive permissions. Never paste secret values into issue or PR descriptions, screenshots, Testnet receipts or CI logs. Public verification keys and proofs may be shared if the public statement is appropriate to disclose.

Report vulnerabilities using [SECURITY.md](SECURITY.md). Do not test against an unauthorized deployment or account.

## Commit and PR quality

Use scoped conventional messages such as feat(prover), fix(contract), test(verify), docs(usage). Include a clear reason for the change; avoid meaningless commits, duplicated issues and formatting unrelated code. The PR template requests the actual tests, scope, trust impact and compatibility. For significant decisions, document an architecture decision and link it to the issue.

## Pull request acceptance

- Link the issue using `Refs #N` unless all acceptance criteria are demonstrably met; only then use `Closes #N`.
- Provide implementation summary, exact source revision, commands and results, negative tests, user-facing changes, privacy/security and migration effects, and remaining limitations.
- Keep scoped branches and preserve history. New protocol relations need versioned ABI/wire semantics, independent verification and resource evidence. Never equate supplied-key proof validity with trusted certification.
- UI/backend changes need loading, empty, error, authorization and accessibility tests; test against real artifacts and distinguish mocks from network evidence.
- Do not merge failing required checks or bypass repository protections. Specialist review is expected for security-critical changes; passing CI is not an audit.

## Review and governance

A passing CI run is necessary evidence but not an independent security audit. Maintainers should request specialist review for circuit, verifier, authorization, trusted-setup and upgrade changes. See [governance](GOVERNANCE.md). Contributions must respect the Apache-2.0 licence, the [code of conduct](CODE_OF_CONDUCT.md), and upstream licence notices.
