# Capability evidence — December 26, 2026

These stages are separate claims. A separately implemented mathematical verifier
does not establish trusted setup integrity or constitute an independent audit.
Historical receipts do not establish current live authorization.

| Capability | Implemented | Local tests | Release WASM | Independent math | Signed Testnet | Independent audit | Production approval |
| --- | --- | --- | --- | --- | --- | --- | --- |
| BN254 four-row reference | Yes | Recorded | Recorded | Python and external vectors | Historical receipt | None | None; synthetic demonstrations only |
| Core V2 / Atlas16 | Yes | Recorded | Recorded | Python supplied-key verifier | Historical receipt | None | None |
| Core V2 challenges | Yes | Recorded | Recorded | Python supplied-key verifier | Historical receipt | None | None |
| [Studio issuance](../passport-handoff.md) | Testnet single-key roles | Signed SDK responses, simulated RPC and browser review | Not applicable | [Live handoff](../passport-handoff.md#recorded-testnet-exercise) with a wallet stand-in; extension consent pending | None | None |
| [Review trace](../review-history.md) | Read-only timeline | Signed capture and synthetic joins | Not applicable | No proof verification | Separate historical delegation and inference | None | None |
| Passport V1 | Yes | Recorded | Recorded | Upstream certificate proofs only | Five-account historical receipt; three issuance authorizers | None | None |
| Review delegation V1 | Yes | Recorded | Recorded; 21,048 bytes on Testnet | Three Atlas16 proofs | [Signed lifecycle](../deployments/delegation-testnet.json) | None | None |
| Passport/delegation archival recovery | [Operational recovery](../archival-recovery.md) | 16 records, 5 denials, active control | Signed restore on isolated protocol 30 | Not applicable | Local only | None | None |
| [Multi-signature administration](../multisig-admin.md) | Drill for a 2-of-3 classic account | Local protocol 30 chain | Issuer hash unchanged | Not applicable | [25 steps: 15 succeeded, 10 refused](../deployments/multisig-admin-testnet.json) | None | None |
| Veil16 metrics | Research implementation | Recorded | No admitted certification | Python supplied-key verifier; commitments recomputed separately | None | None | None |
| Browser reference proving | Yes | Tracked browser regressions | Browser WASM | Reference proof verifier | Historical certification | None | None |
| ML-DSA-65 provenance | Isolated research | Recorded | Not applicable | Same-provider signatures only | Not applicable | None | None |
| [Horizon SDK](../horizon-sdk.md) | Pinned Testnet client | CLI and cross-language fixtures | Native vectors | Both decisions checked in Python | See signed exercise | None | None |
| [Atomic review](../verified-review.md) | Separate consumer | Native proof and rollback | 21,887 bytes, composite host test | Nine recorded proofs checked in Python | [Signed acceptance and rollback](../verified-review-testnet.md) | None | None |
| Horizon2 inference | Experimental off-chain and separate Soroban receipt ABI | Genuine request-bound proof, replay/expiry/disable tests | Dedicated 28,506-byte WASM, local host simulation | Python verified eight supplied-key proofs, six reproducible from [public calls](../horizon-testnet.md#verify-the-historical-proofs) | [11 confirmed transactions](../horizon-testnet.md) | None | None |
| [Horizon4 signed inference](../horizon-signed.md) | Off-chain prover, verifier and local decisions | Signed ranges, altered sums, relation confusion, replay | Not applicable | Pairing in py_ecc; commitments and evidence recomputed separately | None; no contract accepts it | None | None |
| Core V2 clients and [CLI](../core-v2-cli.md) | Rust, TypeScript, Python; unsigned transactions | [Shared wire vectors](../bls-sdk.md#shared-wire-vectors) in all three | v1 WASM hash unchanged | Not applicable | Live reads and simulations only | None | None |
| Nexus authentication / tenancy / model and benchmark metadata | Local API and Studio; schema 5 evaluation drafts and immutable model/benchmark versions, project scope and archive | 15 real HTTP/migration tests; authenticated desktop/mobile browser lifecycle | Not applicable | Ed25519 message signatures for app login only | Not applicable | None | No integrated proof lifecycle or external persistent Nexus host |
| [Zyronix Connect](../connect/README.md) library and MCP server | Read-only, twelve tools | MCP protocol, security and conformance tests on a synthetic ledger | Not applicable | Native pairing check by simulation only | Live reads only; nothing submitted | None | None |
| [AI review gate](../connect/review-gate.md) | Local reference application | Replay, concurrency, crash and outage tests | Not applicable | Not applicable | None; application decisions only | None | None |
| Python delegation | Yes | 33 SDK tests total | Cross-language existing fixture | Upstream certificate proofs only | None for delegation | None | None |
| Delegation event discovery | Single-contract SQLite profile and read-only API | 57 indexer tests; eight-event live backfill | Not applicable | Not applicable | Indexes historical signed Testnet events | None | None |
| Multi-contract event discovery | Isolated database coordinator and read-only unified events/status API | 75 indexer tests, including restart and partial failure | Not applicable | Not applicable | Eight Horizon events | None | None |
| Passport Studio | Pinned inspection, issuance handoff and revocation review | Role signatures and synthetic browser regression | Browser bundle built | No new proof verification | No new wallet extension signature | None | None |

An earlier verified upstream checkpoint was
`687d0a2f05c2f809ad1a4a365f952eddbfe321da`. Its four CI jobs passed in
[run 50642171220](https://github.com/Zyronix-protocol/Zyronix/actions/runs/50642171220).
Earlier checkpoints and CI results are historical. “Recorded” refers to
repository evidence, not a fresh execution for this matrix. See
[EXECUTION_STATUS.md](EXECUTION_STATUS.md) for the test scope and remaining work.

Evidence: [delegation](../delegation-v1.md), [passport](../agent-passports-v1.md),
[Core V2](../bls-testnet.md), [challenges](../challenges-v2.md),
[storage](../storage-maintenance.md), [Veil](../veil-metrics.md),
[readiness gates](../security/mainnet-readiness.md).
