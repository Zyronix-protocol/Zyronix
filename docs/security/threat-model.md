# Threat model

### Evaluation metadata and local comparison

An organization writer can declare arbitrary public commitments. A downloaded
draft file can also be replaced outside the service. Compare both commitments
to independently selected values before relying on the evaluation. The local
comparison checks equality only. The draft ID is an untrusted label and has no
place in the contract inputs. The comparison file carries neither signing
instructions nor a verifier address. Testnet authorization uses the existing
pinned verifier, policy, subject and wallet review.


## Public application and release boundary

The public static workspace does not host Nexus sessions or a durable index.
Publishing Nexus requires an exact HTTPS application origin, a private durable
SQLite volume, a same-origin proxy, ingress rate limits, backups and a restore
drill. The API checks `Host` and `Origin`, uses strict same-site HTTP-only
cookies, a session-bound CSRF token, bounded JSON, tenant-scoped transactions,
short sessions and in-process sign-in throttling. A proxy must preserve the
expected host and cannot rely on process-local limits as its only abuse control.
Nexus key-possession login does not establish current ledger signer authority
or support contract accounts; issue #84 tracks SEP-10/SEP-45 work.

Indexed events and cached public evidence are disclosure and availability
surfaces. Do not log cookies, signatures, private witnesses, salts, request
bodies or unbounded query strings. A positive indexed record cannot grant
access. Rebuild reproducibility protects artifact identity, not proof-system
soundness: the release workflow must produce matching hashes and signed
provenance, while independent setup and code reviews remain separate gates.
An interrupted synthetic Testnet exercise can commit a certificate before a
later consumer step fails. The V8.6 first run left an unrevoked certificate
when its disposable administrator key was lost. The runner now attempts
emergency revocation and requires revoked readback, but operators must inspect
interrupted receipts and exclude unconfirmed credentials from all pins. A
development-key certificate is not evidence of reviewed setup or data quality.

## Proof security status

On 6 December 2026 the Ethereum Foundation advised treating BN254 as insecure against classical attackers. This affects trust in Zyronix's BN254 proofs regardless of Stellar's ability to calculate the pairing correctly. Use the BN254 path with synthetic data for interoperability testing. The current source rejects new BN254 profiles and certifications on Stellar Mainnet, and both policy checks deny authorization there. This guard limits supported deployment behavior. Moving production trust to a different reviewed proof implementation is a separate requirement. [Ethereum Foundation warning](https://blog.ethereum.org/2026/12/06/bn254-security-warning)

## Protected assets and actors

| Asset | Actors and trust | Relevant failure modes |
| --- | --- | --- |
| Private model, rows and salts | Prover and artifact owners control the witness and entropy | Host compromise, weak salts, accidental disclosure, and repeated observations of public scores |
| Benchmarks and evaluation profiles | Model and benchmark owners and the contract admin authorize profile admission | Corrupt provenance, contaminated labels, collusion, altered setup or verification key |
| Certificate validity | Ledger, intended subject, reviewed verifier and current policy | Replay, forgery, ambiguous subject, compromised registry authority and archived footprint |
| Client decisions | Integrator pins contract, network, policy or version and actual actor | Lookalike contract, wrong network, stale index data and false attribution to software currently running |

## Control design

The reference circuit range-constrains classifier inputs and intermediate comparison bits and binds all five public inputs into the proof. The verifier checks the canonical scalar range, point shape and proof equation. The host enforces G2 subgroup membership. Regression tests use tampered claims and independent public fixtures. In particular, verifying the pairing equation is subject to the underlying curve's security assumptions.

The proof context includes the network ID, verifier contract, profile, subject and nonce. Certificate keys bind the profile, subject and nonce. Soroban authorization enforces subject consent on issuance and administrator and owner consent on profile admission. Revocation, age and profile status are evaluated from live ledger state. Pinned rule versions separate policy edits from explicit certificate and profile invalidation.

The administrator can nominate a successor, revoke certificates and disable profiles. A successor's consent proves control of its authorization path at acceptance time. It offers limited recovery if the current administrator is already inaccessible. Multisignature custody, controlled succession and low privilege improve operating resilience.

The indexer checkpoints chain observations and reports discontinuities. It must not decide authorization. Archives and RPC failures may make a record unavailable. Integrators should fail closed when they cannot obtain an authoritative verdict.

## Security boundaries for future protocols

A committed dataset can still be biased, fabricated or shared with a model builder. Cryptographic verification checks computation given admitted inputs. It cannot establish representative sampling, challenge independence or agent execution identity by itself. Stronger claims need threat-specific benchmark custody, attestation or challenge design.

Before any production trust claim, review proof-system and curve security, canonical encodings, public-input constraints, setup provenance, resource budgets, storage restore, admin custody and the configuration an integrator pins. Publish review evidence and record remaining assumptions.
