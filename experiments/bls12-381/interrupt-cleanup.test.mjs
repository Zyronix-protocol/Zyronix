import assert from "node:assert/strict";
import { test } from "node:test";
import { revokeInterruptedCertificate } from "./interrupt-cleanup.mjs";

test("interrupted certification attempts revocation and needs a revoked readback", async () => {
  const receipt = { certificate: "c" };
  let sent = 0;
  await revokeInterruptedCertificate({ receipt, revoke: async () => { sent++; },
    inspect: async () => ({ revoked: true }), save: () => {} });
  assert.equal(sent, 1);
  assert.equal(receipt.emergency_revoke_confirmed, true);
});

test("failed readback leaves interrupted receipt explicitly unconfirmed", async () => {
  const receipt = { certificate: "c" };
  await revokeInterruptedCertificate({ receipt, revoke: async () => {},
    inspect: async () => ({ revoked: false }), save: () => {} });
  assert.equal(receipt.emergency_revoke_attempted, true);
  assert.equal(receipt.emergency_revoke_confirmed, false);
  assert.equal(receipt.interrupted, true);
});

test("no certificate does not submit a cleanup transaction", async () => {
  const receipt = {};
  await revokeInterruptedCertificate({ receipt, revoke: () => { throw Error("unexpected"); },
    inspect: () => { throw Error("unexpected"); }, save: () => {} });
  assert.equal(receipt.interrupted, true);
  assert.equal(receipt.emergency_revoke_attempted, undefined);
});
