# Privacy, threat model and security boundaries

## Security objective

A verifier should accept a certificate only when a subject-authorized proof satisfies the registered reference circuit and public input statement. A consumer should receive a positive authorization verdict only when its explicitly supplied subject, certificate and currently trusted policy satisfy the contract's predicate. The privacy goal is to avoid publishing the private model and benchmark witness on-chain.

## Data classification

| Data | Visibility | Handling |
| --- | --- | --- |
| Model weights, bias, threshold | Prover private | Protect storage and process access |
| Benchmark features and labels | Prover private | No real confidential examples in repository |
| Model and benchmark salts | Prover private | Independent nonzero CSPRNG scalars; retain securely |
| Proving setup internals | Sensitive | Never publish toxic waste or secrets |
| Verification key and proof | Public by design | Verify encoding and reviewed provenance |
| Model/benchmark commitments | Public | Salted, domain-separated; low-entropy leakage still possible if salts compromised |
| Score, context, evidence | Public | Exact score is not hidden in v1 |
| Subject, profile, nonce, ledger events | Public | Linkability and timing metadata remain |
| Indexed history | Public-chain-derived | Not an authorization source; gaps visible |

No external AI API is needed for local reference inference or proof generation. A user can run it offline after dependency installation. A private witness stays private only if the prover environment and its storage are trusted; ZK does not protect a compromised host.

## Threats and mitigations

| Threat | Current controls | Residual risk / work |
| --- | --- | --- |
| Altered score or context | Bound public inputs, native pairing check, independent negative tests | Review every new circuit |
| Invalid or noncanonical point | Fixed wire widths, canonical fields, host validation, independent subgroup tests | More independent generated vectors |
| Cross-network or contract replay | Context includes network/verifier/profile/subject/nonce | Keep binding in all versions |
| Repeated issuance | Certificate ID includes profile/subject/nonce; duplicate denied | Archival recovery must preserve IDs |
| Unauthorized profile registration | Admin and both artifact owner auth | Key compromise and lockout remain risks. BN254 supports [administrator handover](governance.md); the Core V2 administrator address is fixed, so [recovery](multisig-admin.md#limits-and-recovery) depends on the account's signers |
| Malicious or weak verification key | Shape/curve checks and authorized profile | Key does not identify relation by itself; independent review and ceremony needed |
| Setup compromise | Development-only setup, explicit local manifest status | No independently verified MPC transcript yet |
| Benchmark manipulation | Ordered committed dataset and exact relation | Quality, selection, label truth and contamination need governance |
| Salt guessing or reuse | Independent CSPRNG preparation | Do not disclose salts; low entropy model/data remain sensitive |
| Misleading privacy claims | Public/private field documentation | Hidden thresholds have experimental relations ([Atlas16](atlas.md), off-chain [Veil16](veil-metrics.md)); leakage from repeated queries is unmeasured ([#83](https://github.com/Zyronix-protocol/Zyronix/issues/83)). Separate-party privacy needs new protocols |
| Policy administrator changes rules (BN254 reference) | [Immutable policy versions](governance.md#choose-how-to-follow-policy-changes) that consumers can pin, and two-step administrator handover ([tests](../contracts/zyronix/src/governance/tests.rs), [Testnet receipt](deployments/governance-testnet.json)) | Consumers that follow the mutable head accept rule changes; no production custody or independent review |
| Policy administrator changes rules (Core V2) | [Content-addressed policies](../experiments/bls12-381/src/registry.rs) that cannot be edited; signer replacement on a 2-of-3 account shown in a [Testnet drill](multisig-admin.md) | The administrator address cannot be transferred ([#76](https://github.com/Zyronix-protocol/Zyronix/issues/76)); losing two of the three signers on that account is unrecoverable; no independent review |
| Archived state or reset (BN254 reference) | Fail closed, TTL inspection, sticky index gaps; [local restore with measured fees](deployments/local-archival-p30.json) | No Testnet restore recorded |
| Archived state or reset (Core V2) | Fail closed; local restores of [challenge](deployments/local-bls-challenge-archival-p30.json) and [passport and delegation](archival-recovery.md#recorded-local-exercise) records; [Testnet renewal](storage-maintenance.md#recorded-testnet-renewal-of-the-delegation-deployment) of live delegation entries | Renewal is not restoration: a Testnet restore is outstanding ([#87](https://github.com/Zyronix-protocol/Zyronix/issues/87)) |
| Untrusted RPC/indexer | Explicit reference address, continuity checks, authoritative false | Independently choose trusted provider; no light-client consensus proof |
| UI subject confusion | Explicit expected subject and scope checks | Integrators must derive subject from action, not certificate itself |
| DoS/resource exhaustion | Bounded v1 circuit, limited index windows/API pages | Resource regressions and production rate limits needed |

## Limits of privacy-preserving evaluation

The reference prover sees both model and benchmark. If different parties each wish to conceal their private artifact from the other, an additional mechanism such as MPC or a separately reviewed collaborative proving system is needed. A trusted execution environment changes the assumptions and is not equivalent to ZK. The reference implementation cannot certify anonymous usage or hide the public score. Model and dataset salts defend against practical guessing only under appropriate entropy and secrecy assumptions.

## What a valid certificate does not mean

It does not mean the model is generally accurate, safe, fair, unbiased or suitable for high-stakes use. It does not establish real-world source truth, ongoing use of the model, an agent's runtime identity, or future performance. Policy freshness measures issuance ledger, not benchmark recency. Independent evaluation governance remains essential.

## Operator checklist

Use a reviewed circuit/key, trusted network and verifier address, independent benchmark provenance, secure signing and private artifact storage, explicit subject policy, TTL monitoring and recovery procedures. Investigate any discrepancy; never authorize on the basis of stale history or simulation errors. See [security policy](../SECURITY.md), [storage maintenance](storage-maintenance.md) and [scaling](scaling.md).
