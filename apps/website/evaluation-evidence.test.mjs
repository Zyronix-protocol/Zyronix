import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ATLAS_RELATION, digest, inspectReference, verifyReference } from "./evaluation-evidence.mjs";
import { inspectPublicProof } from "../../dist/sdk/typescript/src/artifacts.js";
const json = path => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const vector = json("../../tools/verify/fixtures/bls-v10-testnet/vector.json");
const receipt = json("../../docs/deployments/v10-testnet.json");
const pins = {issuer: receipt.contract, wasm: receipt.wasm_sha256, subject: receipt.source, policy: receipt.policy};
const reference = { format:"nexus-certificate-reference-v1", draft_id:"1".repeat(32), relation:ATLAS_RELATION,
  model_commitment:vector.evaluation.model_commitment, benchmark_commitment:vector.evaluation.benchmark_commitment,
  context:vector.evaluation.context, evidence:vector.evaluation.evidence, metric:vector.evaluation.minimum_correct,
  proof_sha256:await digest(vector), key_sha256:await digest(vector.key), issuer:receipt.contract,
  profile:receipt.profile, certificate:receipt.certificate, subject:receipt.source, nonce:receipt.nonce,
  transaction_hash:receipt.transactions.certify.hash };

test("canonical digest agrees with Python Nexus and historical fixture", async () => {
  assert.equal(reference.proof_sha256, "2bb323b02d567b389df0736c16ad521b7dd3ed9389b04606fc59d961cec7bacd");
  assert.deepEqual(await inspectReference(reference, vector, pins, inspectPublicProof), reference);
  for (const patch of [{metric:13}, {key_sha256:"0".repeat(64)}, {issuer:"C"+"A".repeat(55)}, {verified:true}]) {
    await assert.rejects(inspectReference({...reference,...patch},vector,pins,inspectPublicProof));
  }
  await assert.rejects(inspectReference(reference,{...vector,witness:"not public"},pins,inspectPublicProof));
  await assert.rejects(inspectReference(reference,vector,{...pins,subject:"G"+"B".repeat(55)},inspectPublicProof));
});

// Transport doubles test failure handling only. Native pairing and live
// state are exercised separately by scripts/check-v10-testnet.mjs.
function transport(overrides = {}) {
  return {
    assertIssuer: async () => {},
    admission: async () => ({relation:["AtlasThreshold"], model_commitment:reference.model_commitment,
      benchmark_commitment:reference.benchmark_commitment, key:vector.key}),
    blsContext: async () => reference.context, verifyPublic: async () => true,
    blsCertificate: async () => ({...receipt.stored, relation:"AtlasThreshold", revoked:true}),
    blsPolicy: async () => ({profile:reference.profile,minimum:11}),
    profileActive: async () => true, blsSatisfies: async () => false, ...overrides,
  };
}
test("a matching revoked historic reference stays denied even if simulation unexpectedly returns true", async () => {
  assert.equal((await verifyReference(transport(),reference,vector,pins)).satisfied,false);
  assert.equal((await verifyReference(transport({blsSatisfies:async()=>true}),reference,vector,pins)).satisfied,false);
});
test("incorrect pins, context, proof, missing certificate and mismatched policy fail closed",async()=>{
  for (const overrides of [
    {assertIssuer:async()=>{throw Error("wrong executable")}},
    {admission:async()=>null}, {blsContext:async()=>"0".repeat(64)}, {verifyPublic:async()=>false},
    {blsCertificate:async()=>null}, {blsPolicy:async()=>({profile:"0".repeat(64),minimum:1})},
  ]) await assert.rejects(verifyReference(transport(overrides),reference,vector,pins));
});
test("positive result requires every independent live-state condition",async()=>{
  const live = {blsCertificate:async()=>({...receipt.stored,relation:"AtlasThreshold",revoked:false}),blsSatisfies:async()=>true};
  assert.equal((await verifyReference(transport(live),reference,vector,pins)).satisfied,true);
  assert.equal((await verifyReference(transport({...live,profileActive:async()=>false}),reference,vector,pins)).satisfied,false);
  assert.equal((await verifyReference(transport({...live,blsPolicy:async()=>({profile:reference.profile,minimum:16})}),reference,vector,pins)).satisfied,false);
});

import { Account, Networks, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { BlsClient } from "../../dist/sdk/typescript/src/bls.js";
import { checkIssuance, readIssuance } from "./evaluation-evidence.mjs";

test("direct issuance binds the Testnet envelope, invocation, return value and ledger", async () => {
  const client = new BlsClient(reference.issuer, reference.subject);
  const call = client.blsCertify(reference.profile, reference.subject, reference.nonce, vector, ATLAS_RELATION);
  const tx = new TransactionBuilder(new Account(reference.subject,"1"), {
    fee:"100", networkPassphrase:Networks.TESTNET,
  }).addOperation(call).setTimeout(60).build();
  const hash = Buffer.from(tx.hash()).toString("hex");
  const ref = {...reference,transaction_hash:hash};
  const result = {status:"SUCCESS",txHash:hash,ledger:receipt.stored.issued_at,envelopeXdr:tx.toEnvelope(),
    returnValue:xdr.ScVal.scvBytes(Buffer.from(ref.certificate,"hex"))};
  assert.equal(checkIssuance(result,ref,receipt.stored,call),"matched");
  for (const patch of [{status:"FAILED"},{ledger:1},{txHash:"0".repeat(64)},
    {returnValue:xdr.ScVal.scvBytes(Buffer.alloc(32))}]) {
    assert.throws(()=>checkIssuance({...result,...patch},ref,receipt.stored,call));
  }
  assert.throws(()=>checkIssuance({...result,txHash:reference.transaction_hash},reference,receipt.stored,call),/envelope hash/);
  assert.throws(()=>checkIssuance(result,ref,receipt.stored,client.blsRevoke(ref.certificate)),/expected certification/);
  assert.equal(checkIssuance({status:"NOT_FOUND"},ref,receipt.stored,call),"unavailable");
  assert.equal(await readIssuance({server:{getTransaction:async()=>{throw Error("offline")}}},ref,vector,receipt.stored),"unavailable");
});
