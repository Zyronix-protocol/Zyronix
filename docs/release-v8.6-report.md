# V8.6 engineering report — 28 December 2026

**Decision:** experimental static Testnet workspace is externally reachable;
the requested full application release is **blocked**. This report records
observed evidence from a checkout based on `ba79d0b83f363c4149ef21f14759b82cc3a34351`.
A fresh synthetic Core V2 Testnet exercise completed. It does not establish
an externally hosted Nexus application, an external developer integration or
Mainnet readiness.

## Implementation and deployment

The website, browser proof Studio, explorer and Connect integration existed
before this work. This revision adds a [deployment architecture and recovery
runbook](deployment-testnet.md), [stage-validated Nexus launch settings](../ops/deployment/env.py),
a [bounded pilot guide](pilot-testnet.md) and a fix to Cargo home path mapping in
the [independent WASM release workflow](../.github/workflows/release-provenance.yml).
Nexus still uses SQLite WAL on a local filesystem and the indexer uses separate
SQLite event databases. No database migration or service deployment was made.

The existing Vercel project `zyronix` produced READY deployment
`dpl_3R6TSuA8WisXCnpj43CwX7s64EUE` from
[`82af27a`](https://github.com/Zyronix-protocol/Zyronix/commit/82af27ac4673d963a22952d4081768d97b66b0e2),
then aliased it at [zyronix-chi.vercel.app](https://zyronix-chi.vercel.app/).
The site returned
HTTP 200 after redeployment; the captured Chromium screenshots below are from
the preceding site build `dpl_C8EL44Bfbwk2MgcxAANdFdvjY34C`, whose
website source was unchanged by this release-engineering commit:
[home](release-evidence/public-home.png),
[locally verified sample proof](release-evidence/public-sample-proof.png), and
[unavailable historical certificate](release-evidence/public-verification-result.png).
The latter reported “The verifier is archived or its live ledger status is
unavailable.” No new application backend URL was produced.

The [fresh Core V2 receipt](deployments/v86-testnet.json) records a genuine
Atlas16 proof, certificate, pinned policy, capability gate submission and
revocation on Testnet. The [public proof vector](../tools/verify/fixtures/bls-v86-testnet/vector.json)
independently passed supplied-key Python verification; this alone does not
authorize the profile. An independent [RPC readback](deployments/v86-observation.json)
confirmed all nine transactions succeeded and both policy and gate denied
after revocation at ledger 6,485,603. The [certification transaction](https://stellar.expert/explorer/testnet/tx/9c6a650a6f98f235f789dacec8c425d0e7933d26d4de916cc6e2f265db068fdf)
was at ledger 6,485,591, the [gate submission](https://stellar.expert/explorer/testnet/tx/4a54f81ce736080fc7b3f4008ad8b1db50e33e2203a3ffcca197920d19590ab6)
at 6,485,595 and [revocation](https://stellar.expert/explorer/testnet/tx/6b60ebbf563885cb35c00cb208741e9afb18286499eb9c12b56289ff5e6991db)
at 6,485,596. This is a disposable synthetic development setup; the
deployed issuer WASM hash `6dfd6997…` is distinct from the independently
rebuilt release artifact `47b8f461…`. It is not a signed release deployment.

The first exercise [stopped after a positive certificate](deployments/v86-interrupted-testnet.json)
and policy publication. Its certificate `f2cad969…` was still unrevoked and
policy-satisfied when read back; its disposable administrator key was lost when
the process exited. It must not be presented as a trust anchor. The runner now
attempts and confirms emergency revocation when a later gate step fails, but
that change was not active in the first run. A separate [gate code restoration](deployments/v86-gate-code-restore.json)
restored only the archived WASM footprint needed for the second exercise;
it is not the passport/delegation Testnet restore tracked by issue #87.

## Acceptance journey observed

| Requested step | Result in this run |
| --- | --- |
| 1–2. Visit website and enter application | Public website and browser workspace loaded on the URL above |
| 3–4. Authenticate; create organization and project | Nexus key-possession flow and tenant CRUD pass local real-HTTP tests; no publicly deployed Nexus, real wallet consent or external organization created |
| 5–7. Model, benchmark and evaluation records | Browser Atlas16 model and benchmark authoring exists; Nexus has no durable model or evaluation record schema; no complete application flow |
| 8–9. Generate and verify genuine proof | Public browser generated a fresh development-key sample proof and verified it locally in 5.552 s including UI/worker time; both fresh native proof smoke scripts and independent verifier suites passed |
| 10. Complete supported Testnet certification | Fresh synthetic Atlas16 certification succeeded at ledger 6,485,591; nine exercise transactions independently read back as `SUCCESS` |
| 11–12. Share and independently inspect certificate | Public receipt and proof vector retained; Python verified supplied-key mathematics and RPC confirmed state. Historic BN254 sample verifier in the browser was unavailable. No positive *current* authorization remains after revocation |
| 13. External policy integration | Fresh capability gate accepted a pinned certificate at ledger 6,485,595; internal Connect Testnet read of a separate historic credential denied. No outside developer acceptance recorded |
| 14. Revoked or unavailable evidence | Fresh policy and gate both denied after revocation; live Connect denied a separate revoked/expired passport; browser showed an unavailable historical verifier |

The Connect read-only call used the public Testnet RPC and returned matching
passport/certificate records with `passport_revoked`, `passport_expired`,
`certificate_expired` and `profile_disabled` reasons. Its historic certificate
ID is `dab504ade2ed3e91260906ef81efc95d12026e5c29b1f64683a9603131b77b3f`.
This is a live read, not a new transaction. Existing Testnet transaction
references remain in [the verified review receipt](deployments/verified-review-testnet.json)
and are not attributed to this run.

## Test and performance evidence

| Gate | Observed result |
| --- | --- |
| `cargo fmt --all --check`; `cargo test --workspace --locked` | Passed; 24 active Rust tests, one resource test ignored by design |
| Isolated Core V2 `cargo test --locked` | Passed; 29 active Rust tests, seven opt-in generation/release-WASM tests ignored |
| Four Core V2 release-WASM builds (`--locked --release --target wasm32v1-none`) | Passed locally for issuer, capability gate, passport and delegation |
| `cargo build --locked --release --target wasm32v1-none -p zyronix-contract` | Passed |
| `npm ci`; `npm test`; `npm run explorer:build`; `npm run site:build`; `npm run test:connect` | Passed; 83 TypeScript SDK tests and 47 Connect tests |
| Website, explorer, admin and PQC source tests; `npm audit --audit-level=high` | Passed 33 tests; zero reported vulnerabilities |
| `npm run test:browser` with built site on loopback port 3014 | Passed real WASM/Chromium proof, authoring, synthetic wallet/RPC refusal, accessibility and reflow suites |
| Python Nexus, deployment config, indexer, SDK, ML, independent verifier, provenance | Passed 16, 6, 103, 37, 11, 13 and 49 active tests respectively; one real BLS prover test skipped because its optional binary was not set |
| Storage maintenance, passport inventory and public evidence capsule | Passed 9, 5 and 9 tests respectively |
| `ops/drills/backup_restore_drill.py` | Passed; restored Nexus schema 3 with auth epoch 1 → 2, rejected old sessions/challenges and resumed indexer from a consistent snapshot |
| Release manifest and provenance negative tests | 18 passed; altered manifest/WASM, wrong workflow/revision/repository and missing/invalid signature rejected |
| Two isolated local rebuilds of all four BLS release WASMs | Passed byte-for-byte and SHA-256 equality with separate Cargo homes and checkout paths; independent CI signing still pending |
| `python release_manifest.py budget` | Passed for four local release WASM files: 50,615/57,344; 9,069/12,288; 19,268/24,576; 21,040/32,768 bytes respectively. This is a budget check on locally built demo artifacts |
| Interrupted-certificate cleanup unit tests | Three passed; emergency revocation requires revoked readback before success is recorded |
| `npm audit --omit=dev` | 0 reported production package vulnerabilities at this date |

Measured on this workstation, one sample each unless stated otherwise:

| Operation | Observation | Limit |
| --- | --- | --- |
| Nexus process start to `/readyz` | 1,598 ms | Local loopback and empty temporary database |
| `/readyz` HTTP | p50 2.00 ms, p95 2.21 ms over 40 reads | No proxy, TLS or concurrent load |
| SQLite organization count transaction | p50 0.72 ms, p95 0.79 ms over 200 reads | Empty local database; not a production query profile |
| Public home load | 2,440 ms Chromium load event | One run from this workstation, network dependent |
| Public home HTTP | 1.425 s total, 1.244 s to first byte | One `curl` sample, network dependent |
| Testnet RPC `getLatestLedger` | 1.378 s HTTP total | One `curl` sample; HTTP 200, no SLA conclusion |
| Native v1 proof generation | 7.316 s; development setup 2.475 s | One synthetic 4-row proof, separate steps |
| Public browser sample proof | 5.552 s to verified status | Development key, UI and worker included |

These observations do not show a demonstrated bottleneck that justifies a
storage rewrite or prover optimization. The indexer has separate contributor
benchmark work; no duplicate prover benchmark was added here. Rust advisory
scanning was not run because `cargo audit` is not installed locally.

## Application security assessment

| Area | Inspected control and test boundary |
| --- | --- |
| Authentication, replay and expiry | SEP-53 signed, origin/network/nonce-bound key-possession challenge; single transaction consumes nonce; 120-second challenge, 15-minute idle session and eight-hour maximum; tests cover expiry, wrong binding and concurrent exchanges. This does not check ledger signers (#84). |
| Authorization and tenants | Every Nexus resource query takes a signed-in actor and organization scope; role changes and versioned agent updates have tenant/concurrency tests. App membership does not confer contract authority. |
| CSRF, same origin and CORS | Mutations require exact `Origin` and session-derived `X-Nexus-CSRF`; cookies are `HttpOnly`, strict same-site and secure on HTTPS. No cross-origin allow header is emitted. A real public proxy has not been exercised. |
| CSP and input validation | Static workspace has a restrictive CSP meta policy; Nexus sends CSP and no-store headers and bounds JSON size, fields, IDs and pagination. Browser and HTTP negative tests passed. A proxy header review remains. |
| Rate and resource limits | Sign-in has per-peer and global in-process windows and caps live challenges/sessions. A multi-instance ingress limit and load test are outstanding. |
| Transactions, logging and disclosure | SQLite `BEGIN IMMEDIATE` protects writes; audit and resource changes share transactions. Nexus suppresses request logs and reports fixed database error codes. The index exposes public history with `authoritative: false`; live pins and policy checks are separate. Host error-sink retention and public evidence review remain deployment gates. |

## Reproducibility investigation and release gates

The failed [release workflow run 51955378820](https://github.com/Zyronix-protocol/Zyronix/actions/runs/51955378820)
compiled both environments successfully, then failed comparison. Three release
WASM files differed by eight bytes; the capability gate matched. Binary
inspection found an embedded Soroban SDK source path under
`/home/runner/.cargo/registry` in A versus a path under
`/zyronix-tmp/cargo-home-b/registry` in B. The new workflow gives both builds
separate Cargo homes and remaps each to `/zyronix-cargo` **after** the broader
runner-temp mapping, because Rust applies the later matching prefix. A compiler probe confirmed both paths map to the same
embedded string. Two clean local checkouts then produced identical bytes and
SHA-256 for all four intended release artifacts:

| Artifact | Matching SHA-256 in A and B |
| --- | --- |
| `zyronix_bls_experiment.wasm` | `47b8f461451adda9b4ae45c37e2f10cec8f16a436fe67f6647947fe3d1965e72` |
| `zyronix_capability_gate.wasm` | `714bb030d5240fa4984c69ea7ce260ce11ed4f1e1e43feb0e9b6268d7d01dbb7` |
| `zyronix_agent_passport.wasm` | `8797d7b45c65c0b23989aa04c77010651e15fbfd4bbdca4f1de7686b0848d1c0` |
| `zyronix_review_delegation.wasm` | `19948745761d5ff6341f910b87b2014027948187b98ff58095723e5e5387fd1c` |

These local builds used the immutable `ba79d0b…` release sources. The
[post-change release workflow](https://github.com/Zyronix-protocol/Zyronix/actions/runs/52271309423)
on `82af27a` passed the independent hash/metadata comparison, negative tests,
OIDC signing and independent signed-bundle verification. The
[operations workflow](https://github.com/Zyronix-protocol/Zyronix/actions/runs/52271309422)
and [complete CI](https://github.com/Zyronix-protocol/Zyronix/actions/runs/52271309414)
also passed on `82af27a`. The release artifacts are build-provenance verified for this
commit; independent security review, ceremony validation and release signer
review remain open. Historical deployed WASM hashes and contract identities
were not changed by the reproducibility fix.

Remaining blockers: provisioned persistent Nexus/indexer host, real HTTPS
same-origin routing and monitored backup schedule; a public application model
and evaluation schema with tenant-scoped UI; real wallet and external acceptance
run; issue #84 ledger-verified sign-in; issue #87 Testnet archive restore;
independent relation, verifier and contract security review; reviewed setup
ceremony and key admission; administrator governance; current Testnet and future
Mainnet resource budgets. Mainnet remains blocked by the
[readiness matrix](security/mainnet-readiness.md).
