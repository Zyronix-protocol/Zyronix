import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { readFile } from 'node:fs/promises';
import { exerciseDelegation } from './delegation-smoke.mjs';
import { chromium } from 'playwright';

const origin = process.env.ZYRONIX_REVIEW_URL ?? 'http://127.0.0.1:3014';
const screenshots = 'dist/browser-review';
const endpoint = new URL(origin);
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname), 'Browser tests require a loopback server');
await mkdir('dist/browser-review/downloads', { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
const receipt = JSON.parse(await readFile('docs/deployments/bls-challenge-testnet.json', 'utf8'));
const transactionKeys = ['challenge_create', 'challenge_commit', 'challenge_reveal', 'challenge_submit', 'challenge_finalize'];

async function heading(page, name) {
  await page.getByRole('heading', { level: 1, name }).waitFor();
}

async function noOverflow(page) {
  const width = await page.evaluate(() => ({
    available: document.documentElement.clientWidth,
    actual: document.documentElement.scrollWidth,
  }));
  assert.ok(width.actual <= width.available, `horizontal overflow at ${page.url()} ${JSON.stringify(width)}`);
}

try {
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await desktop.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(origin);
  await heading(page, /Private intelligence/);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Skip to content');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'main');

  assert.equal(await page.locator('#workspace-navigation').isHidden(), true);
  await page.screenshot({ path: `${screenshots}/product-home-desktop.png`, fullPage: true });
  await page.locator('#workspace-link').click();
  await heading(page, 'Protocol dashboard');
  assert.equal(await page.locator('#workspace-navigation').isVisible(), true);
  assert.equal(await page.locator('#protocol-tools').getAttribute('open'), null);
  await page.screenshot({ path: `${screenshots}/workspace-dashboard-desktop.png`, fullPage: true });
  await page.locator('#protocol-tools summary').click();
  await page.locator('.workspace-nav a[href="#core-v2"]').click();
  await heading(page, /Core V2/);
  assert.equal(await page.locator('#protocol-tools').getAttribute('open'), '');
  await page.locator('#home-link').click();
  await heading(page, /Private intelligence/);
  assert.equal(await page.locator('#workspace-navigation').isHidden(), true);

  const protocol = page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'How it works' });
  await protocol.focus();
  await page.keyboard.press('Enter');
  await heading(page, 'How Zyronix verifies a private evaluation');
  assert.equal(new URL(page.url()).pathname, '/protocol/');
  assert.equal(await page.getByRole('link', { name: 'How it works', exact: true }).getAttribute('aria-current'), 'page');
  await page.screenshot({ path: `${screenshots}/protocol-desktop.png`, fullPage: true });

  const disclosure = page.locator('summary').first();
  await disclosure.focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('details').first().getAttribute('open'), '');
  await page.keyboard.press('Space');
  assert.equal(await page.locator('details').first().getAttribute('open'), null);
  await page.getByRole('link', { name: 'Solutions', exact: true }).click();
  await heading(page, 'What you can build with evaluation proofs');
  assert.equal(new URL(page.url()).pathname, '/solutions/');
  await page.screenshot({ path: `${screenshots}/solutions-desktop.png`, fullPage: true });
  for (const [label, path, expected] of [
    ['Stellar', '/stellar/', /Stellar makes the verification record/],
    ['Soroban', '/soroban/', /Private computation stays off-chain/],
    ['Evidence', '/network/', /Recorded deployment receipts/],
    ['Privacy', '/privacy/', /Proofs can hide inputs/],
    ['Developers', '/developers/', /Integrate a claim only after/],
  ]) {
    await page.getByRole('link', { name: label, exact: true }).click();
    await heading(page, expected);
    assert.equal(new URL(page.url()).pathname, path);
    assert.equal(await page.getByRole('link', { name: label, exact: true }).getAttribute('aria-current'), 'page');
    await noOverflow(page);
    await page.screenshot({ path: `${screenshots}/${label.toLowerCase()}-desktop.png`, fullPage: true });
  }

  await page.goto(origin + '/solutions/');
  await page.getByRole('link', { name: 'Open the recorded challenge timeline' }).click();
  await heading(page, /Core V2/);
  assert.equal(new URL(page.url()).hash, '#challenge-title');
  const timeline = page.getByRole('list', { name: 'Recorded challenge transactions' });
  await timeline.waitFor();
  assert.match(await timeline.ariaSnapshot(), /list "Recorded challenge transactions":/);
  assert.equal(await timeline.getByRole('listitem').count(), 5);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'challenge-title');
  assert.equal(await page.getByRole('link', { name: 'Core V2', exact: true }).getAttribute('aria-current'), 'page');
  assert.equal(await page.getByRole('link', { name: 'How it works', exact: true }).getAttribute('aria-current'), null);
  await page.locator('#challenge-evidence-status').getByText(/Recorded receipt loaded/).waitFor();
  const links = timeline.getByRole('link');
  await links.first().focus();
  for (const [index, key] of transactionKeys.entries()) {
    const active = await page.evaluate(() => ({ href: document.activeElement.href, name: document.activeElement.getAttribute('aria-label') }));
    const { hash, ledger } = receipt.transactions[key];
    assert.equal(active.href, `https://stellar.expert/explorer/testnet/tx/${hash}`);
    assert.match(active.name, new RegExp(ledger.toLocaleString('en')));
    assert.match(active.name, /transaction \(opens in a new tab\)/);
    await page.keyboard.press('Tab');
  }
  assert.deepEqual(pageErrors, []);
  await page.locator('.challenge-panel').screenshot({ path: `${screenshots}/timeline-desktop.png`, animations: 'disabled' });
  await page.goBack();
  await heading(page, 'What you can build with evaluation proofs');
  await page.getByRole('link', { name: 'Open Proof Studio' }).click();
  await heading(page, 'Proof Studio');
  assert.equal(await page.getByRole('button', { name: 'Generate proof locally' }).isVisible(), true);
  assert.equal(await page.getByRole('link', { name: 'Home', exact: true }).getAttribute('aria-current'), null);

  await exerciseDelegation(desktop, origin);
  const reflow = await desktop.newPage();
  for (const width of [320, 390, 680, 681, 760, 761, 920, 921, 1440]) {
    await reflow.setViewportSize({ width, height: 880 });
    for (const path of ['/', '/protocol/', '/solutions/', '/stellar/', '/soroban/', '/privacy/', '/network/', '/developers/', '/#dashboard', '/#studio', '/#core-v2', '/#delegation']) {
      await reflow.goto(origin + path);
      if (path === '/#core-v2') await reflow.locator('#challenge-timeline').waitFor();
      await noOverflow(reflow);
    }
  }

  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce',
  });
  const phone = await mobile.newPage();
  await phone.goto(origin + '/protocol/');
  await heading(phone, 'How Zyronix verifies a private evaluation');
  await phone.screenshot({ path: `${screenshots}/protocol-mobile.png`, fullPage: true });
  await phone.goto(origin + '/solutions/');
  await heading(phone, 'What you can build with evaluation proofs');
  await phone.screenshot({ path: `${screenshots}/solutions-mobile.png`, fullPage: true });
  for (const [label, path, expected] of [
    ['Stellar', '/stellar/', /Stellar makes the verification record/], ['Soroban', '/soroban/', /Private computation stays off-chain/],
    ['Evidence', '/network/', /Recorded deployment receipts/], ['Privacy', '/privacy/', /Proofs can hide inputs/], ['Developers', '/developers/', /Integrate a claim only after/],
  ]) { await phone.goto(origin + path); await heading(phone, expected); await noOverflow(phone); await phone.screenshot({ path: `${screenshots}/${label.toLowerCase()}-mobile.png`, fullPage: true }); }
  await phone.goto(origin + '/solutions/');
  await phone.getByRole('link', { name: 'Open the recorded challenge timeline' }).tap();
  const phoneTimeline = phone.locator('#challenge-timeline');
  await phoneTimeline.waitFor();
  assert.equal(await phoneTimeline.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length), 1);
  assert.equal(await phoneTimeline.locator('li').first().evaluate(el => getComputedStyle(el).animationName), 'none');
  await noOverflow(phone);
  await phoneTimeline.screenshot({ path: `${screenshots}/timeline-mobile.png` });

  const staticContext = await browser.newContext({ javaScriptEnabled: false });
  const staticPage = await staticContext.newPage();
  assert.equal((await staticPage.goto(origin + '/protocol')).ok(), true);
  await heading(staticPage, 'How Zyronix verifies a private evaluation');
  await staticPage.locator('summary').first().click();
  assert.equal(await staticPage.locator('details').first().getAttribute('open'), '');
  assert.equal((await staticPage.goto(origin + '/solutions')).ok(), true);
  await heading(staticPage, 'What you can build with evaluation proofs');

  // Hold the first receipt until the user has corrected and resubmitted the form.
  {
    const page = await desktop.newPage();
    await page.goto(origin + '/network/');
    await page.evaluate(() => {
      const original = window.fetch;
      let first = true;
      window.fetch = (url, options) => {
        if (!String(url).endsWith('v86-testnet.json')) return original(url, options);
        if (!first) return Promise.resolve(Response.json({}));
        first = false;
        return new Promise(resolve => {
          window.releaseReceipt = () => resolve(new Response(null, { status: 404 }));
        });
      };
    });
    const input = page.locator('#expected-subject');
    const button = page.getByRole('button', { name: 'Check live Testnet policy' });
    const subject = 'GBJ4Q32WQLRZDOOF7QAOZX5HONOHEKIGA4YFRJM6AVRJQPVB3IRT2KSO';
    await input.fill('invalid');
    await button.click();
    assert.equal(await input.evaluate(el => el.validity.customError), true);
    await input.fill(subject);
    assert.equal(await input.evaluate(el => el.checkValidity()), true);
    await button.click();
    await page.waitForFunction(() => typeof window.releaseReceipt === 'function');
    await input.fill('');
    assert.equal(await button.isEnabled(), true);
    await input.fill(subject);
    await button.click();
    const status = page.locator('#live-status');
    await status.filter({ hasText: /independently configured pins/ }).waitFor();
    await page.evaluate(() => window.releaseReceipt());
    assert.match(await status.innerText(), /independently configured pins/);
    await input.fill('another subject');
    assert.match(await status.innerText(), /Check the entered subject/);
    assert.equal(await page.locator('#live-facts').isHidden(), true);
    assert.equal(await page.locator('#transaction-status').isHidden(), true);
    await page.close();
  }

  for (const unavailable of [false, true]) {
    const evidencePage = await desktop.newPage();
    if (unavailable) await evidencePage.route('**/v86-testnet.json', route => route.fulfill({ status: 404 }));
    else await evidencePage.route('**/v86-testnet.json', route => route.fulfill({ json: { network: 'testnet', completed: true, contract: 'C-untrusted' } }));
    await evidencePage.goto(origin + '/network/');
    await evidencePage.locator('#expected-subject').fill('GBJ4Q32WQLRZDOOF7QAOZX5HONOHEKIGA4YFRJM6AVRJQPVB3IRT2KSO');
    await evidencePage.getByRole('button', { name: 'Check live Testnet policy' }).click();
    await evidencePage.getByRole('status').filter({ hasText: /No authorization established/ }).waitFor();
    assert.equal(await evidencePage.locator('#live-facts').isHidden(), true);
    assert.equal(await evidencePage.locator('#transaction-status').isHidden(), true);
    await evidencePage.close();
  }

  for (const invalid of [null, { ...receipt, source_commit: [receipt.source_commit] }]) {
    const negative = await desktop.newPage();
    await negative.route('**/bls-challenge-testnet.json', route => invalid === null
      ? route.fulfill({ status: 404 })
      : route.fulfill({ json: invalid }));
    await negative.goto(origin + '/#core-v2');
    await negative.getByRole('status').filter({ hasText: 'Historical challenge evidence unavailable or inconsistent.' }).waitFor();
    assert.equal(await negative.locator('#challenge-timeline').isHidden(), true);
    assert.equal(await negative.locator('#challenge-evidence-facts').isHidden(), true);
    assert.equal(await negative.locator('#challenge-timeline a').count(), 0);
    await negative.close();
  }

  const axeSource = await readFile(new URL(import.meta.resolve('axe-core')), 'utf8');
  const accessibility = await browser.newContext({ bypassCSP: true });
  const auditPage = await accessibility.newPage();
  for (const width of [390, 1440]) {
    await auditPage.setViewportSize({ width, height: 1000 });
    for (const path of ['/', '/protocol/', '/solutions/', '/stellar/', '/soroban/', '/privacy/', '/network/', '/developers/', '/#core-v2', '/#studio', '/#delegation']) {
      await auditPage.goto(origin + path);
      if (path === '/#core-v2') await auditPage.locator('#challenge-timeline').waitFor();
      await auditPage.evaluate(axeSource);
      const result = await auditPage.evaluate(async () => window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
      }));
      assert.deepEqual(result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) })), [],
        `Accessibility violations on ${path} at ${width}px`);
    }
  }
  await accessibility.close();
  console.log('PASS axe: no automated WCAG A/AA violations on eleven routes at desktop/mobile widths; manual review still required.');
  console.log('PASS Chromium: public routes with and without JavaScript, keyboard skip and disclosure, workspace and challenge deep links, history navigation, five receipt links and tab order, nine viewport widths, reduced motion, missing and malformed receipt UI; network evidence fails closed on missing or mismatched receipt.');
} finally {
  await browser.close();
}
