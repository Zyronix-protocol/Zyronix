# Changelog

## Unreleased — V10 evaluation workflow

- Download an Atlas16 transaction recovery file before signing and resume confirmation on another device with independently supplied issuer details.
- Generate Atlas16 proofs in the Nexus browser workspace, check them against saved commitments and continue to Freighter certification without reselecting the vector.

- Added Freighter SEP-53 sign-in and live Testnet policy and issuance checks on saved Nexus certificates.

- Removed historical simulation accounts from live BN254 forms. Edits and privacy clearing invalidate previous certificate and registry results.
- Added Atlas16 wallet certification, automatic Testnet submission and confirmation, and transaction-hash recovery to saved Nexus evaluations.
- Removed sample actions and preset identities from Studio, Connect and delegation. Dashboard status now comes from Testnet RPC. Historical proof tools are grouped separately.

- Nexus can fill the certificate form from a public Atlas16 Testnet runner receipt. It compares the saved metric and evidence locally and sends only the reviewed identifiers after explicit save.

- Added an independent Core V2 certificate-reference checker that matches the original vector, admitted profile/key, contract-derived context, native pairing, certificate and current Testnet policy against independently supplied pins. Direct certification transactions are matched to the exact Soroban call, result and issuance ledger when history is available.

- Added durable Nexus public proof and Atlas16 certificate references, strict SDK encoding and commitment checks, tenant-scoped migration 006, audit events, workspace evidence export and lifecycle tests. References do not establish mathematical validity, on-chain issuance or authorization.

- Added project-scoped live Nexus record counts and Atlas16 draft comparison export and local Core V2 public-vector inspection. These checks establish no on-chain authority.

## Unreleased — V9 public product surfaces

- Fixed Testnet evidence retries after an invalid address and cleared stale policy results on subject edits. Historical transaction lookup failures now have their own message.

- Added authenticated Nexus membership management, owner audit history and SQLite migration 005 for project evaluation drafts. Drafts pin the selected model and benchmark versions and reject stale, archived or duplicate inputs.


- Added public Stellar, Soroban, privacy/security, network evidence and developer pages, and expanded the homepage around the register → evaluate → prove → certify → verify → integrate lifecycle.
- Added a read-only Testnet evidence page with independently configured issuer and executable hash pins, current policy reads, fail-closed unavailable-state messaging and separate recorded transaction checks. It does not create authorization or submit transactions.
- Preserved the existing workspace proof, verification, wallet and contract workflows. Documented the remaining hosted Nexus, durable resource, setup review and external adoption gaps in [the V9 implementation matrix](docs/development/V9-AUDIT.md).


## Unreleased — experimental Testnet release engineering

- Recorded a fresh synthetic Atlas16 certification, pinned gate acceptance,
  revocation and independent Testnet readback in the [V8.6 receipt](docs/deployments/v86-testnet.json).
  An earlier interrupted run left a separate unrevoked synthetic certificate;
  the runner now attempts and confirms cleanup while its disposable signer is
  available. Restored one archived gate code footprint to enable the exercise.
- Documented static site, persistent Nexus and indexer deployment topology,
  operational recovery, environment separation and a bounded developer pilot.
- Added validated Nexus launch settings for local, test, preview and public
  Testnet stages with HTTPS and private persistent-path checks.
- Corrected independent release builds to remap both isolated Cargo registry
  homes to one deterministic source path. The
  [post-change independent rebuild, negative tests and signed-provenance verification](https://github.com/Zyronix-protocol/Zyronix/actions/runs/52271309423)
  passed on commit `82af27a`; independent security and release signer review
  remain open.

## Studio authoring and live passport handoff

- Added on-device [model and benchmark authoring](docs/challenges-v2.md#author-a-model-and-benchmark)
  to the challenges view. It creates Atlas16-BLS12-381 commitments with random
  salts, saves a private witness file and fills the round forms. It makes no
  network request. No contract, circuit or wire format changed.
- Added an opt-in [Testnet exercise](docs/passport-handoff.md#automated-testnet-exercise)
  of the three-party passport handoff through the built site, with a separate
  browser context for each signer, and its [receipt](docs/deployments/passport-handoff-testnet.json).
  Real Freighter consent remains unverified.

## Product navigation and workspace transition

- Reorganized the public homepage around supported user journeys and historical
  evidence, with a distinct dashboard entry and grouped workspace navigation.
  Preserved all fourteen routes, signing controls and experimental boundaries.
  Documented the guided evaluation-to-certificate product direction in
  [PRODUCT.md](PRODUCT.md). Persistent project management remains a target.

## Zyronix Connect

- Added [Zyronix Connect](docs/connect/README.md), a read-only integration layer
  over the existing clients: structured `allowed`, `denied` and `indeterminate`
  decisions, a [Model Context Protocol server](docs/connect/mcp-tools.md) with
  twelve read-only tools, a [starter](docs/connect/quickstart.md), a
  [reference review gate](docs/connect/review-gate.md) and a
  [conformance suite](docs/connect/conformance.md). The workspace has a new
  `/#connect` view.
- Added pinned dependencies `@modelcontextprotocol/server` 2.5.0 and `zod`
  4.6.7. No contract, circuit or wire format changed. The layer is experimental,
  limited to Testnet and not independently reviewed.

## Portable public review evidence capsule

- Added a dependency-free [evidence capsule](tools/evidence/README.md) for the
  signed Testnet review receipt, public proofs and event capture. The canonical
  bundle is reproducible and checked against an independently pinned SHA-256.
  Integrity is not proof verification, ledger verification or live authorization.

## Documentation status corrections

- Corrected statements that described finished work as outstanding, linked each
  to its evidence, and separated the BN254 reference from Core V2 in the
  [threat table](docs/privacy.md#threats-and-mitigations). Independent review,
  real wallet extension use and a Testnet restore remain open.

## Testnet renewal of the delegation deployment

- Extended all 22 recorded delegation entries on Testnet in three confirmed
  transactions, with every value unchanged. See
  [storage maintenance](docs/storage-maintenance.md#recorded-testnet-renewal-of-the-delegation-deployment).
  Restoring archived Testnet records remains open in #87.

## Multi-signature administrator drill

- Added a [recovery drill](docs/multisig-admin.md) for a Core V2 issuer
  administered by a 2-of-3 classic account: admission, signer replacement,
  emergency revocation and disablement, and the unrecoverable cases. An offline
  checker verifies its receipt. Recorded on a disposable local chain and then
  on [Testnet](docs/deployments/multisig-admin-testnet.json). No contract changed.

## Circuit fingerprints for Core V2 provenance

- The BLS prover now reports a digest of each circuit's constraint matrices.
  The [provenance verifier](docs/core-v2-provenance.md#circuit-fingerprint-what-it-is-and-is-not)
  pins all six and rejects a changed circuit even when its counts are equal.
  The manifest and setup transcript formats are now v2. No v1 manifest was published.

## Agent passport wrong-issuer coverage

- Added native and release-WASM contract tests showing that a registry pinned to
  a second issuer with the same profile and policy denies a certificate from the
  first, and that review consumers cannot be deployed with mixed pins. No
  contract behaviour or ABI changed.
- Corrected the passport and delegation documents to record the local archival
  drill and its limits. A Testnet restore and independent review remain open.

## Challenge authoring in Studio

- Added the `/#challenges` view to inspect a Core V2 round and to create,
  commit, reveal, submit, finish or cancel against an issuer and WASM hash the
  user pins. It simulates and shows an unsigned envelope; Freighter signing
  needs a second confirmation. Experimental and Stellar Testnet only, for
  source-account authorization. See
  [challenges](docs/challenges-v2.md#studio).

## Signed bounded inference and independent commitment checks

- Added [`horizon4-signed-bls12-381-inference-v1`](docs/horizon-signed.md): a
  four-feature classifier with signed 8-bit weights and features. Proofs,
  verification and one-use decisions run off-chain. Horizon2 is unchanged.
- Added a separate Poseidon implementation in Python. It reproduces the
  Poseidon authors' published vector and recomputes the commitments and
  evidence of fresh Atlas16, Veil16 and Horizon proofs in CI.
- Added tests that Atlas16 and Veil16 reject forged private counts and public
  minimums that wrap in the field.

## Transaction results in the history index

- When `getEvents` omits the call success flag, index sync now looks up the
  exact transaction, within a per-sync bound, and stores the result. Traces
  state whether success came from an event flag or a transaction lookup.
  Missing, failed, mismatched or conflicting results withhold acceptance.
  See [review history](docs/review-history.md#where-call-success-comes-from).
- The composite review example now shows its historical acceptance from
  captured Testnet transaction statuses. Current authorization stays unknown.

## Core V2 command line

- Added [`zyronix core-v2`](docs/core-v2-cli.md) for pinned registry and
  challenge reads and unsigned transaction preparation. Proofs are compared
  with the admitted profile, and record IDs are derived locally.
- Added [shared wire vectors](docs/bls-sdk.md#shared-wire-vectors) for the Rust,
  TypeScript and Python clients, and `assert_issuer` in Python.

## Core V2 Rust client

- Added an opt-in `v2` feature to `zyronix-sdk` with a typed registry and
  challenge client and a [fail-closed policy check](docs/bls-sdk.md#rust-contracts).
  The v1 interface and its WASM hash are unchanged.

## Core V2 and Horizon administrator authorization tests

- Added exact-authorization tests for registry and Horizon admission,
  disablement, constructors, certificate revocation and policy publication,
  plus denial after disablement. No contract behaviour or ABI changed.
- The tests record that disabling a profile does not ban its key.

## Signed composite review on Testnet

- Published a [signed verified review](docs/verified-review-testnet.md): one
  atomic acceptance, one failed transaction with full rollback, 13 simulated
  denials, nine public proofs and the event capture.
- Added a pinned TypeScript review client, the opt-in Testnet runner, offline
  and read-only RPC evidence checks, and an independent Python proof check.
- Added the composite capture to the review explorer. Acceptance is shown as
  unconfirmed because RPC omitted the call success flag.

## Studio browser workflow and accessibility checks

- Added Chromium checks for real WASM proving from witness files, rejected
  proofs, synthetic wallet rejection, changed envelopes, network switches, RPC
  failures, privacy clearing, keyboard use, focus, labels, contrast and reflow.
  See [coverage and limits](docs/studio-browser-coverage.md). The real
  Freighter extension is not exercised.
- Fixed keyboard focus falling back to the page body when Proof Studio,
  Account, Dashboard or History disabled the active button.

## Core V2 provenance manifest and reviewer attestations

- Added `tools/provenance/corev2.py`: a versioned BLS12-381 manifest and setup
  transcript format with strict canonical encoding, recomputation from real
  artifacts, and a caller-supplied threshold policy for Ed25519 attestations.
- [Documented](docs/core-v2-provenance.md) off-chain versus on-chain checks, the
  design for multisignature administration and disablement, and the blocked
  production gate. No ceremony or independent review has taken place, and no
  contract changed.

## Signed Horizon lifecycle and operational storage recovery

- Added [public proof replay](docs/horizon-testnet.md#verify-the-historical-proofs)
  for six signed records and an optional read-only RPC check for all 11
  transactions. Python verifies the proofs independently in CI.
- Published the [Testnet inference receipt](docs/horizon-testnet.md), CLI,
  offline verification and indexed event replay. Bounded retry handling
  covers temporary read failures and preflight congestion.
- Added a [local network archival drill](docs/archival-recovery.md), signed
  restoration evidence, state continuity checks and a post-restore control.
- Added independent historical inference and delegation examples, plus a
  reproducible [multi-contract index benchmark](docs/review-history.md).

## Atomic review and Horizon developer tools

- Added a separate Testnet consumer that spends a positive Horizon receipt
  and a live delegation in one invocation. The regression checks that a
  failed second call rolls back the first and permits a valid retry.
- Added a pinned TypeScript client, two cross-language proof vectors,
  an opt-in signed Testnet exercise and an offline receipt checker.

## Passport signing and review history

- Added a versioned, three-role Testnet issuance handoff. Studio checks each
  authorization, simulates the assembled request and asks for explicit
  source approval. See [how to review signatures](docs/passport-handoff.md).
- Added a bounded, cross-contract [review timeline](docs/review-history.md)
  with explicit links, missing-evidence reporting and a signed historical example.

## Experimental inference receipts and passport workspace

- Added a separately built Horizon2 Soroban verifier interface with pinned
  relation admission, request-bound proof verification, one-use receipts and
  profile-age checks. Native, release WASM and independent Python verification
  passed locally; signed Testnet verification remains open.
- Added a multi-contract index coordinator over isolated existing databases,
  with trusted configuration, independent checkpoints, lag and gap status,
  merged bounded event queries and a read-only loopback API.
- Added local snapshot coverage for passport and review-delegation denial state
  after archival, without claiming a network restoration transaction.
- Added pinned Testnet passport inspection, unsigned three-authorizer issuance
  preparation and reviewed single-signer revocation in Studio. Browser checks
  use synthetic RPC responses; no new wallet extension signature is claimed.

## Delegation event discovery

- Added strict parsing for grant issuance, grant withdrawal and review
  submission events, with schema 3 migration, bounded history filters and
  read-only grant timelines. Replayed eight retained Testnet events and
  preserved the historical versus current authorization boundary.

## Signed Testnet review delegation

At [d3ddde7](https://github.com/Zyronix-protocol/Zyronix/commit/d3ddde7783ac43a50a5ae822207ddb5e249b992c)
five disposable accounts completed 26 transactions and 17 negative simulations
on protocol 30. The [review submission](https://stellar.expert/explorer/testnet/tx/28d001c5b3b65c072a02abf4044d4b3d162f227d663a061367bc79344fb8007e)
consumed one grant at ledger 6,335,915 and cost 194,683 stroops.
The delegation WASM measured 21,048 bytes. All three public Atlas16 proofs
passed independent Python verification against the supplied key.
The run ended with a disabled profile. Use the historical example in Studio
at `/#delegation` for inspection only. Use fresh active credentials for writes.
See the [public receipt](docs/deployments/delegation-testnet.json) and
[reproduction instructions](docs/delegation-v1.md#reproduce-the-signed-testnet-exercise).
The runner signed the live transactions. Browser checks used synthetic wallet
flows and live historical reads via a local RPC relay. Freighter signing with
a real extension, archival recovery and independent review remain open.


## Unreleased — experimental development

- Added account-wide Nexus application session revocation with CSRF and
  tenant-isolation HTTP tests. Improved Agent Studio keyboard focus and browser
  regression coverage for dynamic updates and error handling.
- Reconciled the capability matrix, roadmap and engineering checkpoint with
  integrated Horizon2/Nexus/Studio source and the exact upstream CI result.

- Added version-checked Studio edits, declared runtime key rotation, record
  ownership transfer, local sign-in throttling and strict witness object parsing.

- Added local Nexus Agent Studio, unsigned fee-capped delegation preparation,
  and concurrent replay checks for bounded off-chain Horizon inference.

- Added Horizon2 separately versioned bounded inference: two-feature unsigned integer relation, genuine BLS12-381 Groth16 proving/native verification, independent Python verification, request/key pinning, public schema/vectors and one-use local decisions. No on-chain inference admission or production setup claim.
- Added Nexus local application API: SEP-53 key-possession challenges, atomic replay prevention, revocable/rotating sessions, CSRF, organizations, live memberships, tenant-scoped projects/audit, OpenAPI and real HTTP authorization tests. SEP-10/45 account authorization is not implemented.
- Added Python delegation support with canonical grant IDs, three-contract executable pinning, strict historical grant/receipt reads and unsigned builders. Signed Testnet delegation and fee-capped CLI preparation remain open.

- Added a single-use review delegation contract bound to a live Agent Passport, issuer, policy, target/function, exact review digest, nonce and expiry. Controller grants; subject atomically consumes; either can revoke. Genuine Atlas16 native/WASM integration, cross-language grant-ID vector, pinned TypeScript unsigned builders and strict reads, and a fourth release artifact budget. No live delegation deployment claimed.

- Added offline two-passport storage inventory, independent passport-ID reconstruction, ten deduplicated registry/issuer keys and four maintenance selectors. No live recovery claim.

- Reject noncanonical Python RPC XDR and ambiguous multi-result simulations before authorization reads.
- Add reproducible Chromium/axe checks for public navigation, responsive layout and real browser proof export/re-import, wired into CI.


- Recorded the completed distinct-role Agent Passport V1 Testnet lifecycle: 12 successful transactions, two fresh proof-backed passports, seven simulated denials, direct and issuer revocation. Independent Python proof checks and cross-language ID/context regression fixtures run in CI. Archival recovery and independent review remain outstanding.

- Integrated three-page public website and preserved the browser prover, with desktop/mobile runtime checks (#40).
- Hardened passport TypeScript and Python SDKs, added unsigned fee-capped passport CLI (#41–42), indexed passport issuance/revocation history (#43), and receipt-selected TTL renewal and restoration planning (#44).
- Added isolated ML-DSA provenance research, crypto-agility documentation and an eighteen-gate readiness matrix (#45). No quantum-safe protocol claim.
- Added indexed keyset history queries, restart/rollback checks and measured 10,000/100,000-event synthetic workloads (#46).

- Added versioned indexer event profiles (`v1`, `core-v2`, `gate-v1`) with exact topic validation, decoded subject addresses, schema-1 to schema-2 migration, subject/key/kind API filters, `/v1/health` and `/v1/openapi.json`. Indexed data remains non-authoritative.

- Add cross-language public proof package preflight with explicit curve/relation, metric bounds and canonical wire encodings. Structural inspection only; no new certification capability.

- Replaced the documentation-first homepage with a verification workspace that generates Groth16 evaluation proofs locally, prepares Testnet certification with Freighter, checks subject-bound certificates and navigates the registry.

- Added a Core V2 integration guide covering genuine local proof generation, the public statement, historical Testnet evidence and live policy consumption.
- Added Core V2 challenge storage planning and a protocol 30 recovery drill. The SDKs reject reads that depend on simulated archival restoration.
- Recorded the sealed Core V2 challenge lifecycle on Stellar Testnet, including Atlas16 certification, negative simulations and finalization.
- Added two-step administrator handover, immutable policy versions, and related SDK and CLI methods while preserving the existing mutable policy interface.
- Added independent gnark fixtures and native WASM resource checks, signed development setup provenance and bounded proving-key parsing.
- Added receipt-driven maintenance simulation and fee-capped Testnet/Standalone submission, plus event cursor validation and explicit mid-request retention gaps.
- Added registry lookups to the explorer and disabled BN254 profile admission, certification and policy acceptance on Stellar Mainnet after the curve advisory.

- Added an unsigned Core V2 release manifest, a CycloneDX lockfile inventory, and CI byte ceilings for the issuer and gate WASM.

- Added experimental Atlas16 threshold proof, 16-row witness preparation, independent verifier relation mode and cross-relation key rejection; original reference relation not deployed; separate BLS Core V2 Testnet certification recorded later.

- Added experimental Core V2 capability passports with distinct subject, controller and model-owner authorization requirements and live certificate policy checks.
- Added strict CSV-based integer ML training and private witness preparation with local metrics.
- Added independent Python Groth16 verification using py_ecc, with real public proof vector and negative encoding/subgroup tests.
- Added real fresh ML-to-proof smoke test.
- Added setup-mode R1CS descriptor and public verification key export from proving key.
- Added local setup integrity manifests and tampering tests; no independently verified ceremony yet.
- Expanded developer documentation, protocol reference, privacy model, Stellar integration, contribution guidance and scaling agenda.

## Reference foundation — 0.1.0 workspace

- Arkworks Groth16 proof of four-row private binary classification.
- Native Stellar Soroban verification, registered model/benchmark profiles, subject-bound certificates and policies.
- Rust, Python and TypeScript SDKs, CLI and reference Testnet deployment receipts.
- SQLite event ingestion, read-only history API, checkpoint continuity and reset detection.
- Receipt-derived storage lifetime inspection and unsigned maintenance planning.
- Branded static website and verification explorer with explicit subject and reference contract scope.
- Recorded live Testnet certification event and storage observations.

This changelog describes repository development, not a published production release. See [development status](docs/DEVELOPMENT_STATUS.md) and GitHub commits for evidence.

- Expand the browser workspace with live dashboard, wallet access, artifact inspection, index history and local privacy controls; optional loopback same-origin backend.

- Add Rust public artifact inspection and a bounded CLI; fix a clock-dependent wallet signature regression fixture.

- Record genuine BLS Atlas16 Testnet certification, pinned consumer action and revocation receipts; add reproducible synthetic demo and genuine public proof fixture across languages.
