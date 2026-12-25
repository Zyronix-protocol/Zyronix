// Extend the expiry of every ledger entry behind the recorded Testnet delegation exercise.
// Simulates by default. --submit signs with a disposable Friendbot account whose key stays in memory.
// Extending changes how long entries stay live. It grants nothing and edits no record.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import {
  Address, BASE_FEE, Keypair, Networks, Operation, SorobanDataBuilder, StrKey, TransactionBuilder, rpc, xdr,
} from "@stellar/stellar-sdk";

const [ledgers, cap, mode, output, ...extra] = process.argv.slice(2);
const submit = mode === "--submit";
const extendTo = Number(ledgers), limit = Number(cap);
if (extra.length || !Number.isSafeInteger(extendTo) || extendTo < 1 || extendTo > 3_000_000 ||
    !Number.isSafeInteger(limit) || limit < 1 || limit > 0xffffffff || (submit ? !output : mode !== undefined)) {
  throw Error("usage: node scripts/renew-delegation-testnet.mjs EXTEND_TO_LEDGERS MAX_STROOPS_PER_TX [--submit NEW_RECEIPT]");
}
const recorded = JSON.parse(readFileSync(new URL("../docs/deployments/delegation-testnet.json", import.meta.url), "utf8"));
assert.equal(recorded.exercise, "review_delegation_v1");
assert.equal(recorded.completed, true);
const { trust, alternate_target: alternate, grants } = recorded.delegation;

const bytes = value => { assert.match(value, /^[0-9a-f]{64}$/); return xdr.ScVal.scvBytes(Buffer.from(value, "hex")); };
const data = (contract, key) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
  contract: Address.fromString(contract).toScAddress(), key, durability: xdr.ContractDataDurability.persistent }));
const tagged = (contract, tag, ...values) => data(contract, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(tag), ...values]));
const code = hash => xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, "hex") }));
const instance = contract => data(contract, xdr.ScVal.scvLedgerKeyContractInstance());

const passports = [...new Set(Object.values(grants).map(grant => grant.record.scope.passport))];
const accepted = grants.accepted.record.scope;
/** One transaction per contract. Certificates are read from the passport records themselves. */
const groups = {
  issuer: { code: code(trust.issuerWasm), instance: instance(trust.issuer),
    profile: tagged(trust.issuer, "Profile", bytes(recorded.profile)), policy: tagged(trust.issuer, "Policy", bytes(trust.policy)) },
  registry: { code: code(trust.registryWasm), instance: instance(trust.registry),
    ...Object.fromEntries(passports.map((id, i) => [`passport_${i + 1}`, tagged(trust.registry, "Passport", bytes(id))])) },
  delegation: { code: code(trust.targetWasm), instance: instance(trust.target), alternate_instance: instance(alternate),
    ...Object.fromEntries(Object.entries(grants).map(([name, grant]) => [`grant_${name}`, tagged(trust.target, "Grant", bytes(grant.id))])),
    review: tagged(trust.target, "Review", Address.fromString(accepted.subject).toScVal(), bytes(accepted.action)) },
};
const pins = { issuer: trust.issuerWasm, registry: trust.registryWasm, delegation: trust.targetWasm };
const digest = value => createHash("sha256").update(value).digest("hex");

const server = new rpc.Server("https://soroban-testnet.stellar.org", { timeout: 30_000 });
/** Only for reads and simulation. A submission is never repeated with a new envelope. */
async function retry(call) {
  for (let attempt = 0; ; attempt++) {
    try { return await call(); } catch (error) {
      if (attempt >= 7) throw error;
      await new Promise(done => setTimeout(done, 3000));
    }
  }
}
let floor = 0;
async function inspect(name) {
  const keys = groups[name];
  const response = await retry(async () => {
    const value = await server.getLedgerEntries(...Object.values(keys));
    if (value.latestLedger < floor) throw Error("RPC is behind ledger " + floor);
    return value;
  });
  const found = new Map(response.entries.map(entry => [entry.key.toXDR("base64"), entry]));
  const entries = {};
  for (const [label, key] of Object.entries(keys)) {
    const entry = found.get(key.toXDR("base64"));
    assert(entry, `${name} ${label} is not in the ledger response`);
    assert(entry.liveUntilLedgerSeq >= response.latestLedger, `${name} ${label} is archived; restore it first`);
    if (label.endsWith("instance")) {
      const executable = entry.val.value.val.instance.executable;
      assert.equal(executable.type, "contractExecutableWasm");
      assert.equal(Buffer.from(executable.wasmHash.value).toString("hex"), pins[name], `${name} executable differs from its pin`);
    }
    entries[label] = { key_sha256: digest(key.toXDR()), value_sha256: digest(entry.val.toXDR()), live_until: entry.liveUntilLedgerSeq };
  }
  return { ledger: response.latestLedger, entries, found };
}

const network = await retry(() => server.getNetwork());
assert.equal(network.passphrase, Networks.TESTNET, "RPC does not use the exact Testnet passphrase");

// Passport records name their certificates, so no certificate ID is guessed.
const registry = await inspect("registry");
for (const [i] of passports.entries()) {
  const entry = registry.found.get(groups.registry[`passport_${i + 1}`].toXDR("base64"));
  const ids = [];
  (function visit(value) {
    if (value.type === "scvMap") for (const item of value.value) {
      const name = item.key.type === "scvSymbol" ? item.key.value.toString() : "";
      if (name === "certificate" && item.val.type === "scvBytes") ids.push(Buffer.from(item.val.value.value ?? item.val.value).toString("hex"));
      else visit(item.val);
    }
    if (value.type === "scvVec") value.value.forEach(visit);
  })(entry.val.value.val);
  assert.equal(ids.length, 1, "Passport record does not name exactly one certificate");
  groups.issuer[`certificate_${i + 1}`] = tagged(trust.issuer, "Certificate", bytes(ids[0]));
}

const signer = submit ? Keypair.random() : undefined;
const source = signer?.publicKey() ?? recorded.source;
assert(StrKey.isValidEd25519PublicKey(source));
const report = { exercise: "delegation_storage_renewal_v1", network: "testnet", protocol: network.protocolVersion,
  deployment: "docs/deployments/delegation-testnet.json", payer: source, extend_to: extendTo, renewals: {}, completed: false };
const save = first => { if (submit) writeFileSync(output, JSON.stringify(report, null, 2) + "\n", { flag: first ? "wx" : "w" }); };
save(true);
if (signer) {
  await retry(async () => {
    if (await server.getAccount(source).then(() => true, () => false)) return;
    const faucet = await fetch("https://friendbot.stellar.org/?addr=" + source, { signal: AbortSignal.timeout(30_000), redirect: "error" });
    if (!faucet.ok) throw Error("Friendbot returned HTTP " + faucet.status);
    await server.getAccount(source);
  });
}

let sequence = 0n;
for (const name of Object.keys(groups)) {
  const { found, ...before } = await inspect(name);
  const keys = Object.values(groups[name]);
  const account = await retry(async () => {
    const value = await server.getAccount(source);
    if (BigInt(value.sequenceNumber()) < sequence) throw Error("RPC account is stale");
    return value;
  });
  const draft = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .setSorobanData(new SorobanDataBuilder().setFootprint(keys, []).build())
    .addOperation(Operation.extendFootprintTtl({ extendTo })).setTimeout(180).build();
  const simulation = await retry(() => server.simulateTransaction(draft));
  assert(!rpc.Api.isSimulationError(simulation), `${name} simulation failed: ${simulation.error}`);
  assert(!rpc.Api.isSimulationRestore(simulation), `${name} needs restoration`);
  const footprint = simulation.transactionData.build().resources.footprint;
  const sorted = list => list.map(key => key.toXDR("base64")).sort();
  assert.deepEqual(sorted(footprint.readOnly), sorted(keys), `${name} simulation changed the footprint`);
  assert.equal(footprint.readWrite.length, 0);
  const tx = rpc.assembleTransaction(draft, simulation).build();
  assert(Number(tx.fee) <= limit, `${name} fee ${tx.fee} exceeds the cap ${limit}`);
  const expiries = Object.values(before.entries).map(entry => entry.live_until);
  console.error(`${name}: ${keys.length} entries, expiry ${Math.min(...expiries)}-${Math.max(...expiries)} at ledger ${before.ledger}, fee bid ${tx.fee}`);
  report.renewals[name] = { fee_bid_stroops: tx.fee, before };
  if (!submit) continue;

  tx.sign(signer);
  const hash = Buffer.from(tx.hash()).toString("hex");
  report.renewals[name].hash = hash;
  save();
  // Resending this exact envelope is safe: its sequence number applies at most once.
  const sent = await retry(async () => {
    const value = await server.sendTransaction(tx);
    if (value.status === "TRY_AGAIN_LATER") throw Error("RPC asked to retry");
    return value;
  });
  assert(["PENDING", "DUPLICATE"].includes(sent.status), `${name} submission returned ${sent.status}`);
  const result = await retry(async () => {
    const value = await server.pollTransaction(hash, { attempts: 30 });
    if (value.status === "NOT_FOUND") throw Error("Not confirmed yet: " + hash);
    return value;
  });
  assert.equal(result.status, "SUCCESS", `${name} ${hash} returned ${result.status}`);
  floor = result.ledger;
  sequence = BigInt(tx.sequence);
  const { found: _found, ...after } = await inspect(name);
  for (const [label, entry] of Object.entries(after.entries)) {
    const old = before.entries[label];
    assert.equal(entry.key_sha256, old.key_sha256);
    assert.equal(entry.value_sha256, old.value_sha256, `${name} ${label} changed value`);
    assert(entry.live_until >= result.ledger + extendTo, `${name} ${label} was not extended`);
  }
  Object.assign(report.renewals[name], { ledger: result.ledger, fee_charged_stroops: result.resultXdr.feeCharged.toString(), after });
  save();
  console.error(`${name}: confirmed ${hash} at ledger ${result.ledger}`);
}
report.completed = submit;
save();
if (!submit) console.log(JSON.stringify(report, null, 2));
