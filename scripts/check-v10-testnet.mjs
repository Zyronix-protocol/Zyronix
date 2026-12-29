// Read-only replay of the V10 synthetic Atlas16 exercise against pinned Testnet identities.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BlsClient } from "../dist/sdk/typescript/src/bls.js";

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url)));
const receipt = read("../docs/deployments/v10-testnet.json");
const vector = read("../tools/verify/fixtures/bls-v10-testnet/vector.json");
const issuer = "CCXWBR6Q2Z6W7RYBVDLLT7P7EPKSUDGMKPRMOWZNQ747BWIMKHHUJPM3";
const gate = "CDOZCKAU4DXZY7WBCL3RT2QT4OQDMEQDK47W76LXG6G4I7ZOVRPTEDTJ";
const subject = "GCTFVB4MO5A3TUM65FKZE3MY4HHJG3WHZYI6E3VH5VWDALGLK3GDE7R2";
assert.equal(receipt.contract, issuer);
assert.equal(receipt.gate, gate);
assert.equal(receipt.source, subject);
assert.equal(receipt.network, "testnet");
assert.equal(receipt.completed, true);
const client = new BlsClient(issuer, subject);
await client.assertIssuer("6dfd6997aa96913cab19718fec4c0c3a44df8b3290e9dc62811d06c0ae368650");
await new BlsClient(gate, subject).assertIssuer("714bb030d5240fa4984c69ea7ce260ce11ed4f1e1e43feb0e9b6268d7d01dbb7");
assert.equal(await client.verifyPublic(vector, "atlas16-bls12-381-threshold-v1"), true);
const cert = await client.blsCertificate(receipt.certificate);
assert.equal(cert.profile, receipt.profile);
assert.equal(cert.subject, subject);
assert.equal(cert.evidence, vector.evaluation.evidence);
assert.equal(cert.metric, vector.evaluation.minimum_correct);
assert.equal(cert.issued_at, receipt.transactions.certify.ledger);
assert.equal(cert.revoked, true);
assert.equal(await client.blsSatisfies(receipt.policy, receipt.certificate, subject), false);
for (const [name, tx] of Object.entries(receipt.transactions)) {
  const result = await client.server.getTransaction(tx.hash);
  assert.equal(result.status, "SUCCESS");
  assert.equal(result.ledger, tx.ledger);
  console.log(name, result.status, result.ledger);
}
console.log("PASS pinned issuer and gate, native pairing, revoked certificate and denied policy; observed ledger", (await client.server.getLatestLedger()).sequence);
