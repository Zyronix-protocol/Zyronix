// SYNTHETIC Freighter and Stellar RPC doubles for browser UI tests.
// They drive interface states only. Nothing answered here is a wallet consent,
// a ledger read, a deployment receipt or evidence that a proof is valid.
// Proofs checked against these doubles are still generated and verified by the real WASM.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  Address, Keypair, Networks, SorobanDataBuilder, StrKey, TransactionBuilder, nativeToScVal, scvSortedMap, xdr,
} from '@stellar/stellar-sdk';
import { chromium } from 'playwright';
import { admissionValue, challengeConfigValue, challengeSeal } from '../../dist/sdk/typescript/src/bls.js';
import { keyValue } from '../../dist/sdk/typescript/src/index.js';

export const origin = process.env.ZYRONIX_REVIEW_URL ?? 'http://127.0.0.1:3014';
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname), 'Browser tests require a loopback server');
export const RPC = 'https://soroban-testnet.stellar.org/';
export const receipt = JSON.parse(await readFile(new URL('../../docs/deployments/testnet.json', import.meta.url), 'utf8'));
export const hex32 = n => Buffer.alloc(32, n).toString('hex');

export const launch = () => chromium.launch({
  downloadsPath: 'dist/browser-review/downloads',
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
});

/** A context that cannot reach any host except the loopback site and a mocked RPC. */
export async function isolatedContext(browser, options = {}) {
  const context = await browser.newContext(options);
  context.external = [];
  context.pageErrors = [];
  await context.route(url => !url.href.startsWith(origin + '/') && url.protocol !== 'blob:', route => {
    context.external.push(route.request().url());
    return route.abort();
  });
  context.on('page', page => page.on('pageerror', error => context.pageErrors.push(error.message)));
  return context;
}

/** Answers the Freighter page-message protocol in place of the browser extension. */
export async function syntheticWallet(context, key = Keypair.random()) {
  const wallet = {
    key, address: key.publicKey(), passphrase: Networks.TESTNET,
    access: 'grant', sign: 'sign', hold: null, requests: [],
  };
  const rejected = { apiError: { code: -4, message: 'The user rejected this request.' } };
  await context.exposeFunction('__syntheticFreighter', async message => {
    wallet.requests.push(message.type);
    switch (message.type) {
      case 'REQUEST_CONNECTION_STATUS': return { isConnected: true };
      case 'REQUEST_ALLOWED_STATUS': return { isAllowed: true };
      case 'REQUEST_NETWORK_DETAILS':
        return { networkDetails: { network: 'SYNTHETIC', networkPassphrase: wallet.passphrase } };
      case 'REQUEST_ACCESS':
        await wallet.hold;
        return wallet.access === 'reject' ? rejected : { publicKey: wallet.address };
      case 'SUBMIT_TRANSACTION': {
        if (wallet.sign === 'reject') return rejected;
        let transaction = TransactionBuilder.fromXDR(message.transactionXdr, Networks.TESTNET);
        if (wallet.sign === 'changed-envelope') {
          const envelope = xdr.TransactionEnvelope.fromXDR(message.transactionXdr, 'base64');
          const tx = envelope.value.tx;
          const changed = new xdr.Transaction({
            sourceAccount: tx.sourceAccount, fee: tx.fee + 1, seqNum: tx.seqNum, cond: tx.cond,
            memo: tx.memo, operations: tx.operations, ext: tx.ext,
          });
          transaction = TransactionBuilder.fromXDR(xdr.TransactionEnvelope.envelopeTypeTx(
            new xdr.TransactionV1Envelope({ tx: changed, signatures: [] })).toXDR('base64'), Networks.TESTNET);
        }
        if (wallet.sign === 'wrong-key') {
          // Right key hint, signature made by another key.
          const forged = Keypair.random().signDecorated(transaction.hash());
          transaction.signatures.push(new xdr.DecoratedSignature({
            hint: wallet.key.signatureHint(), signature: forged.signature,
          }));
        } else if (wallet.sign !== 'unsigned') {
          transaction.sign(wallet.key);
        }
        return { signedTransaction: transaction.toXDR(), signerAddress: wallet.address };
      }
      case 'SUBMIT_AUTH_ENTRY':
        // Only the opt-in Testnet exercise sets signEntry, once per reviewed request.
        if (wallet.signEntry) return wallet.signEntry(message);
        if (wallet.sign === 'reject') return rejected;
        assert.fail('No test approves a synthetic authorization entry');
        break;
      default: assert.fail('Unexpected wallet request ' + message.type);
    }
  });
  await context.addInitScript(() => {
    window.addEventListener('message', async ({ source, data }) => {
      if (source !== window || data?.source !== 'FREIGHTER_EXTERNAL_MSG_REQUEST') return;
      const answer = await window.__syntheticFreighter(data);
      window.postMessage({ ...answer, source: 'FREIGHTER_EXTERNAL_MSG_RESPONSE', messagedId: data.messageId },
        window.location.origin);
    });
  });
  return wallet;
}

const symbol = xdr.ScVal.scvSymbol;
const bytes = value => xdr.ScVal.scvBytes(Buffer.from(value, 'hex'));
const address = value => Address.fromString(value).toScVal();
const u256 = value => nativeToScVal(BigInt('0x' + value), { type: 'u256' });
const u32 = xdr.ScVal.scvU32;
const bool = xdr.ScVal.scvBool;
const map = object => scvSortedMap(Object.entries(object).map(([key, val]) =>
  new xdr.ScMapEntry({ key: symbol(key), val })));

function ledgerEntry(key) {
  const value = key.value;
  if (key.type === 'account') return xdr.LedgerEntryData.account(new xdr.AccountEntry({
    accountId: value.accountId, balance: 100000000n, seqNum: 42n, numSubEntries: 0, inflationDest: null,
    flags: 0, homeDomain: '', thresholds: new Uint8Array(4), signers: [], ext: xdr.AccountEntryExt.v0(),
  }));
  return xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({
    ...value, ext: xdr.ExtensionPoint.v0(), val: xdr.ScVal.scvContractInstance(new xdr.ScContractInstance({
      executable: xdr.ContractExecutable.contractExecutableWasm(Buffer.from(receipt.wasm_sha256, 'hex')),
      storage: null,
    })),
  }));
}

/**
 * The reference verifier's registry as the UI reads it. `record` supplies the public
 * commitments and key of a proof so that the real WASM has something to check against.
 * `fault` maps an RPC method (or contract function) to 'abort', 'http', 'rpc-error' or 'hold'.
 */
export async function syntheticRegistry(page, record = {}) {
  const rpc = { record, fault: {}, sent: [], calls: [], bodies: [], passphrase: Networks.TESTNET, latest: 115,
    release: () => {} };
  await page.route(RPC + '**', async route => {
    const { id, method, params } = route.request().postDataJSON();
    rpc.bodies.push(route.request().postData());
    let name = method, call;
    if (method === 'simulateTransaction') {
      call = TransactionBuilder.fromXDR(params.transaction, Networks.TESTNET).operations[0].func.invokeContract;
      name = call.functionName.toString();
    }
    rpc.calls.push(name);
    const fault = rpc.fault[name];
    if (fault === 'abort') return route.abort();
    if (fault === 'http') return route.fulfill({ status: 500, body: 'synthetic outage' });
    if (fault === 'rpc-error') {
      return route.fulfill({ json: { jsonrpc: '2.0', id, error: { code: -32603, message: 'synthetic RPC error' } } });
    }
    if (fault === 'hold') await new Promise(resolve => { rpc.release = resolve; });
    let result;
    if (method === 'getNetwork') result = { passphrase: rpc.passphrase, protocolVersion: 30 };
    else if (method === 'getHealth') result = { latestLedger: rpc.latest, status: 'healthy' };
    // All-zero XDR is the smallest header and close metadata the SDK parser accepts.
    else if (method === 'getLatestLedger') result = { id: hex32(1), sequence: 115, protocolVersion: 30, closeTime: '1',
      headerXdr: Buffer.alloc(324).toString('base64'), metadataXdr: Buffer.alloc(412).toString('base64') };
    else if (method === 'getLedgerEntries') result = { latestLedger: 110, entries: params.keys.map(key => ({
      key, liveUntilLedgerSeq: 150, lastModifiedLedgerSeq: 100,
      xdr: ledgerEntry(xdr.LedgerKey.fromXDR(key, 'base64')).toXDR('base64'),
    })) };
    else if (method === 'sendTransaction') {
      const transaction = TransactionBuilder.fromXDR(params.transaction, Networks.TESTNET);
      rpc.sent.push(transaction);
      result = { status: rpc.sendStatus ?? 'ERROR', hash: transaction.hash().toString('hex'),
        latestLedger: 115, latestLedgerCloseTime: '1' };
    } else {
      assert.equal(method, 'simulateTransaction', `Unexpected RPC method ${method}`);
      if (name === 'certify' && rpc.simulationError) {
        return route.fulfill({ json: { jsonrpc: '2.0', id, result: { latestLedger: 110, error: 'synthetic denial' } } });
      }
      const { evaluation, key, subject } = rpc.record;
      const auth = [];
      let value;
      const authorize = (invocation = call) => auth.push(new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
        rootInvocation: new xdr.SorobanAuthorizedInvocation({
          function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invocation), subInvocations: [],
        }),
      }).toXDR('base64'));
      const challenged = rpc.challenge && challengeAnswer(rpc.challenge, name, call, authorize);
      if (challenged?.error) {
        return route.fulfill({ json: { jsonrpc: '2.0', id, result: { latestLedger: 110, error: challenged.error } } });
      }
      if (challenged) value = challenged.value;
      else switch (name) {
        case 'profile':
          value = map({ model: bytes(hex32(20)), benchmark: bytes(hex32(21)), circuit: bytes(hex32(22)), key: keyValue(key) });
          break;
        case 'profile_active': value = bool(true); break;
        case 'context': value = u256(evaluation.context); break;
        case 'model': value = map({ owner: address(receipt.source), commitment: u256(evaluation.model_commitment) }); break;
        case 'benchmark': value = map({ owner: address(receipt.source), commitment: u256(evaluation.benchmark_commitment) }); break;
        case 'certificate':
          value = map({ profile: bytes(receipt.profile), subject: address(subject ?? receipt.source), score: u32(4),
            evidence: u256(hex32(1)), nonce: bytes(receipt.nonce), issued_at: u32(100), revoked: bool(false) });
          break;
        case 'certify':
          value = bytes(hex32(30));
          authorize();
          break;
        default: assert.fail('Unexpected contract call ' + name);
      }
      result = { latestLedger: 110, minResourceFee: '400',
        transactionData: new SorobanDataBuilder().setResourceFee(400).build().toXDR('base64'),
        results: [{ xdr: value.toXDR('base64'), auth }] };
    }
    await route.fulfill({ json: { jsonrpc: '2.0', id, result } });
  });
  return rpc;
}

const sha256 = data => createHash('sha256').update(data).digest('hex');
/** Core V2 record IDs: the contract hashes a domain symbol followed by the record fields. */
export const contentId = (domain, ...values) => sha256(xdr.ScVal.scvVec([symbol(domain), ...values]).toXDR());
const variant = name => xdr.ScVal.scvVec([symbol(name)]);
const nothing = xdr.ScVal.scvVoid();

/**
 * One synthetic Core V2 round. `state` holds what a test wants the issuer to report:
 * { config, phase, benchmark, model, result, nonce, context, admission, active, proofValid,
 *   denial, returns, authorization }. No proof is verified here.
 */
function challengeAnswer(state, name, call, authorize) {
  const optional = (value, encode) => value == null ? nothing : encode(value);
  const reads = {
    challenge_get: () => optional(state.phase && state.config, config => map({
      benchmark: optional(state.benchmark, u256), config: challengeConfigValue(config), phase: variant(state.phase),
      revealed_at: state.benchmark ? u32(205) : nothing,
    })),
    challenge_model: () => optional(state.model, u256),
    challenge_result: () => optional(state.result, ({ profile, certificate }) => map({
      certificate: bytes(certificate), profile: bytes(profile), submitted_at: u32(310),
    })),
    challenge_nonce: () => bytes(state.nonce),
    context: () => u256(state.context),
    profile: () => optional(state.admission, admissionValue),
    profile_active: () => bool(state.active ?? true),
    verify_atlas: () => bool(state.proofValid ?? true),
    certificate: () => map({ evidence: u256(hex32(1)), issued_at: u32(310), metric: u32(13),
      nonce: bytes(state.nonce), profile: bytes(state.result.profile), relation: variant('AtlasThreshold'),
      revoked: bool(false), subject: address(state.admission.model_owner) }),
  };
  if (Object.hasOwn(reads, name)) return { value: reads[name]() };
  if (!name.startsWith('challenge_')) return;
  if (state.denial) return { error: state.denial };
  const args = call.args;
  let value = nothing;
  if (name === 'challenge_create') value = bytes(contentId('ZROUNDV2', args[0]));
  if (name === 'challenge_finish') value = variant('Finalized');
  if (name === 'challenge_submit') value = bytes(contentId('ZCERTV2', args[1], args[2], bytes(state.nonce)));
  if (state.returns) value = bytes(state.returns);
  if (state.authorization === 'other-call') {
    authorize(new xdr.InvokeContractArgs({
      contractAddress: call.contractAddress, functionName: 'challenge_cancel', args: [bytes(hex32(9))],
    }));
  } else if (name !== 'challenge_finish' || state.authorization === 'extra') authorize();
  return { value };
}

const referenceContract = receipt.contract;
export const otherContract = StrKey.encodeContract(new Uint8Array(32).fill(9));

/** Waits for a status line to show the message with the expected tone (pending text has none). */
export async function says(page, id, pattern, tone) {
  const selector = tone ? `#${id}[data-tone="${tone}"]` : '#' + id;
  await page.locator(selector).filter({ hasText: pattern }).waitFor({ state: 'attached', timeout: 30_000 });
}

export async function generateTestProof(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const worker = new Worker('/proof-worker.js', { type: 'module' });
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (data.error) reject(Error(data.error));
      else resolve({ type: 'sample', version: 1, key: data.value.key, evaluation: data.value.evaluation });
    };
    worker.onerror = reject;
    worker.postMessage({ request: { operation: 'sample' } });
  }));
}

/** A genuine sample proof made by the shipped WASM, taken from the public download. */
export async function downloadSample(page) {
  await page.goto(origin + '/#studio');
  await importProof(page, await generateTestProof(page));
  await says(page, 'proof-status', /verified locally/, 'good');
  return downloadProof(page);
}

export async function downloadProof(page) {
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download proof' }).click();
  return JSON.parse(await readFile(await (await downloading).path(), 'utf8'));
}

export const jsonFile = (name, value) => ({
  name, mimeType: 'application/json',
  buffer: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)),
});

export async function importProof(page, value) {
  await page.getByRole('button', { name: 'Import proof' }).click();
  await page.locator('#studio-import [name=bundle]').setInputFiles(jsonFile('proof.json', value));
  await page.getByRole('button', { name: 'Check proof', exact: true }).click();
}

/** Rebinds a real sample proof to the synthetic registry so certification controls appear. */
export const testnetPackage = (sample, subject) => ({
  version: 1, type: 'testnet', evaluation: sample.evaluation,
  binding: { contract: referenceContract, profile: receipt.profile, subject, nonce: receipt.nonce },
});

export async function openCertification(page, rpc, sample, subject) {
  rpc.record = { ...rpc.record, evaluation: sample.evaluation, key: sample.key };
  await page.goto(origin + '/#studio');
  await importProof(page, testnetPackage(sample, subject));
  await says(page, 'proof-status', /Ready for certification/, 'good');
}

/**
 * A synthetic round around a public Atlas16 proof package: the config, the secrets behind its
 * seal, the admitted profile and the state a test's `rpc.challenge` starts from.
 */
export async function syntheticRound(proof, { issuer, curator, subject }) {
  const benchmark = proof.evaluation.benchmark_commitment, model = proof.evaluation.model_commitment;
  const opening = hex32(0x5a);
  const windows = { curator, round_salt: hex32(0x11), commit_end: 200, reveal_end: 300, submit_end: 400 };
  const config = { ...windows, seal: await challengeSeal(issuer, windows, benchmark, opening) };
  const admission = { relation: proof.relation, model_owner: subject, benchmark_owner: curator,
    model_commitment: model, benchmark_commitment: benchmark, circuit_digest: hex32(0x22),
    setup_digest: hex32(0x33), key: proof.key };
  const nonce = hex32(0x44);
  return {
    benchmark, model, opening, config, nonce,
    id: contentId('ZROUNDV2', challengeConfigValue(config)),
    profile: contentId('ZPROFV2', admissionValue(admission)),
    state: (overrides = {}) => ({ config, phase: 'Committing', benchmark: null, model: null, result: null,
      nonce, context: proof.evaluation.context, admission, ...overrides }),
  };
}
