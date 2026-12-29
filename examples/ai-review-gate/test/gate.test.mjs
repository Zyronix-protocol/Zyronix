import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { addInference, createFixtureState, fixtureConfig, fixtureKey, label, startFixture } from "../../../dist/packages/connect/src/fixture.js";
import { runConformance } from "../../../dist/packages/connect/src/conformance.js";
import { runDemo, syntheticSubmission } from "../../../dist/examples/ai-review-gate/src/demo.js";
import { GateError, ReviewGate, signSubmission } from "../../../dist/examples/ai-review-gate/src/gate.js";
import { serve } from "../../../dist/examples/ai-review-gate/src/server.js";
import { Store, TRANSITIONS } from "../../../dist/examples/ai-review-gate/src/store.js";
import adapter from "../conformance-adapter.mjs";

const limits = { requestMs: 1_000, totalMs: 10_000, responseBytes: 1024 * 1024, attempts: 1, retryMs: 10 };
async function gated(run, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), "zyronix-gate-")), path = join(directory, "gate.db");
  const fixture = await createFixtureState(), ledger = await startFixture(fixture.state), stores = [], clock = { offset: 0 };
  const open = (more = {}) => {
    const store = new Store(path);
    stores.push(store);
    return { store, gate: new ReviewGate(store, { config: fixtureConfig, endpoint: ledger.rpcUrl, mode: "fixture", limits, retryMs: 1_000, maxAttempts: 3,
      now: () => Date.now() + clock.offset, ...options, ...more }) };
  };
  try { return await run({ fixture, ledger, clock, open, ...open() }); }
  finally { stores.forEach(store => store.close()); await ledger.close(); rmSync(directory, { recursive: true }); }
}
const agent = fixtureKey("agent");
const code = expected => error => error instanceof GateError && error.code === expected;

test("the demonstration accepts, refuses and holds as documented", async () => {
  const { results, published } = await runDemo(() => {});
  assert.deepEqual(results.map(r => [r.status, r.state, r.reasons]), [
    [200, "accepted", "policy_satisfied"], [200, "accepted", "policy_satisfied"], [409, "conflict", ""], [401, "unauthenticated", ""],
    [403, "denied", "passport_revoked"], [403, "denied", "inference_negative"], [403, "denied", "inference_missing"],
    [202, "held", "dependency_unavailable"], [200, "accepted", "policy_satisfied"]]);
  assert.equal(published, 2);
});

test("the application passes the whole conformance suite", async () => {
  const report = await runConformance(adapter);
  assert.deepEqual(report.cases.filter(c => c.status === "failed"), []);
  assert.deepEqual(report.cases.filter(c => c.group === "application").map(c => c.status), Array(5).fill("passed"));
});

test("conformance replay retains the signed expiry across a clock tick", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const fixture = await createFixtureState();
  const ledger = await startFixture(fixture.state);
  try {
    const app = await adapter.startApplication({
      rpcUrl: ledger.rpcUrl.href, config: fixtureConfig,
      addInference: async request => {
        const exists = [...fixture.state.receipts.values()].some(row => row.request.nonce === request.nonce);
        if (!exists) await addInference(fixture.state, request);
      },
    });
    try {
      const request = { subject: fixture.subject, passport: fixture.passports.valid };
      const first = await app.submit("retry", request);
      assert.equal(first.status, "accepted");
      t.mock.timers.tick(2000);
      assert.deepEqual(await app.submit("retry", request), first);
      assert.equal(await app.effects(), 1);
    } finally {
      await app.stop();
    }
  } finally {
    await ledger.close();
  }
});

test("two processes sharing the database publish a request once", () => gated(async ({ fixture, open, gate, store }) => {
  const other = open().gate, submission = await syntheticSubmission(fixture, "race");
  const records = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? gate : other).submit(submission)));
  assert.equal(records.filter(r => !r.duplicate).length, 1);
  assert.equal(store.published().length, 1);
  assert.equal(gate.record(submission.subject, submission.request_id).attempts, 1);
}));

test("records describe an application decision, not an on-chain acceptance", () => gated(async ({ fixture, gate }) => {
  const record = await gate.submit(await syntheticSubmission(fixture, "scope"));
  assert.deepEqual([record.state, record.published, record.scope, record.on_chain_acceptance], ["accepted", true, "application_only", null]);
}));

test("unauthenticated and altered requests leave no trace", () => gated(async ({ fixture, gate, store, ledger }) => {
  const good = await syntheticSubmission(fixture, "auth");
  for (const change of [s => { s.content = label("other"); }, s => { s.passport = fixture.passports.revoked; }, s => { s.inference.expires_at++; },
    s => { s.expires_at++; }, s => { s.signature = "0".repeat(128); }]) {
    const altered = structuredClone(good);
    change(altered);
    await assert.rejects(gate.submit(altered), code("unauthenticated"));
  }
  const { signature: _, ...unsigned } = good;
  await assert.rejects(gate.submit(signSubmission({ ...fixtureConfig, application: fixtureConfig.registry }, unsigned, agent)), code("unauthenticated"), "signed for another application");
  for (const bad of [null, [], {}, { ...good, outcome: "allowed" }, { ...good, inference: null }, { ...good, request_id: "1" }, { ...good, signature: undefined }]) {
    await assert.rejects(gate.submit(bad), code("malformed"));
  }
  assert.equal(store.get(good.subject, good.request_id), null);
  assert.equal(ledger.calls.length, 0);
  assert.equal((await gate.submit(good)).state, "accepted", "the ID was not used up");
}));

test("a reused request ID with other content is a conflict", () => gated(async ({ fixture, gate, store }) => {
  const { signature: _, ...first } = await syntheticSubmission(fixture, "conflict");
  await gate.submit(signSubmission(fixtureConfig, first, agent));
  await assert.rejects(gate.submit(signSubmission(fixtureConfig, { ...first, content: label("second") }, agent)), code("conflict"));
  assert.equal(store.published().length, 1);
}));

test("an inference for other content is not accepted", () => gated(async ({ fixture, gate }) => {
  const { signature: _, ...first } = await syntheticSubmission(fixture, "bound");
  const record = await gate.submit(signSubmission(fixtureConfig, { ...first, request_id: label("another"), content: label("swapped") }, agent));
  assert.deepEqual([record.state, record.decision.reasons], ["denied", ["inference_mismatch"]]);
}));

test("requests must be current", () => gated(async ({ fixture, gate, clock }) => {
  const { signature: _, ...s } = await syntheticSubmission(fixture, "time"), now = Math.floor(Date.now() / 1000);
  for (const expires_at of [now - 1, now + 7_200]) await assert.rejects(gate.submit(signSubmission(fixtureConfig, { ...s, expires_at }, agent)), code("expired"));
  clock.offset = 0;
}));

test("outages hold a request, with bounded and spaced retries", () => gated(async ({ fixture, gate, store, clock, ledger }) => {
  fixture.state.faults.authorized = "http-500";
  const s = await syntheticSubmission(fixture, "outage");
  assert.deepEqual([(await gate.submit(s)).state, gate.record(s.subject, s.request_id).attempts], ["held", 1]);
  const before = ledger.calls.length;
  await gate.submit(s);
  assert.equal(await gate.retryDue(), 0);
  assert.equal(ledger.calls.length, before, "nothing is retried before its delay");
  clock.offset += 1_100;
  assert.equal(await gate.retryDue(), 1);
  clock.offset += 1_100;
  assert.equal(await gate.retryDue(), 0, "the second delay is longer");
  clock.offset += 1_000;
  await gate.retryDue();
  assert.deepEqual([gate.record(s.subject, s.request_id).state, gate.record(s.subject, s.request_id).attempts], ["abandoned", 3]);
  delete fixture.state.faults.authorized;
  clock.offset += 60_000;
  assert.equal((await gate.submit(s)).state, "abandoned", "a final state stays final");
  assert.equal(store.published().length, 0);
}));

test("a held request is abandoned once it expires", () => gated(async ({ fixture, gate, store, clock }) => {
  fixture.state.faults.authorized = "http-500";
  const s = await syntheticSubmission(fixture, "late");
  await gate.submit(s);
  delete fixture.state.faults.authorized;
  clock.offset += 700_000;
  await gate.retryDue();
  assert.equal(gate.record(s.subject, s.request_id).state, "abandoned");
  assert.equal(store.published().length, 0);
}));

test("a crash during evaluation is recovered without a second effect", () => gated(async ({ fixture, gate, store, open, clock }) => {
  const s = await syntheticSubmission(fixture, "crash"), { signature: _, ...body } = s;
  store.register({ subject: s.subject, request_id: s.request_id, digest: (await import("../../../dist/examples/ai-review-gate/src/gate.js")).submissionDigest(fixtureConfig, body).toString("hex"), body: JSON.stringify(s) }, Date.now());
  const lost = store.claim(s.subject, s.request_id, Date.now(), 1_000);
  assert.equal((await gate.submit(s)).state, "evaluating", "the lease is respected");
  clock.offset += 2_000;
  const restarted = open().gate;
  assert.equal(await restarted.retryDue(), 1);
  assert.equal(restarted.record(s.subject, s.request_id).state, "accepted");
  // The first worker wakes up late. Its attempt number no longer matches.
  assert.equal(store.finish(s.subject, s.request_id, lost, "accepted", { decision: null, publish: { content: s.content, decisionId: "x" } }, Date.now()), false);
  assert.equal(store.published().length, 1);
}));

test("only declared transitions exist, and publishing requires acceptance", () => gated(async ({ store }) => {
  for (const final of ["accepted", "denied", "abandoned"]) assert.deepEqual(TRANSITIONS[final], []);
  assert.throws(() => store.finish("a", "b", 1, "denied", { decision: null, publish: { content: "c", decisionId: "d" } }, 1), /Invalid transition/);
  assert.throws(() => store.finish("a", "b", 1, "accepted", { decision: null }, 1), /Invalid transition/);
}));

test("the HTTP front limits what it accepts", () => gated(async ({ gate, fixture }) => {
  const app = await serve(gate);
  const post = (body, headers = { "content-type": "application/json" }) => fetch(app.url + "/reviews", { method: "POST", headers, body });
  try {
    assert.equal((await post("{")).status, 400);
    assert.equal((await post("x".repeat(9_000))).status, 413);
    assert.equal((await post("{}", { "content-type": "text/plain" })).status, 415);
    assert.equal((await fetch(app.url + "/admin")).status, 404);
    const foreign = await new Promise((done, reject) => httpRequest(app.url + "/reviews", { headers: { host: "evil.example" } }, r => { r.resume(); done(r.statusCode); }).on("error", reject).end());
    assert.equal(foreign, 421);
    const s = await syntheticSubmission(fixture, "http");
    assert.equal((await fetch(`${app.url}/reviews/${s.subject}/${s.request_id}`)).status, 404);
    assert.equal((await post(JSON.stringify(s))).status, 200);
    assert.equal((await (await fetch(`${app.url}/reviews/${s.subject}/${s.request_id}`)).json()).state, "accepted");
  } finally { await app.close(); }
}));
