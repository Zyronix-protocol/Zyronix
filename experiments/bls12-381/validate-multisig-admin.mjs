// Offline consistency check for a multi-signature administrator drill receipt. It recomputes
// hashes and IDs and verifies every signature. It cannot show that a network accepted anything:
// ledger numbers and results are only authenticated by --rpc, against a node you trust.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  Address, Keypair, Networks, StrKey, TransactionBuilder, buildAuthorizationEntryPreimage, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";
import { TESTNET_RPC, hex } from "../../dist/sdk/typescript/src/index.js";

const sha = value => createHash("sha256").update(value).digest("hex");
const shape = (value, keys) => assert.deepEqual(Object.keys(value).sort(), keys.split(" ").sort());
const digest = value => assert.match(value, /^[0-9a-f]{64}$/);

const OK = "succeeded", ONCHAIN = "failed_on_ledger", REJECTED = "rejected_at_submission";
const A = "signerA", B = "signerB", C = "signerC", D = "replacement";
/**
 * The drill, defined independently of the runner. Each row: name, outcome, transaction source,
 * envelope signers, administrator consent signers (Soroban), contract function or operations.
 */
export const STEPS = [
  ["configure_multisig", OK, "admin", ["admin"], null, "setOptions"],
  ["upload", OK, "payer", ["payer"], null, "upload"],
  ["deploy", OK, "payer", ["payer"], [A, B], "create"],
  ["admit_one_signature", ONCHAIN, "payer", ["payer"], [A], "admit"],
  ["admit", OK, "payer", ["payer"], [A, B], "admit"],
  ["disable_envelope_one_signature", REJECTED, "admin", [A], null, "disable"],
  ["certify_first", OK, "payer", ["payer"], null, "certify"],
  ["certify_second", OK, "payer", ["payer"], null, "certify"],
  ["publish_policy", OK, "payer", ["payer"], [A, B], "publish_policy"],
  ["satisfies_first_initial", OK, "payer", ["payer"], null, "satisfies", true],
  ["replace_one_signature", REJECTED, "admin", [A], null, "setOptions"],
  ["replace_signer", OK, "admin", [A, B], null, "setOptions"],
  ["removed_signer_authorization", ONCHAIN, "payer", ["payer"], [A, C], "publish_policy"],
  ["removed_signer_envelope", REJECTED, "admin", [A, C], null, "disable"],
  ["replacement_authorization", OK, "payer", ["payer"], [A, D], "publish_policy"],
  ["revoke_one_signature", ONCHAIN, "payer", ["payer"], [A], "revoke"],
  ["revoke", OK, "payer", ["payer"], [A, D], "revoke"],
  ["satisfies_first_revoked", OK, "payer", ["payer"], null, "satisfies", false],
  ["satisfies_second_before_disable", OK, "payer", ["payer"], null, "satisfies", true],
  ["disable", OK, "payer", ["payer"], [B, D], "disable"],
  ["satisfies_second_disabled", OK, "payer", ["payer"], null, "satisfies", false],
  ["certify_after_disable", ONCHAIN, "payer", ["payer"], null, "certify"],
  ["lone_survivor_recovery", REJECTED, "admin", [A], null, "setOptions"],
  ["master_key_recovery", REJECTED, "admin", ["admin"], null, "setOptions"],
  ["lone_survivor_administration", ONCHAIN, "payer", ["payer"], [A], "revoke"],
];
/** Why the node says each on-ledger failure happened: contract error code and message. */
export const FAILURES = {
  admit_one_signature: [5, "signature weight is lower than threshold"],
  removed_signer_authorization: [5, "signer does not belong to account"],
  revoke_one_signature: [5, "signature weight is lower than threshold"],
  certify_after_disable: [6],
  lone_survivor_administration: [5, "signature weight is lower than threshold"],
};
/** The full export list of the Core V2 issuer. None of these can change the administrator. */
export const EXPORTS = ["__constructor", "admit", "certificate", "certify", "challenge_cancel", "challenge_commit",
  "challenge_create", "challenge_finish", "challenge_get", "challenge_model", "challenge_nonce", "challenge_result",
  "challenge_reveal", "challenge_submit", "context", "disable", "policy", "profile", "profile_active",
  "publish_policy", "revoke", "satisfies", "verify_atlas", "verify_ref"];

const ed25519 = (publicKey, message, signature) => Keypair.fromPublicKey(publicKey).verify(message, signature);

/** Each decorated signature must verify under exactly the named signers. */
function envelopeSigners(transaction, expected, accounts, name) {
  assert.equal(transaction.signatures.length, expected.length, name + " envelope signature count");
  const hash = transaction.hash();
  const found = transaction.signatures.map(({ signature }) => {
    const matches = Object.keys(accounts).filter(role => ed25519(accounts[role], hash, Buffer.from(signature.value ?? signature)));
    assert.equal(matches.length, 1, name + " envelope signature does not verify");
    return matches[0];
  });
  assert.deepEqual(found.sort(), [...expected].sort(), name + " envelope signers");
}

/** Verify one Soroban address consent and return the roles that signed it. */
export function consentSigners(entry, accounts, name) {
  const credentials = entry.credentials.value;
  const payload = createHash("sha256").update(
    buildAuthorizationEntryPreimage(entry, credentials.signatureExpirationLedger, Networks.TESTNET).toXDR()).digest();
  const signatures = scValToNative(credentials.signature);
  assert(Array.isArray(signatures) && signatures.length > 0, name + " consent is unsigned");
  const roles = signatures.map(({ public_key, signature }) => {
    const publicKey = StrKey.encodeEd25519PublicKey(Buffer.from(public_key));
    assert(ed25519(publicKey, payload, Buffer.from(signature)), name + " consent signature does not verify");
    const role = Object.keys(accounts).find(r => accounts[r] === publicKey);
    assert(role, name + " consent by an unknown key");
    return role;
  });
  assert.equal(new Set(roles).size, roles.length, name + " repeated signer");
  return roles.sort();
}

const resultType = step => {
  const result = xdr.TransactionResult.fromXDR(step.result, "base64");
  let body = result.result;
  if (body.type === "txFeeBumpInnerSuccess" || body.type === "txFeeBumpInnerFailed") body = body.value.result.result;
  const operations = body.type === "txSuccess" || body.type === "txFailed"
    ? body.value.map(op => op.type === "opInner" ? op.value.value.type : op.type) : [];
  return { code: body.type, operations };
};

function checkFailure(step, accounts, mode) {
  const [code, message] = FAILURES[step.name];
  assert.match(step.simulationError, code === 5 ? /Error\(Auth,/ : new RegExp("Error\\(Contract, #" + code + "\\)"),
    step.name + " simulated reason");
  // A public node may omit diagnostics; the local drill enables them.
  if (mode === "testnet" && step.ledgerErrors.length === 0) return;
  const events = step.ledgerErrors.map(value => xdr.DiagnosticEvent.fromXDR(value, "base64").event.body.value);
  const found = events.find(({ topics }) => topics[1]?.type === "scvError" &&
    topics[1].value.type === "sceContract" && topics[1].value.value === code);
  assert(found, step.name + " ledger reason");
  if (!message) return;
  const [text, ...detail] = scValToNative(found.data);
  assert.equal(text, message, step.name + " ledger reason");
  if (step.name === "removed_signer_authorization") {
    assert.equal(StrKey.encodeEd25519PublicKey(Buffer.from(detail[0])), accounts.signerC, "The refused signer is not the removed one");
  } else assert.deepEqual(detail.map(Number), [1, 2], step.name + " weight and threshold");
}

/** The ledger's account entry, as recorded, must match the expected signer set. */
function signerState(state, signers, accounts, master, thresholds, label) {
  shape(state, "ledger master low medium high signers");
  assert.deepEqual([state.master, state.low, state.medium, state.high], [master, ...thresholds], label + " thresholds");
  assert.deepEqual(state.signers.map(s => [s.key, s.weight]).sort(), signers.map(r => [accounts[r], 1]).sort(), label + " signers");
}

export function validateMultisigAdmin(receipt) {
  shape(receipt, "version scope mode network protocol source sourceClean accounts wasm steps completed " +
    "signerStates contract profile certificates policy");
  assert.equal(receipt.version, "zyronix-multisig-admin-v1");
  assert.equal(receipt.scope, "synthetic_development_setup");
  assert(["local", "testnet"].includes(receipt.mode));
  assert.equal(receipt.network, Networks.TESTNET);
  assert.match(receipt.source, /^[0-9a-f]{40}$/);
  assert.equal(typeof receipt.sourceClean, "boolean");
  if (receipt.mode === "testnet") assert.equal(receipt.sourceClean, true);
  assert.equal(receipt.completed, true);

  const { accounts } = receipt;
  shape(accounts, "payer admin modelOwner benchmarkOwner signerA signerB signerC replacement");
  assert(Object.values(accounts).every(key => StrKey.isValidEd25519PublicKey(key)));
  assert.equal(new Set(Object.values(accounts)).size, 8);
  shape(receipt.wasm, "hash bytes exports");
  digest(receipt.wasm.hash);
  assert.deepEqual(receipt.wasm.exports, EXPORTS, "Contract exports differ from the reviewed issuer");

  shape(receipt.signerStates, "initial replaced final");
  signerState(receipt.signerStates.initial, [A, B, C], accounts, 0, [2, 2, 2], "initial");
  signerState(receipt.signerStates.replaced, [A, B, D], accounts, 0, [2, 2, 2], "replaced");
  signerState(receipt.signerStates.final, [A, B, D], accounts, 0, [2, 2, 2], "final");

  assert.deepEqual(receipt.steps.map(step => step.name), STEPS.map(row => row[0]), "Steps are missing or reordered");
  const sha256 = values => sha(xdr.ScVal.scvVec(values).toXDR());
  const invoked = {};
  let ledger = 0, hostInstance;
  const hashes = new Set();
  for (const [index, [name, outcome, from, signers, consent, call, returns]] of STEPS.entries()) {
    const step = receipt.steps[index];
    const keys = ["name", "outcome", "hash", "envelope", "result", "ledger"];
    if (outcome === ONCHAIN) keys.push("simulationError", "ledgerErrors");
    if (call === "satisfies") keys.push("read", "returned");
    shape(step, keys.join(" "));
    assert.equal(step.outcome, outcome, name + " outcome");
    digest(step.hash);
    assert(!hashes.has(step.hash), name + " repeats a transaction");
    hashes.add(step.hash);
    assert(Number.isSafeInteger(step.ledger) && step.ledger >= ledger, name + " ledger order");
    ledger = step.ledger;
    if (outcome === ONCHAIN) checkFailure(step, accounts, receipt.mode);

    const { code, operations } = resultType(step);
    if (outcome === OK) assert.match(code, /^(txSuccess|txFeeBumpInnerSuccess)$/, name + " result");
    else if (outcome === ONCHAIN) {
      assert.equal(code, "txFailed", name + " result");
      assert.deepEqual(operations, ["invokeHostFunctionTrapped"], name + " failure kind");
    } else {
      // Every threshold is 2, so one signature already fails the transaction-level check.
      assert.equal(code, "txBadAuth", name + " was not an authorization rejection");
    }

    // The code upload envelope is left out for size. Its WASM hash is bound by the deployment.
    if (call === "upload") { assert.equal(step.envelope, null); continue; }
    const transaction = TransactionBuilder.fromXDR(step.envelope, Networks.TESTNET);
    assert.equal(hex(transaction.hash()), step.hash, name + " hash does not match its envelope");
    assert.equal(transaction.source, accounts[from], name + " source");
    envelopeSigners(transaction, signers, accounts, name);
    if (call === "setOptions") {
      assert(transaction.operations.every(op => op.type === "setOptions" && !op.source), name + " operations");
      const changes = transaction.operations.map(op => Object.fromEntries(Object.entries({
        master: op.masterWeight, low: op.lowThreshold, medium: op.medThreshold, high: op.highThreshold,
        signer: op.signer && [op.signer.ed25519PublicKey, op.signer.weight],
      }).filter(([, value]) => value !== undefined)));
      const add = role => ({ signer: [accounts[role], 1] });
      const expected = name === "configure_multisig" ? [add(A), add(B), add(C), { master: 0, low: 2, medium: 2, high: 2 }]
        : name.startsWith("replace") ? [add(D), { signer: [accounts[C], 0] }] : [{ master: 3 }];
      assert.deepEqual(changes, expected, name + " signer changes");
      continue;
    }

    assert.equal(transaction.operations.length, 1);
    const [operation] = transaction.operations;
    assert.equal(operation.type, "invokeHostFunction");
    assert(!operation.source);
    const auth = operation.auth ?? [];
    const addressed = auth.filter(entry => entry.credentials.type !== "sorobanCredentialsSourceAccount");
    const owners = {};
    let administrator;
    for (const entry of addressed) {
      const address = Address.fromScAddress(entry.credentials.value.address).toString();
      const roles = consentSigners(entry, accounts, name);
      if (address === accounts.admin) { assert.equal(administrator, undefined); administrator = { entry, roles }; }
      else owners[address] = { entry, roles };
    }
    assert.deepEqual(administrator?.roles ?? null, consent ? [...consent].sort() : null, name + " administrator consent");
    if (call === "admit") {
      assert.deepEqual(Object.keys(owners).sort(), [accounts.modelOwner, accounts.benchmarkOwner].sort(), name + " owners");
      assert.deepEqual(owners[accounts.modelOwner].roles, ["modelOwner"]);
      assert.deepEqual(owners[accounts.benchmarkOwner].roles, ["benchmarkOwner"]);
    } else assert.deepEqual(owners, {}, name + " unexpected consent");

    const { func } = operation;
    if (call === "create") {
      assert.equal(func.type, "hostFunctionTypeCreateContractV2");
      const create = func.value;
      assert.equal(hex(create.executable.value.value ?? create.executable.value), receipt.wasm.hash, "Deployed code differs");
      assert.equal(create.constructorArgs.length, 1);
      assert.equal(Address.fromScVal(create.constructorArgs[0]).toString(), accounts.admin, "Constructor administrator");
      const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
        networkId: createHash("sha256").update(Networks.TESTNET).digest(), contractIdPreimage: create.contractIdPreimage,
      }));
      assert.equal(StrKey.encodeContract(createHash("sha256").update(preimage.toXDR()).digest()), receipt.contract, "Contract ID");
      const fn = administrator.entry.rootInvocation.function.value;
      assert.equal(Address.fromScAddress(fn.contractAddress).toString(), receipt.contract);
      assert.equal(fn.functionName.toString(), "__constructor");
      hostInstance = true;
      continue;
    }
    assert(hostInstance);
    const invocation = func.value;
    assert.equal(Address.fromScAddress(invocation.contractAddress).toString(), receipt.contract, name + " target");
    assert.equal(invocation.functionName.toString(), call, name + " function");
    for (const { rootInvocation } of addressed) {
      assert.equal(rootInvocation.function.value.toXDR("base64"), invocation.toXDR("base64"), name + " consent for another call");
      assert.equal(rootInvocation.subInvocations.length, 0);
    }
    invoked[name] = invocation.args;
    if (call === "satisfies") {
      assert.equal(step.read, true);
      assert.equal(step.returned, returns, name + " returned value");
      // The result commits to the return value and the events, and satisfies emits none.
      const preimage = new xdr.InvokeHostFunctionSuccessPreImage({ returnValue: xdr.ScVal.scvBool(returns), events: [] });
      const result = xdr.TransactionResult.fromXDR(step.result, "base64");
      assert.equal(Buffer.from(result.result.value[0].value.value.value.value).toString("hex"),
        sha(preimage.toXDR()), name + " result does not commit to the returned value");
    }
  }

  // IDs and arguments agree across the drill.
  const admission = invoked.admit[0];
  assert.equal(sha256([xdr.ScVal.scvSymbol("ZPROFV2"), admission]), receipt.profile, "Profile ID");
  const same = (a, b, message) => assert.deepEqual(a.map(v => v.toXDR("base64")), b.map(v => v.toXDR("base64")), message);
  same(invoked.admit_one_signature, invoked.admit, "The refused admission differs from the accepted one");
  const bytesOf = value => hex(value.value.value ?? value.value);
  assert.equal(bytesOf(invoked.disable[0]), receipt.profile);
  assert.equal(bytesOf(invoked.disable_envelope_one_signature[0]), receipt.profile);
  assert.equal(bytesOf(invoked.removed_signer_envelope[0]), receipt.profile);
  shape(receipt.certificates, "first second");
  for (const [which, step] of [["first", "certify_first"], ["second", "certify_second"]]) {
    const [profile, subject, , , nonce] = invoked[step];
    assert.equal(bytesOf(profile), receipt.profile);
    assert.equal(Address.fromScVal(subject).toString(), accounts.payer);
    assert.equal(sha256([xdr.ScVal.scvSymbol("ZCERTV2"), profile, subject, nonce]), receipt.certificates[which], "Certificate ID");
  }
  assert.notEqual(receipt.certificates.first, receipt.certificates.second);
  assert.equal(bytesOf(invoked.certify_after_disable[0]), receipt.profile);
  assert.equal(sha256([xdr.ScVal.scvSymbol("ZPOLV2"), invoked.publish_policy[0]]), receipt.policy, "Policy ID");
  same(invoked.removed_signer_authorization, invoked.replacement_authorization, "The signer comparison used another call");
  for (const step of STEPS.filter(row => row[5] === "satisfies").map(row => row[0])) {
    const [policy, certificate, subject] = invoked[step];
    assert.equal(bytesOf(policy), receipt.policy, step);
    assert.equal(bytesOf(certificate), receipt.certificates[step.includes("first") ? "first" : "second"], step);
    assert.equal(Address.fromScVal(subject).toString(), accounts.payer, step);
  }
  for (const step of ["revoke", "revoke_one_signature"]) assert.equal(bytesOf(invoked[step][0]), receipt.certificates.first, step);
  assert.equal(bytesOf(invoked.lone_survivor_administration[0]), receipt.certificates.second);
  return { steps: STEPS.length, contract: receipt.contract };
}

/** Ask a node about every step. Rejected envelopes must still be unknown to it. */
export async function compareWithNetwork(receipt, server) {
  assert.equal((await server.getNetwork()).passphrase, Networks.TESTNET);
  for (const step of receipt.steps) {
    const found = await server.getTransaction(step.hash);
    if (step.outcome === REJECTED) {
      assert.equal(found.status, "NOT_FOUND", step.name + " is on the ledger");
      continue;
    }
    assert.equal(found.status, step.outcome === OK ? "SUCCESS" : "FAILED", step.name + " on the node (it may be past retention)");
    assert.equal(found.ledger, step.ledger, step.name + " ledger");
    assert.equal(found.resultXdr.toXDR("base64"), step.result, step.name + " result");
    if (step.envelope) assert.equal(found.envelopeXdr.toXDR("base64"), step.envelope, step.name + " envelope");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [path, online, ...extra] = process.argv.slice(2);
  if (!path || (online && online !== "--rpc") || extra.length) throw Error("usage: node validate-multisig-admin.mjs RECEIPT [--rpc]");
  const receipt = JSON.parse(readFileSync(path, "utf8"));
  const summary = validateMultisigAdmin(receipt);
  console.log(`Offline consistency: ${summary.steps} steps, contract ${summary.contract}, ${receipt.mode} receipt.`);
  if (online) {
    const local = receipt.mode === "local";
    const endpoint = local ? new URL(process.env.ZYRONIX_RPC_URL) : new URL(TESTNET_RPC);
    if (local) assert.equal(endpoint.hostname, "127.0.0.1", "A local receipt is checked against a loopback node");
    await compareWithNetwork(receipt, new rpc.Server(endpoint.toString(), { allowHttp: local }));
    console.log("Node comparison: statuses, ledgers, results and envelopes match.");
  }
}
