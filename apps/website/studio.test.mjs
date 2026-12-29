import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Account, Asset, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { build } from "esbuild";
import { callProver } from "./proof-wasm.js";

const source = await readFile(new URL("../../dist/site/prover.wasm", import.meta.url));
const module = await WebAssembly.compile(source);
const engine = (await WebAssembly.instantiate(module)).exports;
await build({
  entryPoints: ["apps/website/studio-client.js"], bundle: true, packages: "external",
  platform: "node", format: "esm", outfile: "dist/studio-test-bundle.mjs",
});
const { confirmWalletSignature, readBundle, assertMatchingEvaluation, readComparison, matchDraft } = await import("../../dist/studio-test-bundle.mjs");

test("browser WASM creates real proofs, verifies them and rejects changed scores", () => {
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  const seed = Array.from(randomBytes(32));
  const { evaluation, key } = callProver(engine, { operation: "sample", seed });
  const review = { format: "nexus-commitments-v1", draft_id: "a".repeat(32), relation: "ReferenceExact",
    model_commitment: evaluation.model_commitment, benchmark_commitment: evaluation.benchmark_commitment };
  const comparison = readComparison(review);
  matchDraft(evaluation, comparison);
  for (const field of ["model_commitment", "benchmark_commitment"]) {
    const altered = { ...review, [field]: "f".repeat(64) };
    assert.throws(() => matchDraft(evaluation, readComparison(altered)), /commitments differ/);
    assert.throws(() => readComparison({ ...review, [field]: null }));
  }
  for (const extra of [{relation: "unrelated"}, {draft_id: "bogus"}, {state: "certified"},
    {format: "unrecognized"}, {witness: "sensitive"}]) {
    assert.throws(() => readComparison({ ...review, ...extra }));
  }
  const atlas = { ...review, relation: "AtlasThreshold" };
  assert.throws(() => readComparison(atlas));
  matchDraft(evaluation, readComparison(atlas, "AtlasThreshold"));
  assert.throws(() => readComparison(review, "AtlasThreshold"));
  assert.throws(() => readComparison(atlas, "unknown"));
  assert.equal(evaluation.score, 4);
  assert.deepEqual(callProver(engine, { operation: "verify", evaluation, key }), { valid: true });
  assert.deepEqual(callProver(engine, {
    operation: "verify", evaluation: { ...evaluation, score: 3 }, key,
  }), { valid: false });
  const packageResult = readBundle({ version: 1, type: "sample", evaluation, key, witness: "discarded" });
  assert.equal(Object.hasOwn(packageResult, "witness"), false);
  assert.throws(() => assertMatchingEvaluation(evaluation, { context: "different" }), /different/);
  assert.throws(() => callProver(engine, { operation: "prove", seed, context: evaluation.context }, new Uint8Array(256)));
});

test("wallet signatures are accepted only for the exact prepared Testnet transaction", () => {
  const subject = Keypair.random();
  const other = Keypair.random();
  const draft = (destination) => new TransactionBuilder(new Account(subject.publicKey(), "1"), {
    fee: "100", networkPassphrase: Networks.TESTNET,
  }).addOperation(Operation.payment({ amount: "1", asset: Asset.native(), destination }))
    .setTimebounds(0, 2_000_000_000).build();
  const prepared = draft(subject.publicKey());
  const signed = draft(subject.publicKey());
  signed.sign(subject);
  assert.equal(confirmWalletSignature(prepared, signed.toXDR(), subject.publicKey()).toXDR(), signed.toXDR());
  const replaced = draft(other.publicKey());
  replaced.sign(subject);
  assert.throws(() => confirmWalletSignature(prepared, replaced.toXDR(), subject.publicKey()), /different transaction/);
  const forged = draft(subject.publicKey());
  forged.sign(other);
  assert.throws(() => confirmWalletSignature(prepared, forged.toXDR(), subject.publicKey()), /signature/);
});
