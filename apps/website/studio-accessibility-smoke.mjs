// Keyboard, labels, focus, contrast (axe) and reflow for every workspace view, including
// populated proof, review and error states. Wallet and RPC states are SYNTHETIC.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import {
  downloadSample, generateTestProof, jsonFile, importProof, isolatedContext, launch, openCertification, origin, otherContract, receipt, says,
  syntheticRegistry, syntheticRound, syntheticWallet,
} from './synthetic-testnet.mjs';

const views = ['overview', 'studio', 'verify', 'registry', 'dashboard', 'core-v2', 'challenges', 'artifacts', 'connect',
  'passports', 'delegation', 'history', 'account', 'privacy'];
const axeSource = await readFile(new URL(import.meta.resolve('axe-core')), 'utf8');
await mkdir('dist/browser-review/downloads', { recursive: true });
const browser = await launch();

const focused = page => page.evaluate(() => {
  const node = document.activeElement;
  return { tag: node.tagName, id: node.id, text: node.textContent.trim(), name: node.getAttribute('name') };
});

/** Tabs forward until the target has focus, so reachability itself is asserted. */
async function tabTo(page, locator) {
  for (let step = 0; step < 80; step++) {
    if (await locator.evaluate(node => node === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  assert.fail('Control is not reachable with Tab: ' + locator);
}

async function focusVisible(page) {
  const style = await page.evaluate(() => {
    const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(document.activeElement);
    return { outlineStyle, width: parseFloat(outlineWidth), outlineColor };
  });
  assert.equal(style.outlineStyle, 'solid');
  assert.ok(style.width >= 2);
  assert.equal(style.outlineColor, 'rgb(252, 163, 17)');
}

async function audit(page, state) {
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const size = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(size[0] <= size[1], `horizontal overflow: ${state} at ${width}px ${size}`);
    if (width !== 390 && width !== 1280) continue;
    if (!await page.evaluate(() => Boolean(window.axe))) await page.evaluate(axeSource);
    const violations = await page.evaluate(async () => (await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    })).violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target.join(' ')) })));
    assert.deepEqual(violations, [], `axe: ${state} at ${width}px`);
  }
}

async function keyboard() {
  const context = await isolatedContext(browser);
  const page = await context.newPage();
  await page.goto(origin);
  assert.equal(await page.locator('#workspace-navigation').isHidden(), true);
  const entry = page.locator('#workspace-link');
  await tabTo(page, entry);
  await focusVisible(page);
  await page.keyboard.press('Enter');
  await page.locator('#dashboard').waitFor();
  for (const view of views.slice(1)) {
    if (['core-v2', 'challenges', 'artifacts'].includes(view) && (await page.locator('#protocol-tools').getAttribute('open')) === null) {
      const summary = page.locator('#protocol-tools summary');
      await tabTo(page, summary);
      await focusVisible(page);
      await page.keyboard.press('Enter');
    }
    const link = page.locator(`.workspace-nav a[href="#${view}"]`);
    await tabTo(page, link);
    await focusVisible(page);
    await page.keyboard.press('Enter');
    await page.locator('#' + view).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('main section:not([hidden]) h1')),
      true, `focus moves to the ${view} heading`);
    assert.equal(await link.getAttribute('aria-current'), 'page');
  }

  // Sample, download, mode switch, file chooser and re-check using only the keyboard.
  await page.goto(origin + '/#studio');
  const press = async locator => {
    await tabTo(page, locator);
    await focusVisible(page);
    await page.keyboard.press('Enter');
  };
  await press(page.locator('[data-mode=import]'));
  await page.locator('#studio-import [name=bundle]').setInputFiles(jsonFile('public.json', await generateTestProof(page)));
  await press(page.locator('#studio-import button[type=submit]'));
  await says(page, 'proof-status', /verified locally/, 'good');
  assert.equal((await focused(page)).id, 'proof-status', 'focus is not lost while proving');
  const downloading = page.waitForEvent('download');
  await press(page.locator('#download-proof'));
  const proof = await (await downloading).path();
  await page.locator('[data-mode=import]').focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('[data-mode=import]').getAttribute('aria-pressed'), 'true');
  const choosing = page.waitForEvent('filechooser');
  await press(page.locator('#studio-import [name=bundle]'));
  await (await choosing).setFiles(proof);
  await press(page.locator('#studio-import button[type=submit]'));
  await says(page, 'proof-status', /verified locally/, 'good');
  assert.equal((await focused(page)).id, 'proof-status');
  assert.deepEqual(context.pageErrors, []);
  await context.close();
  console.log('PASS keyboard: thirteen workspace routes move focus to their heading with a visible indicator; ' +
    'sample, download and re-import work by keyboard.');
}

// Keyboard focus must stay on a meaningful element when an action disables or hides its control.
async function focusManagement() {
  const context = await isolatedContext(browser);
  const wallet = await syntheticWallet(context);
  const page = await context.newPage();
  const rpc = await syntheticRegistry(page);
  const sample = await downloadSample(page);
  await openCertification(page, rpc, sample, wallet.address);
  const connect = page.locator('#prepare-transaction');
  const sign = page.locator('#sign-transaction');

  await connect.focus();
  await page.keyboard.press('Enter');
  await says(page, 'transaction-status', /Simulation passed/, 'good');
  assert.equal((await focused(page)).id, 'transaction-status', 'after simulation');
  await tabTo(page, sign);
  wallet.sign = 'reject';
  await page.keyboard.press('Enter');
  await says(page, 'transaction-status', /did not sign/, 'bad');
  assert.equal((await focused(page)).id, 'transaction-status', 'after rejected signature');

  await page.goto(origin + '/#account');
  wallet.access = 'reject';
  await page.locator('#account-connect').focus();
  await page.keyboard.press('Enter');
  await says(page, 'account-status', /did not grant access/, 'bad');
  assert.equal((await focused(page)).id, 'account-connect', 'account button keeps focus');

  await page.goto(origin + '/#dashboard');
  rpc.fault = { getLatestLedger: 'abort' };
  await page.locator('#dashboard-refresh').focus();
  await page.keyboard.press('Enter');
  await says(page, 'dashboard-status', /./, 'bad');
  assert.equal((await focused(page)).id, 'dashboard-refresh', 'dashboard button keeps focus');
  await page.goto(origin + '/#history');
  await page.locator('#history-refresh').focus();
  await page.keyboard.press('Enter');
  await says(page, 'history-status', /Local history API unavailable/, 'bad');
  assert.equal((await focused(page)).id, 'history-refresh', 'history button keeps focus');
  assert.deepEqual(context.pageErrors, []);
  await context.close();
  console.log('PASS focus: proving, simulation and wallet rejection leave focus on the announced status; ' +
    'retry buttons keep focus.');
}

async function labelsContrastReflow() {
  const context = await isolatedContext(browser, { bypassCSP: true, reducedMotion: 'reduce' });
  const wallet = await syntheticWallet(context);
  const page = await context.newPage();
  const rpc = await syntheticRegistry(page);

  for (const view of views) {
    await page.goto(origin + '/#' + view);
    await page.locator('#' + view).waitFor();
    if (view === 'core-v2') await page.locator('#challenge-timeline').waitFor();
    const unnamed = await page.evaluate(() => [...document.querySelectorAll('input, select, textarea')]
      .filter(control => !control.labels?.length && !control.getAttribute('aria-label'))
      .map(control => control.outerHTML));
    assert.deepEqual(unnamed, [], `unlabelled controls on ${view}`);
    await audit(page, view);
  }

  const sample = await downloadSample(page);
  for (const mode of ['Generate', 'Import proof']) {
    await page.getByRole('button', { name: mode, exact: true }).click();
    await audit(page, 'studio ' + mode);
  }
  await importProof(page, { ...sample, evaluation: { ...sample.evaluation, score: 3 } });
  await says(page, 'proof-status', /failed verification/, 'bad');
  await audit(page, 'invalid proof');
  await openCertification(page, rpc, sample, wallet.address);
  await audit(page, 'testnet proof');
  await page.locator('#prepare-transaction').click();
  await says(page, 'transaction-status', /Simulation passed/, 'good');
  await audit(page, 'transaction review');
  wallet.sign = 'reject';
  await page.locator('#sign-transaction').click();
  await says(page, 'transaction-status', /did not sign/, 'bad');
  await audit(page, 'wallet rejection');

  await page.goto(origin + '/#verify');
  await page.locator('#verify-form [name=contract]').fill(receipt.contract);
  await page.locator('#verify-form [name=source]').fill(receipt.source);
  await page.locator('#verify-form [name=certificate]').fill(receipt.certificate);
  await page.getByRole('button', { name: 'Check certificate' }).click();
  await page.locator('#verify-facts').waitFor();
  await audit(page, 'verification result');
  rpc.fault = { certificate: 'http' };
  await page.getByRole('button', { name: 'Check certificate' }).click();
  await says(page, 'verify-status', /./, 'bad');
  await audit(page, 'RPC failure');
  assert.deepEqual(context.pageErrors, []);
  await context.close();
  console.log('PASS axe and reflow: labelled controls on fourteen views; no automated WCAG A/AA violations (including ' +
    'contrast) at 390/1280 px and no overflow at 320/390/768/1280 px for views and proof, review and error states.');
}

/** Challenge inspection and review by keyboard, then the populated, review and error states. */
async function challenges() {
  const context = await isolatedContext(browser, { bypassCSP: true, reducedMotion: 'reduce' });
  const wallet = await syntheticWallet(context);
  const page = await context.newPage();
  const rpc = await syntheticRegistry(page);
  const proof = JSON.parse(await readFile('tools/verify/fixtures/bls-atlas16/vector.json', 'utf8'));
  const round = await syntheticRound(proof, { issuer: otherContract, curator: wallet.address, subject: wallet.address });
  rpc.challenge = round.state();
  await page.goto(origin + '/#challenges');
  const field = name => page.locator(`#challenge-form [name="${name}"]`);
  for (const [name, value] of Object.entries({ source: wallet.address, round: round.id, issuer: otherContract,
    issuerWasm: receipt.wasm_sha256 })) await field(name).fill(value);
  const press = async locator => {
    await tabTo(page, locator);
    await focusVisible(page);
    await page.keyboard.press('Enter');
  };
  await field('task').focus();
  await press(page.locator('#challenge-form-prepare'));
  await says(page, 'challenge-form-status', /Round inspected/);
  assert.equal((await focused(page)).id, 'challenge-form-status');
  await audit(page, 'challenge inspection');
  await press(page.getByRole('button', { name: 'Commit a model' }));
  assert.equal(await field('task').inputValue(), 'commit');
  assert.equal((await focused(page)).name, 'round', 'the chosen transition takes focus to its form');
  await field('model').fill(round.model);
  await field('model').press('Enter');
  await says(page, 'challenge-form-status', /Simulation passed/);
  assert.equal((await focused(page)).id, 'challenge-form-status');
  await audit(page, 'challenge review');
  await press(page.locator('#challenge-form-cancel'));
  assert.equal((await focused(page)).id, 'challenge-form-prepare', 'cancelling returns focus');
  for (const task of ['create', 'reveal', 'submit']) {
    await field('task').selectOption(task);
    await audit(page, 'challenge ' + task + ' form');
  }
  // Authoring by keyboard: values, commitments, download, then the handoff to the round form.
  const author = name => page.locator(`#author-form [name="${name}"]`);
  await author('w0').focus();
  await press(page.getByRole('button', { name: 'Create commitments', exact: true }));
  await says(page, 'author-form-status', /Enter a model, a benchmark or both/, 'bad');
  assert.equal((await focused(page)).id, 'author-form-status');
  await audit(page, 'authoring error');
  for (const [name, value] of Object.entries({ w0: 2, w1: 3, bias: 1, threshold: 10 })) await author(name).fill(String(value));
  await author('rows').fill(await readFile('examples/ml/atlas16.csv', 'utf8'));
  await press(page.getByRole('button', { name: 'Create commitments', exact: true }));
  await says(page, 'author-form-status', /Commitments created/, 'good');
  assert.equal((await focused(page)).id, 'author-form-status');
  await audit(page, 'authored commitments');
  const downloading = page.waitForEvent('download');
  await press(page.locator('#author-form-download'));
  await (await downloading).path();
  await press(page.locator('#author-form-use-model'));
  assert.equal((await focused(page)).name, 'model', 'the commitment takes focus to the commit form');
  await press(page.locator('#author-form-clear'));
  assert.equal((await focused(page)).name, 'w0', 'clearing returns focus to the first value');
  rpc.fault = { getLedgerEntries: 'http' };
  await field('task').selectOption('inspect');
  await page.locator('#challenge-form-prepare').click();
  await says(page, 'challenge-form-status', /./, 'bad');
  await audit(page, 'challenge RPC failure');
  assert.deepEqual(context.pageErrors, []);
  await context.close();
  console.log('PASS challenges: keyboard inspection, review and authoring; no axe violations or overflow in form, ' +
    'populated, review and error states.');
}

try {
  await keyboard();
  await focusManagement();
  await labelsContrastReflow();
  await challenges();
} finally {
  await browser.close();
}
