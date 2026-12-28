# External developer pilot: bounded model review on Testnet

**Scope:** A developer uses the public browser workspace to inspect a
synthetic Atlas16 threshold certificate, then runs Zyronix Connect as a
read-only guard before accepting an AI-assisted review. This proves a fixed
sixteen-row, two-feature binary classifier evaluation under an admitted key
and pinned policy. It does not prove an LLM answer or current agent execution.
The published example credentials are intentionally revoked or expired; the
expected live decision for them is a refusal. A positive live pilot requires
a newly issued Testnet credential and independently selected pins.
The [fresh V8.6 receipt](deployments/v86-testnet.json) provides a second
revoked synthetic example: its pinned consumer accepted a certificate before
revocation, then both policy and gate refused it. The
[independent RPC readback](deployments/v86-observation.json) confirms the
transaction statuses and post-revocation result. An
[interrupted synthetic run](deployments/v86-interrupted-testnet.json) left an
unrevoked certificate under a lost disposable administrator; do not pin it.

## Start in five minutes

1. Visit [the public workspace](https://zyronix-chi.vercel.app/), open
   **Verify**, and inspect the recorded synthetic proof and receipt. Verify
   the separate source revision and historical Testnet receipt before treating
   an artifact as meaningful. The verifier's proof check uses the supplied key;
   the pinned live policy read is a separate step.
2. Follow the [Connect quickstart](connect/quickstart.md): clone this repository,
   run `npm ci --ignore-scripts`, `npm run build`, `npm run connect:demo`, then
   run the Testnet read. The offline control is synthetic; the Testnet read
   should refuse the historical revoked or expired credential.
3. Use [the reference review gate](connect/review-gate.md) to connect a
   subject-authenticated, single-use action. Pin the issuer, registry, code
   hashes, policy, model, benchmark, controller and network from your own
   configuration. Run [conformance checks](connect/conformance.md). Treat
   `indeterminate`, `unavailable` and `denied` as no permission.
4. To create a fresh synthetic evaluation, use [browser model and benchmark
   authoring](challenges-v2.md#author-a-model-and-benchmark) or the
   [Atlas16 proof instructions](atlas.md). On-chain admission and certification
   need separate authorized owners, an administrator and a Testnet account.
   The browser uses a wallet extension where supported; it never asks for a
   seed. Check each transaction before signing.

## Supported relations and models

| Relation | Model and data | Public claim | Where supported |
| --- | --- | --- | --- |
| v1 BN254 exact score | Four rows, two unsigned 8-bit features, bounded integer binary classifier | Exact 0–4 correct | Synthetic local and historic Testnet only; curve advisory applies |
| Atlas16 BLS12-381 | Sixteen rows, two unsigned 8-bit features, bounded integer binary classifier | At least a chosen 1–16 correct | Experimental Core V2 Testnet certification and policy |
| Horizon2 BLS12-381 | One bounded inference | Versioned inference receipt | Separate experimental Testnet contract; not an Atlas evaluation |

No arbitrary pretrained model, LLM output, image model or continuous metric is
supported by these relations. The model owner and benchmark curator must agree
on semantics and independently review provenance. The development setup and
synthetic benchmark do not establish model quality.

## Privacy and operational limits

Proof generation uses private weights, rows and salts locally. The published
proof, commitments, context, subject, threshold, certificate and ledger events
are public. The v1 exact score is public; Atlas16 hides the exact count but
reveals the chosen bound. Repeated bounds can reveal more. The prover sees both
model and benchmark; this is not two-party privacy. Downloaded files, wallet
permissions and a compromised device are outside browser clearing. See
[privacy](privacy.md) and [the threat model](security/threat-model.md).

If the RPC is unavailable, check network passphrase, contract IDs, code hashes,
profile status, TTL, policy and the latest ledger; never substitute an index
event for a current verdict. If a proof fails, check the relation version,
public input order, context, key and benchmark commitment. If a wallet rejects
an action, re-read the current contract state and simulate again before
signing. A Testnet reset, archive or revoked profile may make a historical
certificate unavailable. See [Testnet usage](testnet.md),
[storage maintenance](storage-maintenance.md) and [Connect decisions](connect/decisions.md).

Share reproducible non-security problems through the
[bug report form](https://github.com/Zyronix-protocol/Zyronix/issues/new?template=bug_report.md),
including revision, browser, public identifiers and sanitized output. Send
exploitable or privacy-sensitive findings through [private security reporting](../SECURITY.md).
Do not attach witnesses, salts, private data, signing keys or seeds. The
maintainers have not recorded an external pilot acceptance or independent
security and cryptographic review.
