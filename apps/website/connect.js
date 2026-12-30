import { evaluateCapability, permits } from "../../packages/connect/src/decision.js";
import { parseConfig } from "../../packages/connect/src/config.js";
import { checkIntegrity } from "../../packages/connect/src/evidence.js";
import { explainReason } from "../../packages/connect/src/reasons.js";

const TONE = { allowed: "good", denied: "bad", indeterminate: "" };
const FILE_LIMIT = 17 * 1024 * 1024;

export function mountConnect({ renderFacts, clearFacts, status, release }) {
  const form = document.getElementById("connect-form"), evidence = document.getElementById("connect-evidence");
  const reasons = document.getElementById("connect-reasons"), button = document.getElementById("connect-run");
  const field = (name, owner = form) => owner.elements.namedItem(name);
  let serial = 0;

  function reset() {
    serial++;
    button.disabled = false;
    clearFacts("connect-facts");
    reasons.replaceChildren();
    reasons.hidden = true;
    status("connect-status", "Provide trusted configuration and a passport to check.");
  }
  function show(decision, usable) {
    const { observed } = decision;
    renderFacts("connect-facts", [
      ["Outcome", decision.outcome],
      ["Data", "Live read of Stellar Testnet"],
      ["Usable now", usable ? "Yes, until it expires" : decision.outcome === "allowed" ? "No. A saved decision expires, so evaluate again." : "No"],
      ["Passport status", decision.credential.status.replace("_", " ")],
      ["Observed ledgers", observed.from_ledger === null ? "None" : `${observed.from_ledger} to ${observed.to_ledger}`],
      ["Policy", decision.policy.id], ["Decision ID", decision.decision_id],
    ]);
    reasons.replaceChildren(...decision.reasons.map(code => {
      const item = document.createElement("li"), { meaning, next_step } = explainReason(code);
      item.textContent = `${code}: ${meaning} ${next_step}`;
      return item;
    }));
    reasons.hidden = false;
    status("connect-status", { allowed: "Allowed at the observed ledger.", denied: "Denied.", indeterminate: "Indeterminate. Treat this as a refusal." }[decision.outcome], TONE[decision.outcome]);
  }

  reset();
  form.addEventListener("input", reset);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    reset();
    const current = serial;
    button.disabled = true;
    try {
      const [file] = field("config").files;
      if (!file?.size || file.size > 32768) throw Error("Invalid configuration");
      const config = parseConfig(JSON.parse(await file.text()));
      if (current !== serial) return;
      const request = { subject: field("subject").value.trim(), passport: field("passport").value.trim() };
      status("connect-status", "Reading Stellar Testnet…");
      document.getElementById("connect-status").focus({ preventScroll: true });
      const decision = await evaluateCapability(request, { config, endpoint: new URL("https://soroban-testnet.stellar.org"), mode: "testnet" });
      const usable = await permits(decision, request, "testnet");
      if (current === serial) show(decision, usable);
    } catch {
      if (current === serial) status("connect-status", "No decision could be made. Treat this as a refusal.", "bad");
    } finally {
      if (current === serial) release(button);
    }
  });
  evidence.addEventListener("input", () => status("connect-evidence-status", ""));
  evidence.addEventListener("submit", async event => {
    event.preventDefault();
    const [file] = field("file", evidence).files, say = (text, tone) => status("connect-evidence-status", text, tone);
    if (!file || file.size > FILE_LIMIT) return say("Choose a file of up to 17 MiB.", "bad");
    try {
      const report = await checkIntegrity(new Uint8Array(await file.arrayBuffer()), field("digest", evidence).value.trim());
      if (report.status === "match") say("The bytes match. Integrity only: no proof, ledger or permission was checked.", "good");
      else say(`The bytes do not match. This file has SHA-256 ${report.sha256}`, "bad");
    } catch { say("Enter the expected SHA-256 as 64 lowercase hex characters.", "bad"); }
  });
  document.getElementById("privacy-clear").addEventListener("click", () => { evidence.reset(); form.reset(); status("connect-evidence-status", ""); reset(); });
}
