import { StrKey } from "@stellar/stellar-sdk";
import { BlsClient } from "../../sdk/typescript/src/bls.js";

// These trust pins are part of the reviewed website source, not read from the
// downloaded receipt. The deployments are experimental Testnet evidence only.
const PIN = Object.freeze({
  issuer: "CCVVTQIOKMBOTWPUSLOH44BSIHTUS6IQR7MIB436DDVIUKWCHUEHF2CA",
  issuerWasm: "6dfd6997aa96913cab19718fec4c0c3a44df8b3290e9dc62811d06c0ae368650",
  gate: "CA53CFD7V5HC74ELC424DYJXEKM542SASS5VS2HR54YGIEWVRSERQZYR",
  gateWasm: "714bb030d5240fa4984c69ea7ce260ce11ed4f1e1e43feb0e9b6268d7d01dbb7",
  relation: "atlas16-bls12-381-threshold-v1",
});

const form = document.querySelector("#live-check");
const account = form.elements.subject;
const run = form.querySelector("button[type=submit]");
const status = document.querySelector("#live-status");
const facts = document.querySelector("#live-facts");
const txStatus = document.querySelector("#transaction-status");

function report(message, tone = "") {
  status.textContent = message;
  status.dataset.tone = tone;
}

function rows(target, values) {
  target.replaceChildren(...values.map(([label, value]) => {
    const item = document.createElement("div");
    const term = document.createElement("dt");
    const detail = document.createElement("dd");
    term.textContent = label;
    detail.textContent = String(value);
    item.append(term, detail);
    return item;
  }));
  target.hidden = false;
}

async function readReceipt() {
  const response = await fetch("../v86-testnet.json", { cache: "no-store" });
  if (!response.ok) throw new Error("Recorded receipt unavailable");
  const receipt = await response.json();
  if (receipt.network !== "testnet" || receipt.completed !== true ||
      receipt.scope !== "synthetic_development_setup" || receipt.relation !== PIN.relation ||
      receipt.contract !== PIN.issuer || receipt.wasm_sha256 !== PIN.issuerWasm ||
      receipt.gate !== PIN.gate || receipt.gate_wasm_sha256 !== PIN.gateWasm ||
      receipt.revoked_denied !== true || receipt.gate_revoked_denied !== true) {
    throw new Error("Receipt does not match the website’s independently configured pins");
  }
  return receipt;
}

async function transaction(hash) {
  const response = await fetch("https://soroban-testnet.stellar.org/", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: { hash } }),
  });
  if (!response.ok) throw new Error(`RPC returned HTTP ${response.status}`);
  const body = await response.json();
  if (body.error || !body.result || typeof body.result.status !== "string" ||
      !Number.isInteger(body.result.ledger)) {
    throw new Error("RPC could not confirm a recorded transaction result");
  }
  return body.result;
}

// A subject edit invalidates the whole read, even if the same address is retyped.
let revision = 0;
account.addEventListener("input", () => {
  revision++;
  account.setCustomValidity("");
  run.disabled = false;
  for (const panel of [facts, txStatus]) {
    panel.hidden = true;
    panel.replaceChildren();
  }
  report("Check the entered subject to read its current Testnet policy.");
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const subject = account.value.trim();
  if (!StrKey.isValidEd25519PublicKey(subject) && !StrKey.isValidContract(subject)) {
    account.setCustomValidity("Enter a valid Stellar G… or C… address.");
    account.reportValidity();
    return;
  }
  account.setCustomValidity("");
  const check = ++revision;
  run.disabled = true;
  facts.hidden = true;
  txStatus.hidden = true;
  report("Checking the exact Testnet, pinned issuer code, certificate and policy…");
  try {
    const receipt = await readReceipt();
    if (check !== revision) return;
    const client = new BlsClient(PIN.issuer, receipt.source);
    await client.assertIssuer(PIN.issuerWasm);
    const [latest, certificate, policy] = await Promise.all([
      client.server.getLatestLedger(),
      client.blsCertificate(receipt.certificate),
      client.blsPolicy(receipt.policy),
    ]);
    if (!certificate || !policy) throw new Error("Certificate or policy state is unavailable");
    const [profileActive, allowed] = await Promise.all([
      client.profileActive(certificate.profile),
      client.blsSatisfies(receipt.policy, receipt.certificate, subject),
    ]);
    if (check !== revision) return;
    const consistent = certificate.profile === policy.profile &&
      certificate.subject === subject && certificate.subject === receipt.stored.subject && certificate.metric >= policy.minimum;
    const authorized = allowed === true && !certificate.revoked && profileActive && consistent;
    rows(facts, [
      ["RPC network", "Stellar Testnet"],
      ["Observed ledger", latest.sequence.toLocaleString("en")],
      ["Pinned issuer WASM", "Matched"],
      ["Certificate", receipt.certificate],
      ["Relation", PIN.relation],
      ["Expected subject", subject],
      ["Certificate state", certificate.revoked ? "Revoked" : "Not revoked"],
      ["Profile", profileActive ? "Active" : "Disabled"],
      ["Policy result", authorized ? "Satisfied at this read" : "Denied"],
      ["Scope", "A live Testnet read of one experimental development setup"],
    ]);
    report(authorized
      ? "This exact subject currently satisfies the pinned Testnet policy at the observed ledger. It is not production authorization."
      : "The pinned Testnet policy denied this subject. Historical certification does not override current state.", authorized ? "good" : "bad");
    txStatus.textContent = "Checking the recorded certification, consumer and revocation transactions…";
    txStatus.hidden = false;
    const entries = [
      ["Certification", receipt.transactions.certify],
      ["Consumer action", receipt.transactions.gate_submit],
      ["Revocation", receipt.transactions.revoke],
    ];
    const results = await Promise.all(entries.map(([, item]) => transaction(item.hash)));
    if (check !== revision) return;
    rows(txStatus, entries.map(([label, item], index) => [
      label, `${results[index].status} · ledger ${results[index].ledger} · ${item.hash}`,
    ]));
  } catch (error) {
    if (check !== revision) return;
    if (!txStatus.hidden) {
      txStatus.textContent = "Recorded transaction history unavailable. The live policy result above is separate.";
      return;
    }
    report(error instanceof Error ? `${error.message}. No authorization established.` : "Live evidence unavailable. No authorization established.", "bad");
  } finally {
    if (check === revision) run.disabled = false;
  }
});
