// Challenge authoring in Studio against the SYNTHETIC wallet and RPC doubles. Nothing here reads
// the ledger or verifies a proof: the double answers verify_atlas. Seals, record IDs, proof
// encoding, context binding, envelopes and signatures are computed by the shipped code.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import { challengeSeal } from '../../dist/sdk/typescript/src/bls.js';
import {
  hex32, isolatedContext, jsonFile, launch, origin, otherContract as issuer, receipt, says,
  syntheticRegistry, syntheticRound, syntheticWallet,
} from './synthetic-testnet.mjs';
import { benchmarkCommitment, modelCommitment, readPrivateFile } from './atlas16.js';

const proof = JSON.parse(await readFile('tools/verify/fixtures/bls-atlas16/vector.json', 'utf8'));
const browser = await launch();

async function session() {
  const context = await isolatedContext(browser);
  const curator = Keypair.random().publicKey();
  const wallet = await syntheticWallet(context);
  const page = await context.newPage();
  const rpc = await syntheticRegistry(page);
  const logs = [];
  page.on('console', message => logs.push(message.text()));
  // The wallet account is both curator and subject unless a test says otherwise.
  const round = await syntheticRound(proof, { issuer, curator: wallet.address, subject: wallet.address });
  rpc.challenge = round.state({ phase: null }); // No round exists until a test creates one.
  await page.goto(origin + '/#challenges');
  const field = name => page.locator(`#challenge-form [name="${name}"]`);
  const fill = async values => {
    for (const [name, value] of Object.entries(values)) await field(name).fill(String(value));
  };
  await fill({ source: wallet.address, issuer, issuerWasm: receipt.wasm_sha256 });
  const prepare = async (message, tone = '') => {
    await page.locator('#challenge-form-prepare').click();
    await page.locator('#challenge-form-prepare:enabled').waitFor();
    await says(page, 'challenge-form-status', message, tone);
  };
  const task = async (name, values = {}) => {
    await field('task').selectOption(name);
    if (name !== 'create') await fill({ round: round.id });
    await fill(values);
  };
  const finish = async () => {
    assert.deepEqual(context.pageErrors, []);
    assert.deepEqual(context.external, []);
    await context.close();
  };
  return { context, page, rpc, wallet, curator, round, field, fill, prepare, task, finish, logs };
}

const operation = async page => {
  const transaction = TransactionBuilder.fromXDR(await page.locator('#challenge-form-xdr').inputValue(), Networks.TESTNET);
  const [{ func, auth }] = transaction.operations;
  return { transaction, name: func.invokeContract.functionName.toString(), auth };
};
const prepared = async (s, name, authorizers = 1) => {
  await s.prepare(/Simulation passed/);
  const { transaction, name: called, auth } = await operation(s.page);
  assert.equal(called, name);
  assert.equal(auth.length, authorizers);
  assert.equal(transaction.source, s.wallet.address);
  assert.equal(transaction.signatures.length, 0);
  assert.equal(s.rpc.sent.length, 0);
  assert.ok(!s.wallet.requests.includes('SUBMIT_TRANSACTION'), 'preparing never asks for a signature');
  assert.match(await s.page.locator('#challenge-form-checks').innerText(), /Simulated only/);
};

/** Whether the value left the page, as hex text or as bytes inside a simulated or sent envelope. */
const transmitted = (rpc, value) => rpc.bodies.some(body => {
  const transaction = JSON.parse(body).params?.transaction;
  return body.includes(value) || Boolean(transaction && Buffer.from(transaction, 'base64').includes(Buffer.from(value, 'hex')));
});

async function createRound() {
  const s = await session();
  await s.task('create', { commit_end: 200, reveal_end: 300, submit_end: 400 });
  await s.page.locator('#challenge-form-generate').click();
  const opening = await s.field('opening').inputValue(), salt = await s.field('round_salt').inputValue();
  assert.match(opening, /^[0-9a-f]{64}$/);
  assert.notEqual(opening, salt);
  assert.equal(await s.field('opening').getAttribute('type'), 'password');
  const benchmark = s.round.benchmark;
  await s.fill({ benchmark });
  await s.page.locator('#challenge-form-prepare').click();
  assert.deepEqual(s.rpc.calls, [], 'nothing is read before the user confirms the secrets are saved');
  await s.field('saved').check();
  await prepared(s, 'challenge_create');
  const seal = await challengeSeal(issuer, { curator: s.wallet.address, round_salt: salt,
    commit_end: 200, reveal_end: 300, submit_end: 400 }, benchmark, opening);
  assert.ok((await s.page.locator('#challenge-form-facts').innerText()).includes(seal));

  // The secrets never leave the device or reach any browser store, URL, log or page text.
  for (const value of [opening, benchmark]) {
    assert.equal(transmitted(s.rpc, value), false);
    const stored = await s.page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage },
      location.href, document.cookie, await indexedDB.databases(), document.body.innerText,
      document.getElementById('challenge-form-xdr').value]));
    assert.ok(!stored.includes(value));
    assert.ok(!s.logs.join('\n').includes(value));
  }
  assert.ok(transmitted(s.rpc, seal), 'control: the detector sees values that are sent');

  await s.page.evaluate(() => { location.hash = '#overview'; });
  await s.page.evaluate(() => { location.hash = '#challenges'; });
  for (const name of ['benchmark', 'opening']) assert.equal(await s.field(name).inputValue(), '', name);
  assert.equal(await s.field('saved').isChecked(), false);
  assert.equal(await s.page.locator('#challenge-form-xdr').inputValue(), '');

  await s.fill({ benchmark, opening });
  await s.page.evaluate(() => document.getElementById('privacy-clear').click());
  for (const name of ['benchmark', 'opening', 'source', 'issuer', 'round_salt']) {
    assert.equal(await s.field(name).inputValue(), '', name);
  }
  await s.finish();
  console.log('PASS create: local seal, unsigned envelope, secrets absent from requests and storage, cleared on leave.');
}

async function lifecycle() {
  const s = await session();
  const { round, rpc } = s;

  rpc.challenge = round.state();
  await s.task('inspect', { subject: s.wallet.address });
  await s.prepare(/Round inspected/);
  const facts = await s.page.locator('#challenge-form-facts').innerText();
  assert.match(facts, /Committing/);
  assert.match(facts, /Ledger 200 · 84 ledgers after the next one/);
  assert.ok(facts.includes(s.wallet.address) && facts.includes(round.nonce));
  assert.deepEqual(await s.page.locator('#challenge-form-actions button').allInnerTexts(),
    ['Commit a model', 'Cancel the round']);
  assert.match(await s.page.locator('#challenge-form-unavailable').innerText(),
    /Reveal opens at ledger 200[\s\S]*not been revealed[\s\S]*marked failed from ledger 300/);
  assert.equal(await s.field('task').locator('option[value=reveal]').evaluate(option => option.disabled), true);
  await s.page.getByRole('button', { name: 'Commit a model' }).click();
  assert.equal(await s.field('task').inputValue(), 'commit');

  await s.task('commit', { model: round.model });
  await prepared(s, 'challenge_commit');
  await s.task('cancel');
  await prepared(s, 'challenge_cancel');

  // Reveal: a wrong opening is refused locally, then the exact pair is prepared after the warning.
  rpc.latest = 205;
  await s.task('reveal', { benchmark: round.benchmark, opening: hex32(1) });
  await s.field('publish').check();
  await s.prepare(/do not match this round’s seal\. Nothing was sent/, 'bad');
  assert.equal(transmitted(rpc, round.benchmark), false);
  await s.fill({ opening: round.opening });
  assert.equal(transmitted(rpc, round.opening), false, 'typing sends nothing');
  await prepared(s, 'challenge_reveal');
  assert.ok(transmitted(rpc, round.opening), 'reveal preparation publishes the opening to the RPC');

  rpc.latest = 305;
  rpc.challenge = round.state({ phase: 'Revealed', benchmark: round.benchmark, model: round.model });
  await s.task('submit', { profile: round.profile });
  await s.field('proof').setInputFiles(jsonFile('proof.json', proof));
  await prepared(s, 'challenge_submit');
  assert.match(await s.page.locator('#challenge-form-facts').innerText(),
    /Benchmark threshold \(not live inference\)\s*At least \d+ of 16 correct/i);
  const checks = await s.page.locator('#challenge-form-checks').innerText();
  assert.match(checks, /Encoding validity[\s\S]*Passed locally[\s\S]*Supplied-key proof validity[\s\S]*On-chain/i);

  rpc.latest = 405;
  rpc.challenge.result = { profile: round.profile, certificate: hex32(0x66) };
  await s.task('inspect', { subject: s.wallet.address });
  await s.prepare(/Round inspected/);
  assert.match(await s.page.locator('#challenge-form-facts').innerText(), /Submission recorded[\s\S]*13 of 16/);
  assert.deepEqual(await s.page.locator('#challenge-form-actions button').allInnerTexts(), ['Finish the round']);
  await s.task('finish');
  await prepared(s, 'challenge_finish', 0);
  await s.finish();
  console.log('PASS lifecycle: inspect, commit, cancel, reveal, submit and finish prepare only valid transitions.');
}

async function refusals() {
  const s = await session();
  const { round, rpc } = s;
  rpc.challenge = round.state();
  const refused = async message => {
    await s.prepare(message, 'bad');
    assert.equal(await s.page.locator('#challenge-form-review').isHidden(), true);
    assert.equal(await s.page.locator('#challenge-form-xdr').inputValue(), '');
  };
  await s.task('commit', { model: round.model });

  rpc.passphrase = Networks.PUBLIC;
  rpc.calls.length = 0;
  await refused(/not Stellar Testnet/);
  assert.ok(!rpc.calls.some(name => name.startsWith('challenge_')));
  rpc.passphrase = Networks.TESTNET;

  await s.fill({ issuerWasm: hex32(1) });
  rpc.calls.length = 0;
  await refused(/issuer WASM unavailable, archived or mismatched/);
  assert.deepEqual(rpc.calls, ['getNetwork', 'getLedgerEntries'], 'no read before the pin holds');
  await s.fill({ issuerWasm: receipt.wasm_sha256 });

  rpc.challenge = round.state({ phase: null });
  await refused(/No round with this ID/);

  rpc.challenge = round.state({ phase: 'Cancelled' });
  await refused(/Commit a model is unavailable\. The round is Cancelled\./);
  rpc.challenge = round.state();
  await s.task('reveal', { benchmark: round.benchmark, opening: round.opening });
  await s.field('publish').check();
  await refused(/Reveal opens at ledger 200/);
  assert.equal(transmitted(rpc, round.opening), false, 'an unavailable reveal sends nothing');
  await s.task('finish');
  await refused(/marked failed from ledger 300/);

  rpc.latest = 199; // The next ledger is the deadline itself.
  await s.task('commit', { model: round.model });
  await refused(/commit window closed at ledger 200/);
  rpc.latest = 299;
  await s.task('cancel');
  await refused(/Cancellation closed at ledger 300/);
  rpc.latest = 400;
  rpc.challenge = round.state({ phase: 'Revealed', benchmark: round.benchmark, model: round.model });
  await s.task('submit', { profile: round.profile });
  await s.field('proof').setInputFiles(jsonFile('proof.json', proof));
  await refused(/submission deadline passed at ledger 400/);

  // Another account is not the curator.
  rpc.latest = 205;
  rpc.challenge = round.state();
  await s.fill({ source: s.curator });
  await s.task('reveal', { benchmark: round.benchmark, opening: round.opening });
  await s.field('publish').check();
  await refused(/Only the curator/);
  await s.fill({ source: s.wallet.address });

  // Proof file checks.
  rpc.challenge = round.state({ phase: 'Revealed', benchmark: round.benchmark, model: round.model });
  await s.task('submit', { profile: round.profile });
  const choose = async value => s.field('proof').setInputFiles(jsonFile('proof.json', value));
  await choose('not json');
  await refused(/not JSON/);
  await choose({ ...proof, witness: [] });
  await refused(/Encoding check failed/);
  await choose({ ...proof, relation: 'bls-reference-exact-v1' });
  await refused(/Encoding check failed/);
  await choose(proof);
  rpc.challenge.context = hex32(2);
  rpc.calls.length = 0;
  await refused(/context does not match this round/);
  assert.ok(!rpc.calls.includes('verify_atlas') && !rpc.calls.includes('challenge_submit'));
  rpc.challenge.context = proof.evaluation.context;
  rpc.challenge.proofValid = false;
  rpc.calls.length = 0;
  await refused(/not valid under its supplied key/);
  assert.ok(!rpc.calls.includes('challenge_submit'));
  rpc.challenge.proofValid = true;
  rpc.challenge.active = false;
  await refused(/profile is disabled/);
  rpc.challenge.active = true;
  await s.fill({ profile: hex32(3) });
  await refused(/does not match the profile ID/);
  await s.fill({ profile: round.profile });

  // Altered or refused simulation responses.
  rpc.challenge.returns = hex32(4);
  await refused(/simulated ID differs/);
  delete rpc.challenge.returns;
  rpc.challenge.authorization = 'other-call';
  await refused(/Unexpected authorization/);
  delete rpc.challenge.authorization;
  rpc.challenge.denial = 'HostError: Error(Contract, #108) <img src=x>';
  await refused(/refused the call: certification was refused/);
  rpc.challenge.denial = 'untrusted text from the RPC';
  await refused(/refused the call: unrecognized reason/);
  assert.doesNotMatch(await s.page.locator('#challenges').innerText(), /untrusted text|<img/);
  delete rpc.challenge.denial;
  rpc.challenge = round.state({ phase: 'Revealed', benchmark: round.benchmark, model: round.model });
  await s.fill({ cap: 100 });
  await refused(/fee exceeds your maximum/);
  await s.fill({ cap: 1000000 });
  rpc.latest = 405;
  await s.task('finish');
  rpc.challenge.authorization = 'extra';
  await refused(/Unexpected authorization/);
  await s.finish();
  console.log('PASS refusals: network, WASM pin, missing round, phase, deadline, curator, proof and simulation checks.');
}

async function signing() {
  const s = await session();
  const { round, rpc, wallet, page } = s;
  rpc.challenge = round.state();
  await s.task('commit', { model: round.model });
  const confirm = async (message, tone = 'bad') => {
    await page.locator('#challenge-form-confirm').click();
    await says(page, 'challenge-form-status', message, tone);
  };

  await prepared(s, 'challenge_commit');
  await page.locator('#challenge-form-cancel').click();
  assert.equal(await page.locator('#challenge-form-review').isHidden(), true);

  await prepared(s, 'challenge_commit');
  rpc.latest = 250;
  await confirm(/no longer available\. The commit window closed/);
  assert.ok(!wallet.requests.includes('SUBMIT_TRANSACTION'));
  rpc.latest = 115;

  for (const mode of ['reject', 'changed-envelope', 'wrong-key']) {
    await s.prepare(/Simulation passed/);
    wallet.sign = mode;
    await confirm(/./);
    assert.equal(rpc.sent.length, 0, mode);
  }
  wallet.sign = 'sign';
  await s.prepare(/Simulation passed/);
  await confirm(/Check the transaction on Stellar Expert/);
  assert.equal(rpc.sent.length, 1);
  assert.equal(rpc.sent[0].signatures.length, 1);
  assert.equal(await page.locator('#challenge-form-link').isHidden(), false);
  await s.finish();
  console.log('PASS signing: second confirmation, stale round, rejected, altered and forged signatures, unconfirmed send.');
}

/** Model and benchmark authoring. The commitments and files are real; only later simulation is synthetic. */
async function authoring() {
  const s = await session();
  const { page, rpc } = s;
  const csv = await readFile('examples/ml/atlas16.csv', 'utf8');
  const model = await readFile('examples/ml/model.json', 'utf8');
  const input = name => page.locator(`#author-form [name="${name}"]`);
  const button = name => page.locator('#author-form-' + name);
  const load = (name, value) => input('file').setInputFiles(jsonFile(name, value));
  const create = async (message, tone = 'good') => {
    await page.getByRole('button', { name: 'Create commitments', exact: true }).click();
    await says(page, 'author-form-status', message, tone);
    assert.equal(await button('result').isHidden(), tone === 'bad');
  };
  const download = async () => {
    const downloading = page.waitForEvent('download');
    await button('download').click();
    const file = await downloading;
    return { name: file.suggestedFilename(), text: await readFile(await file.path(), 'utf8') };
  };

  await create(/Enter a model, a benchmark or both/, 'bad');
  await input('w0').fill('2');
  await create(/Weight 2: enter a whole number from 0 to 255/, 'bad');
  await input('w0').fill('');
  await input('rows').fill(csv.replace('1,2,1', '1,2,7'));
  await create(/Row 6: the label must be 0 or 1/, 'bad');
  for (const [name, value, message] of [['m.json', '{', /not valid JSON/], ['m.json', proof, /unknown fields/],
    ['b.csv', 'a,b,c', /first benchmark line/], ['b.csv', ' '.repeat(16 * 1024 + 1), /under 16 KiB/]]) {
    await load(name, value);
    await says(page, 'author-form-status', message, 'bad');
    assert.equal(await input('file').inputValue(), '');
  }

  await load('model.json', model);
  await says(page, 'author-form-status', /Loaded model/);
  await load('atlas16.csv', csv);
  await says(page, 'author-form-status', /Loaded benchmark/);
  assert.equal(await input('threshold').inputValue(), '10');
  await create(/new random salts/);
  const facts = page.locator('#author-form-facts');
  assert.match(await facts.innerText(), /not a proof\)\s*13 of 16 correct/i);
  for (const name of ['use-model', 'use-benchmark']) assert.equal(await button(name).isDisabled(), true, name);
  await create(/new random salts/);
  assert.equal(await button('use-model').isDisabled(), true, 'recreating is not saving');
  const saved = await download();
  assert.equal(saved.name, 'zyronix-atlas16-private-witness.json');
  const parts = readPrivateFile(saved.text);
  assert.notEqual(parts.model.salt, parts.benchmark.salt);
  const commitments = { model: modelCommitment(parts.model.value, parts.model.salt),
    benchmark: benchmarkCommitment(parts.benchmark.value, parts.benchmark.salt) };
  assert.ok((await facts.innerText()).includes(commitments.model));

  // The commitments reach the forms that need them, and nothing private leaves the page.
  await button('use-benchmark').click();
  assert.equal(await s.field('task').inputValue(), 'create');
  assert.equal(await s.field('benchmark').inputValue(), commitments.benchmark);
  assert.equal(await s.field('benchmark').getAttribute('type'), 'password');
  assert.deepEqual(rpc.calls, [], 'authoring makes no request');
  await s.fill({ commit_end: 200, reveal_end: 300, submit_end: 400 });
  await page.locator('#challenge-form-generate').click();
  await s.field('saved').check();
  await prepared(s, 'challenge_create');
  const visible = await page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage },
    location.href, document.cookie, await indexedDB.databases(), document.body.innerText]));
  for (const value of [parts.model.salt, parts.benchmark.salt, commitments.benchmark]) {
    assert.equal(transmitted(rpc, value), false);
    assert.ok(!visible.includes(value) && !s.logs.join('\n').includes(value));
  }
  rpc.challenge = s.round.state();
  await button('use-model').click();
  assert.equal(await s.field('model').inputValue(), commitments.model);
  await s.task('commit');
  await prepared(s, 'challenge_commit');
  assert.ok(transmitted(rpc, commitments.model), 'control: the model commitment is meant to be published');
  assert.equal(transmitted(rpc, parts.model.salt), false);

  // Editing one part replaces only its salt and closes the old result.
  await input('bias').fill('2');
  assert.equal(await button('result').isHidden(), true);
  await create(/new random salts/);
  assert.equal(await button('use-model').isDisabled(), true);
  assert.equal(await button('use-benchmark').isDisabled(), false);
  const edited = readPrivateFile((await download()).text);
  assert.notEqual(edited.model.salt, parts.model.salt);
  assert.equal(edited.benchmark.salt, parts.benchmark.salt);

  // Leaving, the panel button and the privacy control all clear it; a saved file restores it.
  const empty = async () => {
    for (const name of ['w0', 'w1', 'bias', 'threshold', 'rows']) assert.equal(await input(name).inputValue(), '', name);
    assert.equal(await button('result').isHidden(), true);
    assert.equal(await facts.innerText(), '');
  };
  for (const leave of [() => { location.hash = '#overview'; }, () => document.getElementById('author-form-clear').click(),
    () => document.getElementById('privacy-clear').click()]) {
    await page.evaluate(leave);
    await page.evaluate(() => { location.hash = '#challenges'; });
    await empty();
    await load('witness.json', saved.text);
    await says(page, 'author-form-status', /Loaded model and benchmark/);
    await create(/recreated from your private file/);
    assert.ok((await facts.innerText()).includes(commitments.model));
    assert.equal(await button('use-benchmark').isDisabled(), false);
  }

  // A curator needs only the benchmark.
  await button('clear').click();
  await load('atlas16.csv', csv);
  await says(page, 'author-form-status', /Loaded benchmark/);
  await create(/new random salts/);
  const partial = await download();
  assert.equal(partial.name, 'zyronix-atlas16-private-benchmark.json');
  assert.deepEqual(Object.keys(readPrivateFile(partial.text)), ['benchmark']);
  assert.equal(await button('use-model').isDisabled(), true);
  await s.finish();
  console.log('PASS authoring: local commitments, private file round trip, handoff to create and commit, secrets ' +
    'absent from requests, storage and page text, invalid input refused, cleared on leave.');
}

try {
  await authoring();
  await createRound();
  await lifecycle();
  await refusals();
  await signing();
} finally {
  await browser.close();
}
