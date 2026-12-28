// Opt-in live exercise of the Studio passport handoff on Stellar Testnet. Never part of CI.
// Run from the repository root of a clean checkout, with the built site served at ZYRONIX_REVIEW_URL:
//   node apps/website/passport-handoff-testnet.mjs ISSUER_WASM PASSPORT_WASM PROVER NEW_WORK_DIR
// The site, the browser contexts, Testnet RPC, signatures and transactions are real. The Freighter
// extension is NOT: a stand-in answers its page messages with one disposable key per context, so
// this run is no evidence of extension consent. The stand-in declines by default. The runner
// enables one answer at a time, after comparing the request with a call it built itself.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  Address, BASE_FEE, Keypair, Networks, Operation, TransactionBuilder, hash, rpc, scValToNative, xdr,
} from '@stellar/stellar-sdk';
import { chromium } from 'playwright';
import { BlsClient } from '../../dist/sdk/typescript/src/bls.js';
import { PassportClient, passportId } from '../../dist/sdk/typescript/src/passport.js';
import { sendWithRoles } from '../../experiments/bls12-381/passport-auth.mjs';
import { ROWS, randomSalt, writePrivateFile } from './atlas16.js';
import { RPC, isolatedContext, origin, syntheticWallet } from './synthetic-testnet.mjs';

const FEE_CAP = 1_000_000;
// The public RPC sometimes refuses a simulation for lack of capacity. Nothing has been decided then,
// so the same step is repeated, as Studio's message asks. Every repeat is counted in the receipt.
const BUSY = /preflight queue full/i;
let busyRetries = 0;
async function whenFree(step) {
  for (let attempt = 1; ; attempt++) {
    try { return await step(); } catch (error) {
      if (!BUSY.test(error.message) || attempt === 6) throw error;
      busyRetries++;
      await new Promise(done => setTimeout(done, 5_000 * attempt));
    }
  }
}
const callOf = operation => operation.body.value.hostFunction.value.toXDR('base64');

async function answer(page, pattern, tone) {
  const line = page.locator(tone ? `#passport-status[data-tone="${tone}"]` : '#passport-status');
  try { await line.filter({ hasText: pattern }).waitFor({ state: 'attached', timeout: 5_000 }); } catch {
    throw Error(`Expected ${pattern}, Studio shows: ${await page.locator('#passport-status').innerText()}`);
  }
}

/** One participant: a separate browser context that holds at most its own key. */
async function join(browser, values, key) {
  const context = await isolatedContext(browser);
  const wallet = key && await syntheticWallet(context, key);
  if (wallet) wallet.sign = 'reject';
  const page = await context.newPage();
  await page.route(RPC + '**', route => route.continue());
  await page.goto(origin + '/#passports', { timeout: 120_000 });
  await page.locator('#passport-form [name=task]').selectOption(values.task);
  for (const [name, value] of Object.entries(values)) {
    if (name !== 'task') await page.locator(`#passport-form [name="${name}"]`).fill(String(value));
  }
  // Studio sets these synchronously on a click, so an earlier status line is never taken for the answer.
  const settled = () => page.waitForFunction(() => !document.getElementById('passport-prepare').disabled &&
    !document.getElementById('passport-form').inert, null, { timeout: 120_000 });
  const press = (name, pattern, tone, before) => whenFree(async () => {
    before?.();
    await page.locator('#passport-' + name).click();
    await settled();
    await answer(page, pattern, tone);
  });
  return { page, wallet, press, settled,
    paste: value => page.locator('#passport-import').fill(typeof value === 'string' ? value : JSON.stringify(value)),
    leave: async () => {
      assert.deepEqual(context.pageErrors, []);
      assert.deepEqual(context.external, [], 'only the site and Testnet RPC are contacted');
      await context.close();
    } };
}

/** Signs one authorization entry, only for the exact call, network and deadline agreed beforehand. */
function approveOnce(wallet, call, deadline) {
  wallet.signEntry = ({ entryXdr, networkPassphrase }) => {
    delete wallet.signEntry;
    assert.equal(networkPassphrase, Networks.TESTNET);
    const { networkId, invocation, signatureExpirationLedger } = xdr.HashIdPreimage.fromXDR(entryXdr, 'base64').value;
    assert.deepEqual(Buffer.from(networkId.toXDR?.() ?? networkId), Buffer.from(hash(Buffer.from(Networks.TESTNET))));
    assert.equal(invocation.function.value.toXDR('base64'), call);
    assert.equal(invocation.subInvocations.length, 0);
    assert.equal(signatureExpirationLedger, deadline);
    return { signerAddress: wallet.address,
      signedAuthEntry: Buffer.from(wallet.key.sign(hash(Buffer.from(entryXdr, 'base64')))).toString('base64') };
  };
}

async function submitted(server, page) {
  const id = (await page.locator('#passport-link').getAttribute('href')).split('/').at(-1);
  const result = await server.getTransaction(id);
  assert.equal(result.status, rpc.Api.GetTransactionStatus.SUCCESS);
  const inner = result.envelopeXdr.value.tx;
  return { hash: id, ledger: result.ledger, max_fee_stroops: String(inner.fee),
    charged_fee_stroops: result.resultXdr.feeCharged.toString() };
}

/** Issues, inspects and revokes one passport entirely through Studio. */
async function handoff(browser, { client, server, trust, expected, certificate, payer, roles, source }) {
  const keys = { payer, ...roles };
  const expiry = (await server.getLatestLedger()).sequence + 1000;
  const values = { task: 'issue', source: keys[source].publicKey(), certificate, ...expected, expiry, cap: FEE_CAP, ...trust };
  const passport = await passportId(trust.registry, expected.subject, certificate);
  const call = callOf(client.issue(expected, certificate, expiry));
  const refused = [];
  const refuse = async (who, button, name, pattern) => {
    await who.press(button, pattern, 'bad');
    refused.push(name);
  };

  const coordinator = await join(browser, values, keys[source]);
  await coordinator.press('prepare', /Unsigned issuance prepared/);
  const exported = await coordinator.page.locator('#passport-request').inputValue();
  const request = JSON.parse(exported);
  assert.equal(request.invocation, call);
  assert.equal(request.passport, passport);
  const needed = request.roles.filter(role => role.preimage);
  assert.deepEqual(needed.map(({ role }) => role), ['subject', 'controller', 'modelOwner'].filter(role => role !== source));
  assert.equal(await coordinator.page.locator('#passport-assemble').isDisabled(), true);
  refused.push('assembly_without_approvals');

  const responses = [];
  for (const { role, address } of needed) {
    const signer = await join(browser, values, keys[role]);
    assert.equal(signer.wallet.address, address);
    await signer.press('prepare', /Unsigned issuance prepared/);
    if (!responses.length) {
      await signer.paste({ ...request, deadline: request.deadline - 1 });
      await refuse(signer, 'load', 'altered_request', /differs from the independently reviewed request/);
    }
    await signer.paste(exported);
    await signer.press('load', /Request matches/, 'good');
    await signer.page.locator('#passport-role').selectOption(role);
    if (!responses.length) await refuse(signer, 'sign', 'declined_role_approval', /Wallet declined/);
    await signer.press('sign', /Signature verified/, 'good', () => approveOnce(signer.wallet, call, request.deadline));
    responses.push(JSON.parse(await signer.page.locator('#passport-response').inputValue()));
    await signer.leave();
  }

  const [first, second] = responses;
  await coordinator.paste({ ...first, signature: second.signature });
  await refuse(coordinator, 'accept', 'signature_of_another_role', /signature/i);
  await coordinator.paste({ ...first, request: '0'.repeat(64) });
  await refuse(coordinator, 'accept', 'response_for_another_request', /mismatched/);
  for (const response of responses) {
    assert.equal(await coordinator.page.locator('#passport-assemble').isDisabled(), true);
    await coordinator.paste(response);
    await coordinator.press('accept', /Verified one response/, 'good');
    if (response === first) {
      await coordinator.paste(first);
      await refuse(coordinator, 'accept', 'duplicate_response', /Duplicate/);
    }
  }

  const review = async () => {
    await coordinator.press('assemble', /All role entries passed simulation/, 'good');
    const transaction = TransactionBuilder.fromXDR(await coordinator.page.locator('#passport-xdr').inputValue(), Networks.TESTNET);
    assert.equal(transaction.source, values.source);
    assert.equal(transaction.signatures.length, 0);
    assert.equal(transaction.operations.length, 1);
    assert.equal(transaction.operations[0].func.value.toXDR('base64'), call);
    assert.equal(transaction.operations[0].auth.length, 3);
    assert.ok(Number(transaction.fee) <= FEE_CAP);
  };
  // Studio drops the reviewed envelope whenever a confirmation stops, so a repeat starts with a new review.
  const confirm = (who, again, pattern, tone) => whenFree(async () => {
    await again();
    await who.page.locator('#passport-confirm').click();
    await who.settled();
    await answer(who.page, pattern, tone);
  });
  await confirm(coordinator, review, /did not sign/, 'bad');
  refused.push('declined_source_envelope');
  assert.equal(await whenFree(() => client.get(passport)), null, 'nothing is issued before the source approves');
  coordinator.wallet.sign = 'sign';
  await confirm(coordinator, review, /Issuance confirmed at ledger/, 'good');
  const issue = await submitted(server, coordinator.page);
  await coordinator.leave();

  // Read back outside Studio, then in a fresh context without any wallet.
  const record = await whenFree(() => client.get(passport));
  assert.deepEqual(record, { ...expected, certificate, profile: request.profile, issued_at: issue.ledger,
    expires_at: expiry, revoked: false });
  assert.equal(await whenFree(() => client.authorized(passport, expected)), true);
  const inspect = async pattern => {
    const observer = await join(browser, { task: 'inspect', source: payer.publicKey(), passport, ...trust });
    await observer.press('prepare', /Historical passport and current policy inspected/);
    assert.match(await observer.page.locator('#passport-facts').innerText(), pattern);
    await observer.leave();
  };
  await inspect(/Current pinned authorization\s*Accepted at observed ledger/i);

  const controller = await join(browser, { task: 'revoke', source: expected.controller, actor: expected.controller, passport,
    cap: FEE_CAP, ...trust }, roles.controller);
  controller.wallet.sign = 'sign';
  await confirm(controller, () => controller.press('prepare', /Review all parameters/), /Confirmed at ledger/, 'good');
  const revoke = await submitted(server, controller.page);
  await controller.leave();
  assert.equal(await whenFree(() => client.authorized(passport, expected)), false);
  await inspect(/Current pinned authorization\s*Denied/i);

  return { source_role: source, source: values.source, passport, certificate, request_id: first.request,
    deadline: request.deadline, authorization_entries: needed.map(({ role, address, type }) => ({ role, address, type })),
    browser_contexts: needed.length + 4, refused, issue, revoke, record,
    authorized_before_revocation: true, authorized_after_revocation: false };
}

const [issuerWasmPath, passportWasmPath, prover, workPath, ...extra] = process.argv.slice(2);
if (!workPath || extra.length) {
  throw Error('usage: node apps/website/passport-handoff-testnet.mjs ISSUER_WASM PASSPORT_WASM PROVER NEW_WORK_DIR');
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
assert.equal(git('status', '--porcelain', '--untracked-files=no'), '', 'Evidence requires a clean checkout');
const site = await fetch(origin + '/site.js');
assert.ok(site.ok, 'Serve the built dist/site at ' + origin);
const work = resolve(workPath);
mkdirSync(work, { mode: 0o700 });

const sha256 = data => createHash('sha256').update(data).digest('hex');
const hex = value => Buffer.from(value).toString('hex');
const server = new rpc.Server(RPC);
const network = await server.getNetwork();
assert.equal(network.passphrase, Networks.TESTNET);
const payer = Keypair.random(), benchmarkOwner = Keypair.random();
const roles = { subject: Keypair.random(), controller: Keypair.random(), modelOwner: Keypair.random() };
const source = payer.publicKey();
const receipt = {
  exercise: 'passport_studio_handoff_v1', scope: 'synthetic_development_setup', network: 'testnet', rpc: RPC,
  protocol: network.protocolVersion, source_commit: git('rev-parse', 'HEAD'),
  wallet: { extension_consent: 'not_exercised',
    signer: 'disposable-key stand-in for the Freighter page messages, one per browser context' },
  site_js_sha256: sha256(Buffer.from(await site.arrayBuffer())),
  roles: { payer: source, benchmark_owner: benchmarkOwner.publicKey(),
    ...Object.fromEntries(Object.entries(roles).map(([name, key]) => [name, key.publicKey()])) },
  transactions: {}, handoffs: {}, completed: false,
};
const save = () => writeFileSync(resolve(work, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600 });
// Start the browser before the first Testnet write, so a failure here leaves nothing behind.
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
receipt.browser = 'Chromium ' + browser.version();
save();
for (const address of Object.values(receipt.roles)) {
  const funded = await fetch('https://friendbot.stellar.org/?addr=' + address, { signal: AbortSignal.timeout(60_000) });
  assert.ok(funded.ok, 'Testnet faucet returned HTTP ' + funded.status);
  await server.getAccount(address);
}

const draftOf = async operation => new TransactionBuilder(await server.getAccount(source),
  { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).addOperation(operation).setTimeout(180).build();
const call = async (name, operation, signers) => whenFree(async () => sendWithRoles({ server, payer, draft: await draftOf(operation), operation,
  roles: signers, name, receipt, save }));
async function deploy(name, path, constructorArgs) {
  const wasm = readFileSync(path), wasmHash = createHash('sha256').update(wasm).digest();
  const submit = async (step, operation) => {
    const prepared = await whenFree(async () => server.prepareTransaction(await draftOf(operation)));
    assert.ok(BigInt(prepared.fee) <= 5_000_000_000n, 'Testnet fee cap exceeded');
    prepared.sign(payer);
    const sent = await server.sendTransaction(prepared);
    assert.equal(sent.status, 'PENDING', step);
    const result = await server.pollTransaction(sent.hash, { attempts: 24 });
    assert.equal(result.status, rpc.Api.GetTransactionStatus.SUCCESS, step);
    receipt.transactions[step] = { hash: sent.hash, ledger: result.ledger, max_fee_stroops: prepared.fee,
      charged_fee_stroops: result.resultXdr.feeCharged.toString() };
    save();
    return scValToNative(result.returnValue);
  };
  assert.equal(hex(await submit(name + '_upload', Operation.uploadContractWasm({ wasm }))), hex(wasmHash));
  const contract = await submit(name + '_deploy', Operation.createCustomContract({ wasmHash,
    address: Address.fromString(source), constructorArgs }));
  Object.assign(receipt, { [name]: contract, [name + '_wasm_sha256']: hex(wasmHash) });
  save();
  return contract;
}

// A synthetic model and benchmark. The witness and proving key stay in the private work directory.
const run = (...args) => JSON.parse(execFileSync(prover, args, { encoding: 'utf8', maxBuffer: 1024 * 1024 }));
const witness = resolve(work, 'witness.secret'), provingKey = resolve(work, 'key.secret');
writeFileSync(witness, writePrivateFile({
  model: { value: { weights: [0, 0], bias: 0, threshold: 1 }, salt: randomSalt() },
  benchmark: { value: Array.from({ length: ROWS }, (_, i) => ({ features: [0, 0], label: i === 0 })), salt: randomSalt() },
}), { mode: 0o600, flag: 'wx' });
const key = run('setup', provingKey), commitments = run('commitments', witness);
const proverSource = ['lib.rs', 'atlas.rs'].map(name => readFileSync(`experiments/bls12-381/prover/src/${name}`));

const issuer = await deploy('issuer', issuerWasmPath, [Address.fromString(source).toScVal()]);
const core = new BlsClient(issuer, source, server);
receipt.profile = hex(scValToNative(await call('admit', core.admit({
  relation: 'atlas16-bls12-381-threshold-v1', model_owner: receipt.roles.modelOwner,
  benchmark_owner: receipt.roles.benchmark_owner, ...commitments,
  circuit_digest: sha256(Buffer.concat(proverSource)), setup_digest: sha256(JSON.stringify(key)), key,
}), [payer, roles.modelOwner, benchmarkOwner])));
receipt.policy = hex(scValToNative(await call('publish_policy',
  core.publishPolicy({ profile: receipt.profile, minimum: 12, max_age_ledgers: 5000 }), [payer])));
const registry = await deploy('registry', passportWasmPath,
  [Address.fromString(issuer).toScVal(), xdr.ScVal.scvBytes(Buffer.from(receipt.policy, 'hex'))]);
const trust = { registry, registryWasm: receipt.registry_wasm_sha256, issuer, issuerWasm: receipt.issuer_wasm_sha256,
  policy: receipt.policy };
const client = new PassportClient(trust, source, server);
await client.assertBinding();
const expected = { subject: receipt.roles.subject, controller: receipt.roles.controller,
  model: commitments.model_commitment, benchmark: commitments.benchmark_commitment };
Object.assign(receipt, { model: expected.model, benchmark: expected.benchmark });

save();
try {
  for (const role of ['payer', 'subject']) {
    const nonce = hex(randomBytes(32));
    const context = await whenFree(() => core.blsContext(receipt.profile, expected.subject, nonce));
    const { curve, relation, ...evaluation } = run('prove', provingKey, witness, context, '12');
    const vector = { curve: 'bls12-381', relation, key, evaluation };
    // A public proof package, for the independent Python verifier.
    writeFileSync(resolve(work, `vector-${role}.json`), JSON.stringify(vector, null, 2) + '\n');
    const certificate = hex(scValToNative(await call('certify_' + role,
      core.blsCertify(receipt.profile, expected.subject, nonce, vector, relation), [roles.subject])));
    receipt.handoffs[role] = { nonce, ...await handoff(browser,
      { client, server, trust, expected, certificate, payer, roles, source: role }) };
    save();
    console.error('handoff with source', role, receipt.handoffs[role].issue.hash);
  }
} finally {
  await browser.close();
  // Nothing from this exercise stays usable, including after a failed run.
  await call('disable_profile', core.blsDisable(receipt.profile), [payer]);
}
assert.equal(await whenFree(() => core.profileActive(receipt.profile)), false);
receipt.rpc_busy_retries = busyRetries;
receipt.completed = true;
save();
console.log(JSON.stringify(receipt, null, 2));
