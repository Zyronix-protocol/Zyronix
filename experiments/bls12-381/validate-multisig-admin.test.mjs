// The checker against the committed local drill receipt and altered copies of it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Address, Keypair, Networks, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { consentSigners, validateMultisigAdmin } from "./validate-multisig-admin.mjs";

const committed = JSON.parse(readFileSync(new URL("../../docs/deployments/multisig-admin-local.json", import.meta.url)));
const step = (receipt, name) => receipt.steps.find(s => s.name === name);
function rejects(change, message) {
  const receipt = structuredClone(committed);
  change(receipt);
  assert.throws(() => validateMultisigAdmin(receipt), message);
}
const envelopeOf = (receipt, name) => xdr.TransactionEnvelope.fromXDR(step(receipt, name).envelope, "base64");
/** Replace a step's envelope and keep the recorded hash consistent with it. */
function replaceEnvelope(receipt, name, envelope) {
  const target = step(receipt, name);
  target.envelope = envelope.toXDR("base64");
  target.hash = Buffer.from(TransactionBuilder.fromXDR(target.envelope, Networks.TESTNET).hash()).toString("hex");
}

test("the committed local receipt is internally consistent", () => {
  assert.equal(committed.mode, "local");
  assert.equal(validateMultisigAdmin(committed).steps, 25);
});

test("the recorded Testnet receipt is internally consistent", () => {
  const testnet = JSON.parse(readFileSync(new URL("../../docs/deployments/multisig-admin-testnet.json", import.meta.url)));
  assert.equal(testnet.mode, "testnet");
  assert.equal(validateMultisigAdmin(testnet).steps, 25);
  assert.equal(testnet.wasm.hash, committed.wasm.hash);
  testnet.sourceClean = false;
  assert.throws(() => validateMultisigAdmin(testnet));
});

test("altered identity, pins and signer records are refused", () => {
  rejects(r => { r.network = Networks.PUBLIC; });
  rejects(r => { r.mode = "testnet"; r.sourceClean = false; });
  rejects(r => { r.completed = false; });
  rejects(r => { r.extra = true; });
  rejects(r => { r.wasm.hash = "0".repeat(64); }, /Deployed code/);
  rejects(r => { r.wasm.exports.push("set_admin"); }, /exports/);
  rejects(r => { r.accounts.signerC = Keypair.random().publicKey(); });
  rejects(r => { r.signerStates.replaced.medium = 1; }, /thresholds/);
  rejects(r => { r.signerStates.initial.master = 1; }, /thresholds/);
  rejects(r => { r.signerStates.final.signers[0].weight = 2; }, /signers/);
  rejects(r => { r.profile = "1".repeat(64); }, /Profile ID/);
  rejects(r => { r.certificates.first = r.certificates.second; });
  rejects(r => { r.policy = "1".repeat(64); }, /Policy ID/);
  rejects(r => { r.contract = r.contract.replace(/.$/, c => c === "A" ? "B" : "A"); });
});

test("removed, reordered, relabelled and re-hashed steps are refused", () => {
  rejects(r => { r.steps.pop(); }, /missing or reordered/);
  rejects(r => { r.steps.reverse(); }, /missing or reordered/);
  rejects(r => { step(r, "admit").outcome = "failed_on_ledger"; }, /outcome/);
  rejects(r => { step(r, "revoke_one_signature").outcome = "rejected_at_submission"; }, /outcome/);
  rejects(r => { step(r, "admit").hash = "2".repeat(64); }, /hash does not match/);
  rejects(r => { step(r, "revoke").envelope = step(r, "disable").envelope; }, /hash does not match/);
  rejects(r => { step(r, "revoke").result = step(r, "revoke_one_signature").result; }, /result/);
  rejects(r => { step(r, "replace_signer").result = step(r, "replace_one_signature").result; }, /result/);
  rejects(r => { step(r, "admit").ledger = 1; }, /ledger order/);
});

test("envelope signatures are verified", () => {
  rejects(r => {
    const envelope = envelopeOf(r, "replace_signer");
    envelope.value.signatures.pop();
    replaceEnvelope(r, "replace_signer", envelope);
  }, /signature count/);
  rejects(r => {
    const envelope = envelopeOf(r, "replace_signer");
    envelope.value.signatures[1] = envelope.value.signatures[0];
    replaceEnvelope(r, "replace_signer", envelope);
  }, /envelope signers/);
  rejects(r => {
    const envelope = envelopeOf(r, "replace_signer");
    envelope.value.signatures[1] = envelopeOf(r, "admit").value.signatures[0];
    replaceEnvelope(r, "replace_signer", envelope);
  }, /does not verify/);
});

test("administrator consent signatures are verified", () => {
  const consent = name => TransactionBuilder.fromXDR(step(committed, name).envelope, Networks.TESTNET).operations[0].auth
    .find(entry => entry.credentials.type !== "sorobanCredentialsSourceAccount" &&
      Address.fromScAddress(entry.credentials.value.address).toString() === committed.accounts.admin);
  assert.deepEqual(consentSigners(consent("revoke"), committed.accounts, "revoke"), ["replacement", "signerA"]);
  assert.deepEqual(consentSigners(consent("revoke_one_signature"), committed.accounts, "one"), ["signerA"]);
  // The same signatures over another call do not verify.
  const moved = consent("revoke");
  moved.rootInvocation = consent("disable").rootInvocation;
  assert.throws(() => consentSigners(moved, committed.accounts, "moved"), /does not verify/);
  const unknown = { ...committed.accounts, signerA: Keypair.random().publicKey() };
  assert.throws(() => consentSigners(consent("revoke"), unknown, "unknown"), /unknown key/);
});

test("ledger reasons and returned values cannot be swapped", () => {
  const reason = name => step(committed, name).ledgerErrors;
  rejects(r => { step(r, "revoke_one_signature").ledgerErrors = reason("removed_signer_authorization"); }, /ledger reason/);
  rejects(r => { step(r, "removed_signer_authorization").ledgerErrors = reason("revoke_one_signature"); }, /ledger reason/);
  rejects(r => { step(r, "certify_after_disable").ledgerErrors = []; }, /ledger reason/);
  rejects(r => { step(r, "certify_after_disable").simulationError = step(r, "admit_one_signature").simulationError; }, /simulated reason/);
  rejects(r => { step(r, "satisfies_second_disabled").returned = true; }, /returned value/);
  rejects(r => { step(r, "satisfies_second_disabled").result = step(r, "satisfies_second_before_disable").result; },
    /does not commit/);
});
