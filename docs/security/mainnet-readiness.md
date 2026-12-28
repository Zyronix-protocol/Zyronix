# Mainnet readiness matrix

December 28 deployment assessment: the public static Testnet workspace is
available, while a persistent Nexus/indexer deployment and complete external
acceptance run are not recorded. [Deployment](../deployment-testnet.md) and
[pilot](../pilot-testnet.md) documents define the intended experimental scope.
The last inspected release-provenance run failed because isolated Cargo homes
embedded different absolute registry paths in three WASM binaries. The workflow
now remaps those homes; two isolated local rebuilds matched all four SHA-256
hashes. The [protected-branch rebuild and signed-bundle verification](https://github.com/Zyronix-protocol/Zyronix/actions/runs/52271309423)
passed at `82af27a`; independent machine verification and release signer
review remain gate M requirements. Mainnet remains blocked.
The [fresh synthetic Testnet exercise](../deployments/v86-testnet.json) confirms
one certification, pinned gate use and revocation, while its development setup
and distinct deployed WASM are not signed release or independent review
evidence. The [interrupted run](../deployments/v86-interrupted-testnet.json)
left an unrevoked synthetic certificate under a lost disposable administrator;
it is excluded from trust anchors.

Snapshot 2026-12-14. **Release decision: blocked.** No gate is completed merely by
an agent review or passing automated tests. Owners are proposed accountable roles;
maintainers must appoint independent reviewers and release approvers. Evidence is
repository evidence, not certification of the current live network.

| Gate / requirement | Owner | Status | Dependencies | Acceptance criteria | Evidence | Blocker / residual risk |
| --- | --- | --- | --- | --- | --- | --- |
| A. Reviewed relations | Cryptography lead + independent reviewer | Blocked | Formal statements and circuit freeze | Independent review of ranges, commitments, public inputs and adversarial proofs | `docs/atlas.md`, `docs/veil-metrics.md`, prover tests | No independent report; constraints may be incomplete |
| B. Proof implementation review | Independent cryptographers | Blocked | A, dependency inventory | Reviewed implementation/version and independent vectors | `tools/verify`, BLS `verify.py` | Independent verification is not implementation audit |
| C. Trusted setup / key provenance | Setup coordinator | Blocked | A/B, reviewed ceremony | Verified contributions, participant separation and admitted key digest | `tools/provenance`, `docs/trusted-setup.md` | Development setup only; compromised setup permits forgery |
| D. Contract security audit | Independent contract auditors | Blocked | Frozen ABI and release WASM | Public resolved audit with authorization, replay and archival coverage | Native/WASM tests and threat model | AI/code tests do not satisfy audit |
| E. Administrator custody | Maintainers / operators | Blocked | D, governance plan | Reviewed custody, rotation, recovery and incident exercise | `docs/governance.md` | No production custody evidence; administrator compromise |
| F. Signed Testnet lifecycle | Contract integration lead | Partial | D, SDKs, ephemeral signers | Full distinct-role passport and delegation lifecycle including denial/revocation | `docs/deployments/agent-passport-testnet.json`, `docs/deployments/delegation-testnet.json` | Signed synthetic passport and delegation lifecycles recorded; passport and delegation restoration has local protocol 30 evidence (`docs/deployments/local-delegation-archival-p30.json`); a Testnet restore and independent review remain outstanding |
| G. Current Mainnet resources | Performance lead | Blocked | A-D, target network config | Exact release measured against current network limits with margin | Existing Testnet and WASM resource tests | No current Mainnet compatibility evidence; guards remain |
| H. Storage renewal/recovery | Operations lead | Partial | Receipt-based maintenance and archival tests | Every release contract and revocation/replay record preserved through restore | `docs/deployments/local-bls-challenge-archival-p30.json`, passport maintenance #44 | Passport and delegation restoration has local protocol 30 evidence (`docs/deployments/local-delegation-archival-p30.json`); a Testnet restore and independent review remain outstanding; local drills are not Mainnet evidence |
| I. Stable interfaces | SDK lead | Partial | D/F, interoperability fixtures | Versioned SDK/CLI errors, malformed transport tests and migration guide | Merged #41/#42, SDK and CLI suites | Compatibility contract not stable |
| J. Backend authentication | Nexus lead | Blocked | Threat model and account standards | Domain/network/nonce-bound authentication, replay/session revocation, tenant tests | Issue #23; `docs/nexus.md`, real HTTP tests | Local key-possession authentication and tenant isolation implemented; ledger signer/contract account authentication and reviewed deployment remain open |
| K. Accessible frontend | Frontend / accessibility lead | Partial | I/J and real adapters | Keyboard, mobile, error states and WCAG 2.2 AA evidence | Website tests and desktop/mobile runtime checks #40 | No full accessibility audit or complete Studio flows |
| L. Scalability evidence | Performance / SRE | Partial | Reproducible workloads | Crypto/indexer/API resource baselines and recovery under bounded load | `docs/scaling.md`, 10k/100k indexer benchmark #46, ML-DSA measurements #45 | Local synthetic measurements do not establish production throughput |
| M. Signed releases | DevSecOps / release signers | Blocked | E, reproducibility | Independently verified signatures, pinned provenance and SBOM | BLS release manifest, two-environment rebuild workflow (`.github/workflows/release-provenance.yml`), OIDC provenance signing and `verify_provenance.py`; isolated PQC experiment | Workflow and verifier implemented; requires CI execution on protected `main`/tag, independent machine verification evidence, and release signer review |
| N. Operations / incident response | SRE / security lead | Blocked | E/H/J | Monitors, alerts, backups and documented recovery drill | Storage runbook, indexer continuity tracking, read-only `/v1/ops/health`, alert rules (`ops/monitoring/alerts.yml`), Nexus `auth_epoch` restore invalidation, and automated backup/restore drill (`ops/drills/backup_restore_drill.py`) | Monitoring, alert rules, and automated drill implemented; requires CI/maintainer execution evidence and deployed SLO/incident review |
| O. Independent integration | Developer relations | Blocked | Stable SDK and reviewed contracts | External developer reproduces a meaningful integration | Internal gate demo | Internal demonstration is not independent adoption |
| P. Crypto migration | Cryptography / governance | Partial | A-E, algorithm assessment | Reviewed downgrade-resistant suite/migration policy with exercises | ADR 0002 and crypto inventory | Proposed protocol migration; no quantum-safe proof/account path |
| Q. Privacy residuals | Privacy / independent reviewer | Partial | A/J and deployment data flow | Reviewed leakage/retention/worker cleanup and artifact management | `docs/privacy.md`, inventory | Prover sees both artifacts; host compromise and repeated-query leakage |
| R. Maintainer approval | Repository maintainers | Blocked | A-Q | Explicit recorded approval for exact release/network | None | This engineering mission does not authorize Mainnet deployment |

Evidence updates must identify a revision, exact test/run and reviewer. Do not promote
historical Testnet receipts to current authorization or close issues with unmet criteria.

---

## Release Build Provenance and Independent Reproducibility

> [!IMPORTANT]
> **Security limitation:** A valid provenance signature establishes where an artifact came from and which build identity produced it. It does not establish that the source code is secure, that the circuit or contract has been independently audited, or that the trusted setup has been reviewed.

### Authoritative release build and two-environment reproducibility

Release WASM artifacts for `experiments/bls12-381` (`zyronix_bls_experiment.wasm`, `zyronix_capability_gate.wasm`, `zyronix_agent_passport.wasm`, and `zyronix_review_delegation.wasm`) are built with the pinned toolchain in `rust-toolchain.toml`, locked dependencies in `experiments/bls12-381/Cargo.lock`, and deterministic environment settings (`CARGO_INCREMENTAL=0`, `TZ=UTC`, `LC_ALL=C`, and `--remap-path-prefix` for workspace, temporary and isolated Cargo registry paths).

`.github/workflows/release-provenance.yml` enforces independent reproducibility before any provenance is signed:

1. **Clean Environment A (`build-env-a`)** checks out the immutable commit SHA, compiles all four release WASM artifacts with no shared build cache, and emits a deterministic `release-manifest.json` and CycloneDX `sbom.json` via `experiments/bls12-381/release_manifest.py`.
2. **Clean Environment B (`build-env-b`)** checks out the exact same immutable commit SHA into a distinct workspace path (`independent-rebuild-b`) with an isolated `CARGO_HOME`, runs the identical release build commands, and emits its own `release-manifest.json`.
3. **Reproducibility Gate (`reproducibility-gate`)** runs `python experiments/bls12-381/release_manifest.py compare --first <env-a> --second <env-b> --report <path>`. Any difference in source revision, toolchain version, locked input digests, build configuration, byte size, or SHA-256 hash fails the gate and uploads `reproducibility-report.json` for diagnosis.

### Investigating rebuild mismatches

When `reproducibility-gate` fails:

1. Download `reproducibility-report.json` from the workflow run.
2. Compare `source`, `environments.*.toolchain`, `environments.*.inputs`, and `environments.*.build_config` to confirm both runners used the same revision, `rustc`/`cargo` versions, and profile flags.
3. Inspect the per-artifact `sha256` and `bytes` entries to identify which crate diverged.
4. Diff the two WASM binaries (for example with `wasm-objdump -x` / `wasm-tools dump`) to locate embedded paths, timestamps, metadata sections, or compiler/linker nondeterminism.
5. Never post-process or strip a WASM binary ad hoc just to force hashes to match unless the normalization is explicitly part of the authoritative release build definition and its security impact is reviewed.

### Short-lived OIDC signing and fork pull request protection

Provenance signing uses GitHub Actions short-lived OIDC identities (`id-token: write`, `attestations: write`) via `actions/attest-build-provenance`. **No long-lived signing key or signing secret is stored in the repository or workflow YAML.**

Fork pull requests and untrusted events are explicitly prevented from obtaining the signing identity:

- Top-level workflow permissions are restricted to `contents: read`.
- The `sign-provenance` job only runs after `reproducibility-gate` succeeds and only when `github.event_name != 'pull_request' && github.event_name != 'pull_request_target' && github.repository == 'Zyronix-protocol/Zyronix'` on `refs/heads/main` or `refs/tags/v*`.
- `pull_request_target` is never used.
- Before signing, `sign-provenance` re-verifies every WASM artifact's SHA-256 digest against `release-manifest.json` and binds both the manifest and all four WASM binaries as subjects in the signed in-toto SLSA v1 provenance bundle.

### Independent consumer verification

A consumer on any machine that did not build the artifact needs only the downloaded WASM files, `release-manifest.json`, the signed provenance bundle (`.sigstore.json`), Python 3.10+, and the GitHub CLI (`gh`):

```sh
python experiments/bls12-381/verify_provenance.py \
  --manifest release-manifest.json \
  --artifact zyronix_bls_experiment.wasm \
  --artifact zyronix_capability_gate.wasm \
  --artifact zyronix_agent_passport.wasm \
  --artifact zyronix_review_delegation.wasm \
  --bundle provenance.sigstore.json \
  --repository Zyronix-protocol/Zyronix \
  --workflow .github/workflows/release-provenance.yml \
  --revision <40-hex-commit-sha>
```

`verify_provenance.py` fails closed unless **all** of the following pass:

1. Cryptographic Sigstore/GitHub attestation signature verification (`gh attestation verify`).
2. Exact repository identity match (`Zyronix-protocol/Zyronix`) in both the signed provenance statement and the release manifest.
3. Exact workflow identity match (`.github/workflows/release-provenance.yml`).
4. Exact 40-hex source revision match in both the signed provenance statement and the release manifest.
5. Exact SHA-256 digest match for `release-manifest.json` against the signed provenance subjects.
6. Exact SHA-256 digest and byte-size match for every WASM artifact against both `release-manifest.json` and the signed provenance subjects.

### Evidence maintainers should retain

For each candidate release revision, retain:

- The immutable commit SHA and `release-manifest.json`.
- The `sbom.json` CycloneDX lockfile inventory.
- The `reproducibility-report.json` confirming zero mismatches between Clean Environment A and Clean Environment B.
- The signed provenance bundle (`.sigstore.json`) and the output of `verify_provenance.py` executed on an independent machine.
- Separate code review, cryptographic audit, and trusted-setup verification records (which provenance signing does not replace).
