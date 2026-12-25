// Recovery drill for a classic multi-signature administrator of the Core V2 issuer.
// Every key is generated in memory and discarded. No seed is written or printed.
// Default mode needs a disposable loopback validator that uses the Testnet passphrase.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  Address, Keypair, Networks, Operation, StrKey, TransactionBuilder, authorizeEntry, nativeToScVal, rpc, scValToNative, scvSortedMap, xdr,
} from "@stellar/stellar-sdk";
import { TESTNET_RPC, buildOperation, hex, requiresRestoration } from "../../dist/sdk/typescript/src/index.js";
import { BlsClient } from "../../dist/sdk/typescript/src/bls.js";
import { prepareUpload } from "./horizon-upload.mjs";

const USAGE = "usage: node multisig-admin.mjs NEW_PUBLIC_DIRECTORY          (local; set ZYRONIX_RPC_URL)\n" +
  "       node multisig-admin.mjs --testnet NEW_PUBLIC_DIRECTORY MAX_STROOPS_PER_TX";
const args = process.argv.slice(2);
const testnet = args[0] === "--testnet";
const [destination, cap, ...extra] = testnet ? args.slice(1) : args;
// Without an explicit Testnet cap the local chain uses the largest value the runner accepts.
const limit = testnet ? Number(cap) : 15_000_000_000;
if (!destination || destination.startsWith("-") || extra.length || (testnet ? !cap : cap !== undefined) ||
    !Number.isSafeInteger(limit) || limit < 1 || limit > 15_000_000_000) {
  throw Error(USAGE);
}
let endpoint = TESTNET_RPC;
if (!testnet) {
  const url = new URL(process.env.ZYRONIX_RPC_URL ?? "http://127.0.0.1:8000/rpc");
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || url.username || url.password) {
    throw Error("The local mode requires a loopback RPC");
  }
  endpoint = url.toString();
}
const out = resolve(destination);
process.chdir(import.meta.dirname);
const run = (exe, ...rest) => execFileSync(exe, rest, { encoding: "utf8", maxBuffer: 1024 * 1024 }).trim();
const source = run("git", "rev-parse", "HEAD");
const clean = !run("git", "status", "--porcelain", "--", ".", "../../sdk/typescript/src",
  "../../package-lock.json");
if (testnet) {
  assert(clean, "Commit runtime sources before recording evidence");
  run("git", "ls-files", "--error-unmatch", "multisig-admin.mjs", "validate-multisig-admin.mjs");
}
const target = resolve(process.env.CARGO_TARGET_DIR ?? "target");
const prover = join(target, "debug/zyronix-bls-prover");
const wasm = readFileSync(join(target, "wasm32v1-none/release/zyronix_bls_experiment.wasm"));
const exported = WebAssembly.Module.exports(new WebAssembly.Module(wasm)).map(entry => entry.name);
assert(exported.includes("certify") && !exported.includes("record"), "Expected the Core V2 issuer build");

const server = new rpc.Server(endpoint, { allowHttp: !testnet, timeout: 30_000 });
const network = await server.getNetwork();
assert.equal(network.passphrase, Networks.TESTNET, "RPC does not use the exact Testnet passphrase");

const keys = Object.fromEntries(["payer", "admin", "modelOwner", "benchmarkOwner", "signerA", "signerB", "signerC",
  "replacement"].map(name => [name, Keypair.random()]));
const who = Object.fromEntries(Object.entries(keys).map(([name, key]) => [name, key.publicKey()]));
const { payer, admin, modelOwner, benchmarkOwner, signerA, signerB, signerC, replacement } = keys;
const sha = value => createHash("sha256").update(value).digest("hex");

mkdirSync(out, { mode: 0o700 });
const receipt = {
  version: "zyronix-multisig-admin-v1", scope: "synthetic_development_setup", mode: testnet ? "testnet" : "local",
  network: network.passphrase, protocol: network.protocolVersion, source, sourceClean: clean, accounts: who,
  wasm: { hash: sha(wasm), bytes: wasm.length, exports: exported.filter(name => !["memory", "_", "__data_end", "__heap_base"].includes(name)).sort() },
  steps: [], completed: false,
};
const save = () => writeFileSync(join(out, "receipt.json"), JSON.stringify(receipt, null, 2) + "\n", { mode: 0o600 });
save();

// Public RPC nodes can lag behind the node that confirmed the previous transaction.
let floor = 0;
const sequences = new Map();
async function current(call, ready) {
  for (let attempt = 0; ; attempt++) {
    const value = await call();
    if (ready(value)) return value;
    assert(attempt < 14, "RPC stayed behind ledger " + floor);
    await delay(2000);
  }
}
/** For idempotent reads only: a lagging node may not know a just-deployed contract yet. */
async function settled(call) {
  for (let attempt = 0; ; attempt++) {
    try { return await call(); } catch (error) {
      if (!testnet || attempt >= 7) throw error;
      await delay(2000);
    }
  }
}
const account = publicKey => current(() => server.getAccount(publicKey),
  value => BigInt(value.sequenceNumber()) >= (sequences.get(publicKey) ?? 0n));
const simulate = (tx, mode) => current(() => server.simulateTransaction(tx, undefined, mode), value => value.latestLedger >= floor);
function success(simulation, label) {
  if (rpc.Api.isSimulationError(simulation)) throw Error(label + " simulation failed: " + simulation.error.split("\n")[0]);
  assert(!requiresRestoration(simulation), label + " needs archived state");
  return simulation;
}
const draft = async (op, from) => buildOperation(await account(from.publicKey()), op, Networks.TESTNET);
const invocationOf = op => op.body.value.hostFunction.value.toXDR("base64");

/** Signature value of a classic account: one entry per signer, ascending by public key. */
const accountSignature = (signers, payload) => xdr.ScVal.scvVec(
  [...signers].sort((a, b) => Buffer.compare(a.rawPublicKey(), b.rawPublicKey())).map(key => scvSortedMap([
    ["public_key", key.rawPublicKey()], ["signature", key.sign(payload)],
  ].map(([name, value]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val: xdr.ScVal.scvBytes(Buffer.from(value)) })))));

/**
 * Simulate `op`, check that exactly the expected addresses are asked to authorize exactly this
 * call, sign for them and measure again with enforcement. `consent` maps an address to its keys.
 */
async function prepare(label, op, from, consent, rootFunction) {
  const first = await draft(op, from);
  // A constructor's consent is not the transaction's root call, which strict recording refuses.
  const recorded = success(await simulate(first, rootFunction ? "record_allow_nonroot" : "record"), label);
  const pending = new Set(consent.keys());
  const own = recorded.result.auth.filter(entry => entry.credentials.type === "sorobanCredentialsSourceAccount");
  const entries = [];
  for (const entry of recorded.result.auth) {
    const root = entry.rootInvocation;
    assert.equal(root.subInvocations.length, 0, label + " unexpected nested authorization");
    // The deployer consents to the creation itself, apart from the constructor's administrator.
    if (rootFunction && entry.credentials.type === "sorobanCredentialsSourceAccount") {
      assert.equal(root.function.type, "sorobanAuthorizedFunctionTypeCreateContractV2HostFn");
      assert.equal(root.function.value.toXDR("base64"), invocationOf(op), label + " authorizes another creation");
      entries.push({ entry });
      continue;
    }
    assert.equal(root.function.type, "sorobanAuthorizedFunctionTypeContractFn", label + " unexpected authorization");
    if (rootFunction) assert.equal(root.function.value.functionName.toString(), rootFunction);
    else assert.equal(root.function.value.toXDR("base64"), invocationOf(op), label + " authorizes another call");
    if (entry.credentials.type === "sorobanCredentialsSourceAccount") { entries.push({ entry }); continue; }
    const address = Address.fromScAddress(entry.credentials.value.address).toString();
    assert(pending.delete(address), label + " unexpected authorizer");
    entries.push({ entry, address });
  }
  assert.equal(pending.size, 0, label + " missing authorizer");
  assert(own.length <= 1);
  const sign = signersFor => Promise.all(entries.map(({ entry, address }) => address
    ? authorizeEntry(entry, (_preimage, payload) => ({ signatureScVal: accountSignature(signersFor(address), Buffer.from(payload)), address }),
      recorded.latestLedger + 100, Networks.TESTNET, address)
    : entry));
  const withAuth = auth => TransactionBuilder.cloneFrom(first).clearOperations()
    .addOperation(Operation.invokeHostFunction({ func: first.operations[0].func, auth })).build();
  const auth = await sign(address => consent.get(address));
  let tx = rpc.assembleTransaction(first, { ...recorded, result: { ...recorded.result, auth } }).build();
  let measured = recorded;
  if (consent.size) {
    measured = success(await simulate(tx, "enforce"), label + " enforce");
    tx = rpc.assembleTransaction(tx, measured).build();
  }
  return {
    tx, simulation: { ...measured, result: { ...recorded.result, auth } },
    /** The same prepared call, with the administrator consent replaced. Not re-measured. */
    async resigned(address, signers) {
      const changed = await sign(a => a === address ? signers : consent.get(a));
      const data = tx.toEnvelope().value.tx.ext.value;
      const clone = TransactionBuilder.cloneFrom(tx, { fee: (BigInt(tx.fee) - data.resourceFee).toString(), sorobanData: data })
        .clearOperations().addOperation(Operation.invokeHostFunction({ func: first.operations[0].func, auth: changed })).build();
      const denial = await simulate(withAuth(changed), "enforce");
      assert(rpc.Api.isSimulationError(denial), label + ": the reduced consent passed enforcement");
      return { tx: clone, simulationError: denial.error.split("\n")[0] };
    },
  };
}

/** Submit one envelope and record what the network did with it. */
async function submit(name, tx, signers, outcome, { wrap, note } = {}) {
  assert.equal(tx.networkPassphrase, Networks.TESTNET);
  assert.equal(tx.signatures.length, 0);
  for (const key of signers) tx.sign(key);
  if (wrap) { tx = wrap(); tx.sign(payer); }
  assert(BigInt(tx.fee) > 0n && BigInt(tx.fee) <= BigInt(name === "upload" ? limit : Math.min(limit, 1_000_000_000)),
    name + " exceeds the fee cap");
  const sourceKey = (tx.innerTransaction ?? tx).source;
  const hash = hex(tx.hash());
  let sent = await server.sendTransaction(tx);
  // Only this exact envelope is resent. Its hash and sequence number apply at most once.
  for (let attempt = 0; sent.status === "TRY_AGAIN_LATER" && attempt < 5; attempt++) {
    await delay(3000);
    sent = await server.sendTransaction(tx);
  }
  assert.equal(sent.hash, hash);
  const step = { name, outcome, hash, envelope: name === "upload" ? null : tx.toEnvelope().toXDR("base64"), ...note };
  let returned;
  if (outcome === "rejected_at_submission") {
    assert.equal(sent.status, "ERROR", name + " was not rejected: " + sent.status);
    step.result = sent.errorResult.toXDR("base64");
    step.ledger = sent.latestLedger;
    // It never reaches a ledger: a later ledger still does not know the hash.
    await current(() => server.getLatestLedger(), value => value.sequence >= sent.latestLedger + 2);
    assert.equal((await server.getTransaction(hash)).status, "NOT_FOUND", name + " reached a ledger");
  } else {
    assert(["PENDING", "DUPLICATE"].includes(sent.status), name + " submission " + sent.status);
    const result = await server.pollTransaction(hash, { attempts: 40 });
    assert.equal(result.status, outcome === "succeeded" ? "SUCCESS" : "FAILED", name + " returned " + result.status);
    step.ledger = result.ledger;
    step.result = result.resultXdr.toXDR("base64");
    floor = Math.max(floor, result.ledger);
    sequences.set(sourceKey, BigInt((tx.innerTransaction ?? tx).sequence));
    returned = result.returnValue;
    if (note?.read && returned) step.returned = scValToNative(returned);
    // The node's own account of why the network failed it. Not part of the consensus result.
    if (outcome === "failed_on_ledger") {
      step.ledgerErrors = (result.diagnosticEventsXdr ?? [])
        .filter(({ event }) => event.body.value.topics[0]?.value?.toString() === "error").map(event => event.toXDR("base64"));
    }
  }
  receipt.steps.push(step);
  save();
  console.error(name, outcome, hash, step.ledger);
  return returned;
}

async function fund() {
  if (testnet) {
    for (const key of [payer, admin, modelOwner, benchmarkOwner]) {
      const faucet = await fetch("https://friendbot.stellar.org/?addr=" + key.publicKey(),
        { signal: AbortSignal.timeout(30_000), redirect: "error" });
      assert(faucet.ok, "Testnet faucet returned HTTP " + faucet.status);
      await current(() => server.getAccount(key.publicKey()).catch(() => null), Boolean);
    }
    return;
  }
  // The root account of a disposable chain is derived from its passphrase. It exists only there.
  const root = Keypair.fromRawEd25519Seed(createHash("sha256").update(Networks.TESTNET).digest());
  const builder = new TransactionBuilder(await server.getAccount(root.publicKey()), { fee: "10000", networkPassphrase: Networks.TESTNET });
  for (const key of [payer, admin, modelOwner, benchmarkOwner]) {
    builder.addOperation(Operation.createAccount({ destination: key.publicKey(), startingBalance: "10000" }));
  }
  const tx = builder.setTimeout(120).build();
  tx.sign(root);
  const sent = await server.sendTransaction(tx);
  assert.equal(sent.status, "PENDING", "local funding was refused");
  assert.equal((await server.pollTransaction(sent.hash, { attempts: 40 })).status, "SUCCESS");
}

async function classic(operations) {
  const builder = new TransactionBuilder(await account(who.admin), { fee: "10000", networkPassphrase: Networks.TESTNET });
  for (const operation of operations) builder.addOperation(operation);
  return builder.setTimeout(180).build();
}

/** Signers and thresholds as the ledger holds them now. */
async function signerState(label) {
  const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: admin.xdrPublicKey() }));
  const { entries, latestLedger } = await current(() => server.getLedgerEntries(key), value => value.latestLedger >= floor);
  const data = entries[0].val.value;
  const [master, low, medium, high] = data.thresholds.toXDR();
  (receipt.signerStates ??= {})[label] = {
    ledger: latestLedger, master, low, medium, high,
    signers: data.signers.map(s => ({ key: StrKey.encodeEd25519PublicKey(s.key.toXDR().subarray(4)), weight: s.weight })),
  };
  save();
}

async function drill(work) {
  const file = name => join(work, name);
  const prove = (...rest) => JSON.parse(run(prover, ...rest));
  const fr = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;
  const scalar = () => { let n; do { n = BigInt("0x" + hex(randomBytes(32))); } while (!n || n >= fr); return n.toString(16).padStart(64, "0"); };
  const modelSalt = scalar();
  writeFileSync(file("witness.secret"), JSON.stringify({ weights: [0, 0], bias: 0, threshold: 1,
    rows: Array.from({ length: 16 }, (_, i) => ({ features: [0, 0], label: i === 0 })),
    model_salt: modelSalt, benchmark_salt: scalar() }), { mode: 0o600, flag: "wx" });
  const key = prove("setup", file("proving-key.secret"));
  const commitments = prove("commitments", file("witness.secret"));

  await fund();
  const one = keyA => new Map([[who.admin, keyA]]);
  const normal = [signerA, signerB];

  await submit("configure_multisig", await classic([
    ...[signerA, signerB, signerC].map(k => Operation.setOptions({ signer: { ed25519PublicKey: k.publicKey(), weight: 1 } })),
    Operation.setOptions({ masterWeight: 0, lowThreshold: 2, medThreshold: 2, highThreshold: 2 }),
  ]), [admin], "succeeded");
  await signerState("initial");

  // Code upload, then a deployment whose constructor needs the administrator's consent.
  const upload = Operation.uploadContractWasm({ wasm });
  const uploadDraft = await draft(upload, payer);
  const uploadSimulation = success(await simulate(uploadDraft, "record"), "upload");
  const data = uploadSimulation.transactionData.build();
  const large = BigInt(data.resourceFee) + BigInt(uploadDraft.fee) > 0xffffffffn;
  const prepared = large ? prepareUpload(uploadDraft, data, limit)
    : { inner: rpc.assembleTransaction(uploadDraft, uploadSimulation).build() };
  await submit("upload", prepared.inner, [payer], "succeeded", { wrap: prepared.wrap });

  const deploy = Operation.createCustomContract({ wasmHash: Buffer.from(receipt.wasm.hash, "hex"),
    address: Address.fromString(who.payer), salt: randomBytes(32),
    constructorArgs: [Address.fromString(who.admin).toScVal()] });
  const deployed = await submit("deploy", (await prepare("deploy", deploy, payer, one(normal), "__constructor")).tx, [payer], "succeeded");
  receipt.contract = scValToNative(deployed);
  const client = new BlsClient(receipt.contract, who.payer, server);
  await settled(() => client.assertIssuer(receipt.wasm.hash));

  const owners = [[who.modelOwner, [modelOwner]], [who.benchmarkOwner, [benchmarkOwner]]];
  const consent = signers => new Map([[who.admin, signers], ...owners]);
  const admission = client.admit({ relation: "atlas16-bls12-381-threshold-v1", model_owner: who.modelOwner,
    benchmark_owner: who.benchmarkOwner, model_commitment: commitments.model_commitment,
    benchmark_commitment: commitments.benchmark_commitment,
    circuit_digest: sha(Buffer.concat([readFileSync("prover/src/lib.rs"), readFileSync("prover/src/atlas.rs")])),
    setup_digest: sha(JSON.stringify(key)), key });

  /** A call that one administrator signature must not carry through, submitted to the ledger. */
  async function refused(name, op, others, signers, via = normal) {
    const good = await prepare(name, op, payer, new Map([[who.admin, via], ...others]));
    const bad = await good.resigned(who.admin, signers);
    await submit(name, bad.tx, [payer], "failed_on_ledger", { note: { simulationError: bad.simulationError } });
  }
  async function administer(name, op, others = [], signers = normal) {
    return submit(name, (await prepare(name, op, payer, new Map([[who.admin, signers], ...others]))).tx, [payer], "succeeded");
  }
  /** A call with the administrator as transaction source: the envelope itself lacks weight. */
  async function envelopeRefused(name, op, signers) {
    const first = await draft(op, admin);
    // Recorded while the call is valid, so only the envelope signatures are at fault.
    const tx = rpc.assembleTransaction(first, success(await simulate(first, "record"), name)).build();
    await submit(name, tx, signers, "rejected_at_submission");
  }

  await refused("admit_one_signature", admission, owners, [signerA]);
  receipt.profile = hex(scValToNative(await administer("admit", admission, owners)));
  await envelopeRefused("disable_envelope_one_signature", client.blsDisable(receipt.profile), [signerA]);
  assert.equal(await settled(() => client.profileActive(receipt.profile)), true);

  async function certification() {
    const nonce = hex(randomBytes(32));
    const context = await settled(() => client.blsContext(receipt.profile, who.payer, nonce));
    const evaluation = prove("prove", file("proving-key.secret"), file("witness.secret"), context, "12");
    delete evaluation.curve;
    delete evaluation.relation;
    const proof = { curve: "bls12-381", relation: "atlas16-bls12-381-threshold-v1", key, evaluation };
    return client.blsCertify(receipt.profile, who.payer, nonce, proof, proof.relation);
  }
  const certify = async name => hex(scValToNative(await submit(name,
    (await prepare(name, await certification(), payer, new Map())).tx, [payer], "succeeded")));
  receipt.certificates = { first: await certify("certify_first"), second: await certify("certify_second") };
  const policy = minimum => client.publishPolicy({ profile: receipt.profile, minimum, max_age_ledgers: 10_000 });
  receipt.policy = hex(scValToNative(await administer("publish_policy", policy(12))));
  const satisfies = async (name, certificate, expected) => {
    const op = client.contract.call("satisfies", nativeToScVal(Buffer.from(receipt.policy, "hex")),
      nativeToScVal(Buffer.from(certificate, "hex")), Address.fromString(who.payer).toScVal());
    const value = await submit(name, (await prepare(name, op, payer, new Map())).tx, [payer], "succeeded", { note: { read: true } });
    assert.equal(scValToNative(value), expected, name);
  };
  await satisfies("satisfies_first_initial", receipt.certificates.first, true);

  // Signer C is lost. A and B replace it.
  const rotation = () => classic([
    Operation.setOptions({ signer: { ed25519PublicKey: who.replacement, weight: 1 } }),
    Operation.setOptions({ signer: { ed25519PublicKey: who.signerC, weight: 0 } }),
  ]);
  await submit("replace_one_signature", await rotation(), [signerA], "rejected_at_submission");
  await submit("replace_signer", await rotation(), [signerA, signerB], "succeeded");
  await signerState("replaced");
  const stricter = policy(13);
  await refused("removed_signer_authorization", stricter, [], [signerA, signerC], [signerA, replacement]);
  await envelopeRefused("removed_signer_envelope", client.blsDisable(receipt.profile), [signerA, signerC]);
  await administer("replacement_authorization", stricter, [], [signerA, replacement]);

  // Emergency: revoke one certificate, then retire the profile.
  const late = await certification();
  const lateDraft = await draft(late, payer);
  const lateSimulation = success(await simulate(lateDraft, "record"), "certify_after_disable");
  const revoke = client.blsRevoke(receipt.certificates.first);
  await refused("revoke_one_signature", revoke, [], [signerA]);
  await administer("revoke", revoke, [], [signerA, replacement]);
  await satisfies("satisfies_first_revoked", receipt.certificates.first, false);
  await satisfies("satisfies_second_before_disable", receipt.certificates.second, true);
  await administer("disable", client.blsDisable(receipt.profile), [], [signerB, replacement]);
  await satisfies("satisfies_second_disabled", receipt.certificates.second, false);
  // Resources were measured while the profile was active; the network now refuses the same call.
  const denied = await simulate(await draft(late, payer), "record");
  assert(rpc.Api.isSimulationError(denied), "Certification was not refused after disablement");
  await submit("certify_after_disable", rpc.assembleTransaction(await draft(late, payer), lateSimulation).build(),
    [payer], "failed_on_ledger", { note: { simulationError: denied.error.split("\n")[0] } });

  // Limits: one surviving signer, or the retired master key, cannot recover the account.
  const takeover = () => classic([Operation.setOptions({ masterWeight: 3 })]);
  await submit("lone_survivor_recovery", await takeover(), [signerA], "rejected_at_submission");
  await submit("master_key_recovery", await takeover(), [admin], "rejected_at_submission");
  await refused("lone_survivor_administration", client.blsRevoke(receipt.certificates.second), [], [signerA]);
  await signerState("final");

  receipt.completed = true;
  save();
}

const work = mkdtempSync(join(tmpdir(), "zyronix-multisig-"));
try {
  await drill(work);
} finally {
  // Holds the synthetic witness and development proving key only.
  rmSync(work, { recursive: true, force: true });
}
console.log("Receipt:", join(out, "receipt.json"));
