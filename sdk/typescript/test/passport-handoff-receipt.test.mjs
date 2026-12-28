// Offline consistency of the recorded Studio handoff. It checks neither current chain state nor signatures.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Address, StrKey, xdr } from "@stellar/stellar-sdk";
import { policyValue } from "../../../dist/sdk/typescript/src/bls.js";
import { passportId } from "../../../dist/sdk/typescript/src/passport.js";

const r = JSON.parse(readFileSync(new URL("../../../docs/deployments/passport-handoff-testnet.json", import.meta.url), "utf8"));
const id = h => xdr.ScVal.scvBytes(Buffer.from(h, "hex"));
const tuple = (tag, ...args) => createHash("sha256")
  .update(xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(tag), ...args]).toXDR()).digest("hex");
const { payer, benchmark_owner, ...approvers } = r.roles;

test("recorded Studio handoff states its scope and that no wallet extension consented", () => {
  assert.equal(r.exercise, "passport_studio_handoff_v1");
  assert.equal(r.completed, true); assert.equal(r.network, "testnet");
  assert.equal(r.scope, "synthetic_development_setup");
  assert.equal(r.wallet.extension_consent, "not_exercised");
  assert.match(r.source_commit, /^[0-9a-f]{40}$/); assert.match(r.site_js_sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(Object.keys(approvers).sort(), ["controller", "modelOwner", "subject"]);
  const accounts = [payer, benchmark_owner, ...Object.values(approvers)];
  assert.equal(new Set(accounts).size, 5); assert.ok(accounts.every(a => StrKey.isValidEd25519PublicKey(a)));
  assert.equal(r.policy, tuple("ZPOLV2", policyValue({ profile: r.profile, minimum: 12, max_age_ledgers: 5000 })));
});

test("each issuance used the expected approvals, refused bad input and was revoked", async () => {
  assert.deepEqual(Object.keys(r.handoffs), ["payer", "subject"]);
  for (const [source, h] of Object.entries(r.handoffs)) {
    assert.equal(h.source_role, source); assert.equal(h.source, r.roles[source]);
    // The transaction source satisfies its own role. Every other role needs a separate entry.
    const needed = ["subject", "controller", "modelOwner"].filter(role => role !== source);
    assert.deepEqual(h.authorization_entries.map(e => [e.role, e.address]), needed.map(role => [role, r.roles[role]]));
    assert.ok(h.authorization_entries.every(e => /^sorobanCredentialsAddress(V2)?$/.test(e.type)));
    assert.deepEqual([...h.refused].sort(), ["altered_request", "assembly_without_approvals", "declined_role_approval",
      "declined_source_envelope", "duplicate_response", "response_for_another_request", "signature_of_another_role"]);
    assert.equal(h.certificate, tuple("ZCERTV2", id(r.profile), Address.fromString(approvers.subject).toScVal(), id(h.nonce)));
    assert.equal(h.passport, await passportId(r.registry, approvers.subject, h.certificate));
    assert.deepEqual(h.record, { subject: approvers.subject, controller: approvers.controller, certificate: h.certificate,
      profile: r.profile, model: r.model, benchmark: r.benchmark, issued_at: h.issue.ledger,
      expires_at: h.record.expires_at, revoked: false });
    assert.ok(r.transactions["certify_" + source].ledger <= h.issue.ledger);
    assert.ok(h.issue.ledger < h.deadline && h.deadline < h.record.expires_at && h.issue.ledger < h.revoke.ledger);
    assert.equal(h.authorized_before_revocation, true); assert.equal(h.authorized_after_revocation, false);
    for (const t of [h.issue, h.revoke]) assert.ok(BigInt(t.charged_fee_stroops) <= BigInt(t.max_fee_stroops));
  }
  assert.ok(r.transactions.disable_profile.ledger >= r.handoffs.subject.revoke.ledger);
  const all = [...Object.values(r.transactions), ...Object.values(r.handoffs).flatMap(h => [h.issue, h.revoke])].map(t => t.hash);
  assert.equal(new Set(all).size, all.length); assert.ok(all.every(h => /^[0-9a-f]{64}$/.test(h)));
});
