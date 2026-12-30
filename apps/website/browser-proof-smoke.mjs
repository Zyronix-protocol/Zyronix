import { generateTestProof, importProof } from './synthetic-testnet.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const origin = process.env.ZYRONIX_REVIEW_URL ?? 'http://127.0.0.1:3014';
const endpoint = new URL(origin);
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname), 'Browser tests require a loopback server');
await mkdir('dist/browser-review/downloads', { recursive: true });
const browser = await chromium.launch({ downloadsPath: 'dist/browser-review/downloads', executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
try {
  const page = await browser.newPage();
  const requests = new Set();
  const errors = [];
  const workers = [];
  page.on('request', request => requests.add(request.url()));
  page.on('pageerror', error => errors.push(error.message));
  page.on('worker', worker => workers.push(worker.url()));
  await page.goto(origin);
  await page.goto(origin + '/#studio');
  await importProof(page, await generateTestProof(page));
  await page.getByRole('heading', { name: 'Proof Studio', exact: true }).waitFor();
  await page.getByText('Proof verified locally with its development key.', { exact: false }).waitFor();
  assert.ok((await page.locator('#proof-facts').innerText()).includes('4 / 4 correct'));
  await page.screenshot({ path: 'dist/browser-review/studio-proof-desktop.png', fullPage: true });

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download proof' }).click();
  const download = await downloading;
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const buffer = Buffer.concat(chunks);
  const proof = JSON.parse(buffer.toString());
  assert.equal(proof.type, 'sample');
  assert.deepEqual(Object.keys(proof).sort(), ['evaluation', 'key', 'type', 'version']);
  assert.equal(proof.evaluation.score, 4);
  await page.getByRole('button', { name: 'Import proof' }).click();
  const comparison = {
    format: 'nexus-commitments-v1', draft_id: 'a'.repeat(32), relation: 'ReferenceExact',
    model_commitment: proof.evaluation.model_commitment,
    benchmark_commitment: proof.evaluation.benchmark_commitment,
  };
  const attachDraft = value => page.locator('#draft-file').setInputFiles({
    name: 'comparison.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)),
  });
  await attachDraft(comparison);
  await page.locator('#studio-import input[type=file]').setInputFiles({
    name: download.suggestedFilename(), mimeType: 'application/json', buffer,
  });
  await page.getByRole('button', { name: 'Check proof', exact: true }).click();
  await page.getByText('Proof verified locally with its development key.', { exact: false }).waitFor();
  assert.match(await page.innerText('#proof-facts'), /Both supplied commitments match/);
  await attachDraft({ ...comparison, model_commitment: 'f'.repeat(64) });
  assert.ok(await page.locator('#proof-output').isHidden());
  await page.locator('#studio-import [name=bundle]').setInputFiles({
    name: 'repeat.json', mimeType: 'application/json', buffer,
  });
  await page.locator('#studio-import button[type=submit]').click();
  await page.getByText('The proof and draft commitments differ.', {exact: false}).waitFor();
  assert.ok(await page.locator('#proof-output').isHidden());
  assert.equal(await page.innerText('#proof-facts'), '');
  assert.deepEqual(errors, []);
  assert.equal(workers.length, 4);
  assert.ok(workers.every(worker => worker === origin + '/proof-worker.js'));
  assert.ok([...requests].every(url => url.startsWith(origin + '/') || url.startsWith('blob:')));
  console.log('PASS Chromium with real WASM: fresh sample, local verification, public export and re-import, four dedicated proof workers, zero external page requests.');
} finally {
  await browser.close();
}
