# Core V2 multi-signature administrator drill

**Experimental.** A recovery drill for a Core V2 issuer whose administrator is a classic Stellar
account. It uses synthetic data and a development setup. It does not satisfy the
[production gate](core-v2-provenance.md#production-gate) on its own.

The only recorded run is on a **disposable local chain**
([receipt](deployments/multisig-admin-local.json)). The drill has not been run on Testnet.

## Account under test

Three disposable signers of weight 1, master key weight 0, and low, medium and high thresholds of 2.
A separate account pays fees for contract calls, so the administrator authorizes them with its own
signed Soroban entry. Setting the low threshold to 2 as well means one signer cannot even spend the
account's fees or move its sequence number.

## What the drill shows

Three different outcomes are recorded. They are not interchangeable.

- **Failed on ledger:** the network included the transaction, charged its fee, and the contract call
  failed. The envelope is complete; the administrator's Soroban consent or the contract state is not
  enough.
- **Rejected at submission:** the envelope lacks signature weight (`txBAD_AUTH`). It never reaches a
  ledger and costs nothing.
- **Simulated:** an RPC preview. It is recorded next to each on-ledger failure as `simulationError`
  and is never counted as the denial.

| Stage | Attempt | Outcome |
| --- | --- | --- |
| Admission | One signer consents to `admit` | Failed on ledger: weight 1, threshold 2 |
| | Two signers admit | Succeeded |
| | One signer's envelope calls `disable` | Rejected at submission |
| Signer C lost | A alone replaces C | Rejected at submission |
| | A and B replace C with D | Succeeded |
| | A and C consent to a new policy | Failed on ledger: C does not belong to the account |
| | A and C sign an envelope | Rejected at submission |
| | A and D publish the same policy | Succeeded |
| Emergency | One signer revokes | Failed on ledger |
| | Two revoke, then `satisfies` | `false` for that certificate |
| | Two disable the profile, then `satisfies` | `false` for the other, unrevoked certificate |
| | Certification after disablement | Failed on ledger: `Disabled` |
| Limits | One surviving signer, or the old master key, changes signers | Rejected at submission |
| | One surviving signer revokes | Failed on ledger |

Every envelope here needs all thresholds to be 2, so the one-signature envelopes are already refused
by the transaction-level check. The drill does not isolate the high threshold from the low one.

`satisfies` results are return values of submitted transactions, not simulations.

## Limits and recovery

- **The administrator address cannot be changed.** `registry.rs` writes it only in the constructor,
  and the issuer exports no rotation, recovery or upgrade function. The receipt records the export
  list. The [nominate and accept flow](governance.md) belongs to the BN254 contract, not Core V2.
  Recovery means changing the signers of the same account.
- **Losing two of three signers cannot be recovered.** One signer has weight 1 against thresholds of
  2, and the master key has weight 0. Nothing can then be admitted, disabled, revoked or published.
  The fix is a new deployment, new admissions, new certificates and new pins in every consumer.
  Certificates on the old issuer can still satisfy consumers that keep the old pin until the policy's
  maximum age passes or those consumers move.
- **Two compromised signers have full control**, including removing the third. There is no delay,
  veto or recovery key.
- A 2-of-3 account tolerates one loss. Keeping more spare signers, as in the
  [governance design](core-v2-provenance.md#governance), tolerates more.
- Replacement takes effect for later transactions. A consent is checked against the signers the
  account has when the call executes.
- Revoking a certificate does not stop its subject certifying again with a new nonce while the profile
  stays active. Disable the profile to stop that. This follows from `registry.rs`; the drill does not
  exercise a re-certification after revocation alone.
- Revocation and disablement are permanent. A published policy cannot be withdrawn.

Not covered: hardware or separate-machine signers (all keys are in one process), the delay of
collecting signatures from people, compromised-signer races, archived entries and their restoration,
and the Horizon issuer.

## Run it

Keys exist only in the runner's memory. No seed is written or printed. The synthetic witness and
development proving key go to a private temporary directory that is deleted afterwards. After a run
nobody can administer the deployed contract again.

Local, using a `stellar/quickstart` image already installed (the script never pulls one):

```sh
npm ci --ignore-scripts
bash scripts/test-multisig-admin-local.sh /tmp/new-multisig-drill
```

The script starts a throwaway loopback chain with Testnet resource limits. It uses the Testnet
passphrase because the contract accepts no other network, and it funds accounts from that chain's
root account. To use another local validator, such as one built from the tools of the
[archival drill](archival-recovery.md), set `ZYRONIX_RPC_URL` to its loopback RPC and run
`node multisig-admin.mjs NEW_DIRECTORY`. That route has not been tried.

Testnet, from a clean commit. This submits real Testnet transactions and uses Friendbot:

```sh
npm ci --ignore-scripts && npm run build
cd experiments/bls12-381
cargo build --locked --release --target wasm32v1-none --lib
cargo build --locked -p zyronix-bls-prover
node multisig-admin.mjs --testnet /tmp/new-multisig-testnet 1000000000
```

The last argument caps each transaction's maximum fee in stroops; calls other than the code upload
are further capped at 1,000,000,000.

## Check a receipt

```sh
node experiments/bls12-381/validate-multisig-admin.mjs docs/deployments/multisig-admin-local.json
node --test experiments/bls12-381/validate-multisig-admin.test.mjs
```

The offline check recomputes transaction hashes and the contract, profile, policy and certificate
IDs, verifies envelope and consent signatures, decodes the signer changes and result codes, and
requires every step in order. **It does not prove that any network accepted these transactions.**
Ledger numbers, result codes, signer snapshots and failure diagnostics are the node's statements, and
anyone can generate a consistent receipt with their own keys. Add `--rpc` to compare hashes, ledgers,
results and envelopes with a node you trust: Testnet for a Testnet receipt, within its retention
window, or `ZYRONIX_RPC_URL` for a local one. The local receipt's chain no longer exists, so it can
only be checked offline. The upload envelope is omitted for size; the deployment binds the code hash.
