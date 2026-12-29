# Zyronix Protocol — product specification

**Private Intelligence. Public Proof.** Zyronix is developer infrastructure for cryptographically verifiable AI evaluation and programmable trust on Stellar. This specification separates the implemented reference product from target capabilities.

For an externally accessible experimental pilot, use the [bounded Testnet review
guide](docs/pilot-testnet.md). The [deployment runbook](docs/deployment-testnet.md)
separates the public static browser workspace from the durable Nexus and indexer
services. The existing website does not make local Nexus organizations, projects,
model records and evaluations a single hosted application journey.
The [V8.6 synthetic Testnet receipt](docs/deployments/v86-testnet.json) records
a fresh Atlas16 proof, certificate, pinned consumer action and revocation.
Its development key and setup are not reviewed production trust anchors.

Experimental local extensions now include [bounded inference](docs/horizon-inference.md),
[application authentication and tenant resources](docs/nexus.md), and
[Python review delegation](docs/delegation-python.md). They have separate trust
boundaries and do not establish production readiness or general model support.

## Product opportunity

AI performance claims are often unauditable because model parameters and benchmark datasets are private. A signature on a reported score proves who signed it, not that the score was computed correctly. Conversely, publishing everything can compromise intellectual property and data privacy. A proof of a committed evaluation relation can reduce this gap while preserving the necessary distinction between mathematical correctness and data governance.

Zyronix makes Stellar the shared verification and policy layer. It does not run expensive model inference on-chain. Off-chain tools prepare the data and generate proofs; Soroban verifies proof statements, records certificates and enforces authorization conditions.

## Product direction: from infrastructure to usable verification

The primary user journey is **evaluate → prove → certify → verify → consume**. A new
developer should choose an outcome first; the specific circuit, admission profile,
contract address and key remain explicit where a trust or signing decision needs them.
This is not an unrestricted AI hosting or model-certification platform.

Four product surfaces serve different needs:

| Surface | User job | Entry point |
| --- | --- | --- |
| Public website | Understand supported claims, Stellar/Soroban roles, privacy limits and maturity | Home, How it works, Stellar, Soroban, Solutions, Privacy |
| Application workspace | Generate local proofs, verify certificates, inspect identity and connect a relying application | Dashboard, Proof Studio, Verify, Passports, Connect |
| Public explorer | Independently inspect available live and historical evidence | Explorer and Network evidence |
| Developer portal | Reproduce, integrate and operate repository capabilities | Quickstart, SDKs, CLI, MCP, Connect and docs |

The public website routes share the original Zyronix reference visual direction and a common responsive style system. The Network evidence page separates recorded receipt data from current RPC observations. This is a static public surface; it does not turn local Nexus into a hosted application service.

Registry and history expose public evidence. Core V2, challenge and artifact tooling
remain available under Protocol tools; the workspace does not treat each experiment as
a standalone product. Wallet access and privacy controls remain separate preferences.
Existing routes and trust boundaries are preserved.

The next product milestone is a guided evaluation-to-certificate journey: a scoped
project, supported relation and benchmark selection, local witness preparation and
proof, explicit certification review, and verification of the resulting certificate.
The local [Nexus workspace](docs/nexus.md) stores projects, model and benchmark
versions, and evaluation drafts. Operators need a persistent host for external
access. A draft records selected inputs. Certification requires a separate proof
and an authorized ledger transaction.

## User personas and jobs

| Persona | Need | Successful outcome |
| --- | --- | --- |
| Model developer | Evaluate a private model against agreed data | Reproduce commitments and a valid proof without leaking weights |
| Benchmark curator | Establish a meaningful test set | Register independently governed, versioned dataset commitments |
| Protocol administrator | Admit reviewed verification keys and manage risk | Authorize a precise profile, disable unsafe profiles, revoke certificates |
| Stellar integrator | Use AI capability as a contract requirement | Fail closed unless a trusted on-chain policy passes for the intended subject |
| Security researcher | Test soundness and wire compatibility | Reproduce proof vectors and negative cases independently |
| Operator | Keep the verifier and records available | Inspect storage lifetimes and recover without destroying history |
| Explorer user | Understand a certificate | View chain-derived state, scope, provenance and errors without signing |
| Agent developer (experimental) | Establish capabilities to other software | Prove exact identity and capability bindings, not self-reported credentials |

## Implemented journeys

### Local ML evaluation

1. Prepare a public or private CSV with unsigned integer features and labels.
2. Train a restricted classifier or import its exact integer parameters.
3. Select four independently governed benchmark rows.
4. Create a private witness with independent random salts.
5. Generate commitments and a development proof.
6. Verify it in Arkworks and optionally the independent Python verifier.
7. Inspect the exact public statement and circuit provenance.

### On-chain certification

1. Register model and benchmark commitments using owner authorization.
2. Administrator and both owners approve the profile and key.
3. Subject obtains the contract's context for a fresh nonce.
4. Prover generates the proof; subject authorizes certification.
5. The contract verifies the statement and issues an address-bound record.
6. Consumer checks the expected subject against a pinned verifier and policy.

### Operator and consumer

An operator indexes public certification/revocation events, reports continuity gaps, and checks storage TTLs. A consumer must not use indexed history as an authorization oracle. Current validity is evaluated by the trusted verifier. The explorer displays errors instead of substituting example data for live state.

## Functional requirements and acceptance criteria

| ID | Requirement | Acceptance evidence |
| --- | --- | --- |
| ML-01 | Strict bounded input and secure private witness creation | Validation, permission and non-overwrite tests |
| ZK-01 | Exact, documented relation and canonical public inputs | R1CS export, native proof and wrong-input rejection |
| ZK-02 | Independent verification | Separate library checks actual proof, rejects malformed/non-subgroup points |
| ZK-03 | Key and circuit artifact integrity | Manifest verification, altered digest tests; ceremony still required |
| ST-01 | Native Soroban verification | Successful proof-backed Testnet certificate and negative simulation |
| ST-02 | Composable policy | Separate downstream contract reads correct subject; wrong subject denied |
| ST-03 | State lifecycle | TTL inspection implemented; archive and restore recorded on disposable local networks for the [BN254 reference](docs/deployments/local-archival-p30.json), [Core V2 challenges](docs/deployments/local-bls-challenge-archival-p30.json) and [passports and delegation](docs/deployments/local-delegation-archival-p30.json); Testnet restore outstanding ([#87](https://github.com/Zyronix-protocol/Zyronix/issues/87)) |
| OP-01 | Durable history | Restart, duplicate, gap/reset tests and actual event retrieval |
| DX-01 | Reproducible usage | CLI, SDK examples, fresh smoke pipeline and documented errors |
| DX-02 | Application and AI agent integration | Experimental [Zyronix Connect](docs/connect/README.md): read-only MCP server, structured decisions, reference application and [conformance suite](docs/connect/conformance.md). Uncertain results never allow an operation; no external integration recorded yet |
| UI-01 | Honest explorer and accessible site | Current source checks, explicit subject, error states; [automated Chromium checks](docs/studio-browser-coverage.md) with a synthetic wallet; real wallet extension unconfirmed |
| GOV-01 | Recoverable administration and immutable policy versions | BN254 reference: administrator handover and immutable policy versions implemented, with [authorization and migration tests](contracts/zyronix/src/governance/tests.rs) and a [Testnet receipt](docs/deployments/governance-testnet.json). Core V2: immutable policies and a fixed administrator address, with signer replacement shown in a [Testnet drill](docs/multisig-admin.md); administrator transfer is a target ([#76](https://github.com/Zyronix-protocol/Zyronix/issues/76)) |
| PRIV-01 | Hidden-score and selective disclosure profiles | Hidden-score thresholds implemented: [Atlas16](docs/atlas.md), with a [Core V2 Testnet receipt](docs/deployments/bls-testnet.json), and off-chain [Veil16 metrics](docs/veil-metrics.md). Selective disclosure and leakage analysis ([#83](https://github.com/Zyronix-protocol/Zyronix/issues/83)) are targets |
| AI-01 | Larger bounded models and additional metrics | Partial: sixteen-row [Atlas16](docs/atlas.md), off-chain [Veil16 metrics](docs/veil-metrics.md) and bounded [Horizon2 inference](docs/horizon-inference.md). Larger models are a target and need measured constraints, independent vectors and native verification |
| AG-01 | Agent capability passport | Experimental [Passport V1](docs/agent-passports-v1.md) binds identity, model and benchmark, with a [signed Testnet receipt](docs/deployments/agent-passport-testnet.json). It does not prove ongoing execution; independent review outstanding |

See [development status](docs/DEVELOPMENT_STATUS.md) for actual evidence rather than treating requirements as completed work.

## Non-functional requirements

- Security: reject unauthorized writes, malformed encodings, invalid proofs and mismatched subjects. Never commit witnesses or signing keys.
- Privacy: specify what is public and private; no claims of anonymity or two-party privacy from the reference prover.
- Compatibility: version public inputs, wire encodings, profile semantics and policies; protect old deployments from unreviewed breaking changes.
- Performance: measure constraint counts, proving time, memory, WASM size and real transaction resources; benchmark before selecting larger circuits.
- Reliability: preserve event identity and checkpoints, expose history gaps, handle Testnet resets and fail closed during archive/restore errors.
- Accessibility: clear contrast, keyboard focus, readable failure states and no fabricated network activity.
- Maintainability: small independently testable components, reproducible dependency pins, documented release changes and reviewable contributions.

## Product boundaries

The current product supports a four-row binary reference circuit and an isolated BLS12-381 Core V2 Atlas16 threshold relation with actual Testnet certification, a separate policy consumer and a signed Testnet challenge lifecycle (as well as local-host tests). Passport and scoped review delegation contracts have native and release-WASM tests, with signed passport Testnet evidence. Horizon2 proves a separately versioned bounded inference locally, with a [signed Testnet receipt lifecycle](docs/horizon-testnet.md). Nexus implements local key-possession authentication, tenant isolation and versioned agent metadata. Broader runtime workloads and reviewed application deployment remain targets. See [Core V2 evidence](docs/core-v2-integration.md). It does not prove arbitrary neural networks, LLM responses, medical or financial validity, fairness, live agent execution, two-party privacy or truthful source data. No wallet, token, swap, escrow or payment product is planned. Generalized ML and agent capabilities must be earned through reviewed circuits and integrations.

## Success metrics

Measure reproducible successful/negative proofs, independent verification agreement, actual Soroban resources, fresh-environment quickstarts, event-index continuity, operational recovery and real external integrations. Treat user adoption and community participation as measured values, not fabricated marketing claims.

## Release gates

A reference release needs passing test suites, verified deployment evidence, accurate specifications, known limitations, and reviewable contribution instructions. A production release additionally requires independent circuit and verifier review, trusted-setup verification, profile governance, secure administration, storage recovery, monitoring and a documented incident response process.

## Experimental Atlas extension

Atlas16 is a working local sixteen-row threshold-proof relation with independent verification. Its exact count is private and its public threshold has different semantics from v1 score. It cannot be admitted into v1 certification. A separate BLS12-381 version has experimental versioned profiles and policies in [Core V2](docs/core-v2-integration.md); independent review of them is still required. See [Atlas16 specification](docs/atlas.md).
