// Runs the Zyronix Connect conformance suite against this application:
//   node dist/packages/connect/src/conformance-cli.js --adapter examples/ai-review-gate/conformance-adapter.mjs
import { createHash } from "node:crypto";
import { reviewAction } from "../../dist/sdk/typescript/src/review.js";
import { checkIntegrity, evaluateCapability, reviewTrust } from "../../dist/packages/connect/src/index.js";
import { FIXTURE_LEDGER, fixtureConfig, fixtureKey, inferenceNonce, label } from "../../dist/packages/connect/src/fixture.js";
import { ReviewGate, signSubmission } from "../../dist/examples/ai-review-gate/src/gate.js";
import { Store } from "../../dist/examples/ai-review-gate/src/store.js";

const limits = { requestMs: 1_000, totalMs: 10_000, responseBytes: 1024 * 1024, attempts: 2, retryMs: 50 };
export default {
  name: "ai-review-gate",
  evaluate: ({ rpcUrl, indexerUrl, config, request }) => evaluateCapability(request, { config, endpoint: new URL(rpcUrl), mode: "fixture", limits,
    ...(indexerUrl ? { indexer: { url: new URL(indexerUrl), maxLagLedgers: 60, timeoutMs: 2_000 } } : {}) }),
  checkEvidence: async (data, expected) => ({ accepted: (await checkIntegrity(data, expected)).status === "match" }),
  async startApplication({ rpcUrl, config, addInference }) {
    const store = new Store(":memory:"), gate = new ReviewGate(store, { config, endpoint: new URL(rpcUrl), mode: "fixture", limits });
    // The expiry is part of the signed request. A retry must use the original timestamp.
    const expiries = new Map();
    return {
      async submit(requestId, { subject, passport }) {
        const id = createHash("sha256").update(requestId).digest("hex"), expires_at = FIXTURE_LEDGER + 500, input = "00" + label("conformance-input").slice(2);
        if (!expiries.has(id)) expiries.set(id, Math.floor(Date.now() / 1000) + 600);
        const unsigned = { request_id: id, subject, passport, content: label("conformance-content"), expires_at: expiries.get(id),
          inference: { nonce: inferenceNonce(expires_at, requestId), input, expires_at } };
        const action = await reviewAction(reviewTrust(fixtureConfig), { subject, passport, content: unsigned.content, request_id: id, input });
        await addInference({ subject, nonce: unsigned.inference.nonce, action, input, expiresAt: expires_at });
        const { state } = await gate.submit(signSubmission(config, unsigned, fixtureKey("agent")));
        return { status: state };
      },
      effects: async () => store.published().length,
      stop: async () => store.close(),
    };
  },
};
