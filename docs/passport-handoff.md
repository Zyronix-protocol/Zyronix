# Three-party passport approval on Stellar Testnet

Open `/#passports` and select **Prepare issuance for three authorizers**.
This experiment supports three distinct single-key Stellar accounts. You can
use a separate fee payer. Wallets that cannot sign the requested Soroban
preimage can still export the request and unsigned envelope. No signing
keys belong in Studio or the JSON exchange.

## Opt-in walkthrough

1. Use disposable Testnet accounts and a currently eligible certificate from
   a pinned [passport deployment](agent-passports-v1.md). Independently agree
   on the source, registry and issuer, both executable digests, immutable
   policy, certificate, subject, controller, admitted model and benchmark,
   expiry ledger and fee cap. The old public demonstration used credentials
   that were subsequently revoked.
2. The source enters these values and simulates. Review the admitted owner,
   proposed passport ID, exact roles and deadline. Send the **Request JSON**
   over an authenticated channel. Keep this review open.
3. Each other signer enters the agreed values independently and simulates
   before pasting the shared JSON. Choose **Check and load request**. Compare
   the request ID and deadline with the source out of band. Select your role,
   connect the corresponding Testnet account and use **Approve role in
   Freighter** only after reviewing the invocation. Send the response JSON
   privately to the source. A signature is usable until expiry or consumption.
4. The source pastes each response separately and selects **Verify and add
   response**. A source that also holds a role satisfies that role by signing
   the final envelope. A distinct payer needs all three address responses.
5. Select **Review final transaction** to refresh the policy, sequence and
   transaction time bounds and simulate with authorization enforced. Check
   the latest fee, transaction hash and XDR. Only **Sign and submit issuance
   with Freighter** opens the source approval and sends the reviewed envelope.
   After confirmation Studio reads the stored record from the pinned registry
   and compares fields with the request. Inspect again for live authorization.
6. To restart, cancel the review and create a new request. Changing form
   inputs or leaving the view clears the review. An uncertain submission
   requires checking the transaction link and passport before retrying.
   Clearing Studio cannot revoke an already exported authorization.

## Automated Testnet exercise

An opt-in runner takes the same steps on Testnet with separate signers. It
deploys fresh contracts with disposable accounts, then opens the built site in
a separate Chromium context for each participant, holding at most that
participant's key. Studio reads live RPC, exchanges the request and responses,
submits the issuance and revokes the passport. One issuance has a distinct fee
payer and needs three role approvals. In the other the subject pays, so two
approvals are needed. The runner also tries an altered request, a declined
approval, another role's signature, a response for another request, a duplicate
response, assembly without approvals and a declined envelope. It disables its
profile at the end, also after a failed run.

**It does not use the Freighter extension.** A stand-in answers the extension's
page messages. It declines unless the runner has just compared the request with
a call that it built independently, and then answers once. The receipt records
`extension_consent` as `not_exercised`.

With a clean checkout and the [passport build](agent-passports-v1.md#signed-synthetic-testnet-exercise),
run `npm run site:build`, serve `dist/site` on `http://127.0.0.1:3014`, then from
the repository root:

```sh
build=experiments/bls12-381/target
node apps/website/passport-handoff-testnet.mjs \
  "$build/wasm32v1-none/release/zyronix_bls_experiment.wasm" \
  "$build/wasm32v1-none/release/zyronix_agent_passport.wasm" \
  "$build/debug/zyronix-bls-prover" /tmp/new-passport-handoff
```

## Recorded Testnet exercise

On December 27, 2026 the runner completed at source
[6b9ed9c](https://github.com/Zyronix-protocol/Zyronix/commit/6b9ed9ca462bdd6e1ee5943fe94f221af9302afa) on
Stellar protocol 30, on a clean Linux machine with the pinned Chromium.

| Operation in Studio | Ledger | Transaction |
| --- | ---: | --- |
| Issuance, separate payer, three approvals | 6468709 | [be4c388](https://stellar.expert/explorer/testnet/tx/be4c38858badedb3ffb1365c9af49dffb4b1f8473ae653a069c78863d4cf9af2) |
| Revocation by the controller | 6468711 | [f2f6af6](https://stellar.expert/explorer/testnet/tx/f2f6af689dbf8e62764c8f75ad6311fdd343b701b2853b1694202bfdd8394bf7) |
| Issuance, subject pays, two approvals | 6468718 | [86cbc09](https://stellar.expert/explorer/testnet/tx/86cbc09fcf984456e38baa35a25e3395ed9b0d1ca8071cd7b38f1a8472bb55f5) |
| Revocation by the controller | 6468720 | [329317a](https://stellar.expert/explorer/testnet/tx/329317a9a83d4e59426b8d601cc5bd03b186175ba65339426757d134f98fc225) |

Both passports were authorized before revocation and denied afterwards, read
through Studio and separately through the SDK. All seven refusals listed above
held in both handoffs. The [receipt](deployments/passport-handoff-testnet.json)
records them, and
`node --test sdk/typescript/test/passport-handoff-receipt.test.mjs` checks its
consistency offline. The Python verifier accepted both certificate proofs.

Three earlier attempts the same day stopped before completion: two on a slow
local machine before any passport was issued, and one because the public RPC had
no capacity, after its first handoff. The first two left certificates or profiles
active on contracts whose keys were discarded. Do not trust those contracts.

**Freighter consent was not exercised.** That needs a person with the extension
and the walkthrough above.

## Wire contract and limits

The compact `zyronix.passport.request.v1` JSON is serialized by
[passport-handoff.js](../apps/website/passport-handoff.js) in fixed property
order. Its request ID is lowercase SHA-256 of those UTF-8 bytes. Keep the
exported property order. Each address role carries a decimal i64 nonce,
credential type and base64 authorization preimage. The source role has no
preimage. The receiving browser reconstructs the exact flat invocation and
entries locally using its own simulation, the shared nonces and the shared
deadline. It never signs an imported transaction. Studio stops accepting
approvals at the earlier of 100 ledgers after initial review or the ledger
before passport expiry.

For compatible external signers, return a compact JSON object in this order
with fields `version` (`zyronix.passport.response.v1`), `request` (request ID),
`role`, `address` and `signature` (base64 Ed25519 signature of the SHA-256
digest of the decoded preimage). The SDK verifies the signature against the
expected account, nonce, invocation, deadline and Testnet. The request ID
correlates messages. A Soroban address signature authorizes the invocation
and can be relayed by a different payer. The source envelope signature covers
the actual transaction and its fee. Never rely on off-chain metadata to
restrict who can relay an approval.

## Reproduce

After `npm ci` and `npm run build`, run
`node --test apps/website/passport-handoff.test.mjs`. Build the site with
`npm run site:build`, install the Playwright Chromium shell and serve
`dist/site` at `http://127.0.0.1:3014`. Run
`node apps/website/browser-smoke.mjs` from the repository root.

The tests exercise disposable signatures, rejection and stale response paths,
keyboard approval imports, mobile and desktop layouts, and final assembly.
These CI tests use synthetic RPC responses. The Testnet exercise covers live
submission and readback. Real extension consent requires the opt-in walkthrough. The older signed
runner is separate evidence.
