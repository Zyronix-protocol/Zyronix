import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Account, Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { digest } from './evaluation-evidence.mjs';
import { validateVector, submit, confirm } from '../../dist/nexus/certification.js';

test('saved Atlas16 proof must match the vector, evaluation and public commitments', async () => {
  const vector = JSON.parse(await readFile('tools/verify/fixtures/bls-v10-testnet/vector.json', 'utf8'));
  const e = vector.evaluation;
  const draft = { id: 'evaluation', relation: 'AtlasThreshold', row_count: 16,
    model_commitment: e.model_commitment, benchmark_commitment: e.benchmark_commitment };
  const proof = { evaluation_id: draft.id, relation: vector.relation, proof_id: await digest(vector),
    key_sha256: await digest(vector.key), context_hex: e.context, metric: e.minimum_correct, evidence_hex: e.evidence };
  await validateVector(vector, proof, draft);
  for (const key of Object.keys(proof)) {
    await assert.rejects(validateVector(vector, { ...proof, [key]: null }, draft), /original public/);
  }
  await assert.rejects(validateVector(vector, proof, { ...draft, model_commitment: '' }), /original public/);
});

function setup() {
  const signer = Keypair.random(), subject = signer.publicKey(), events = [];
  const tx = new TransactionBuilder(new Account(subject, '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.manageData({ name: 'unit-test', value: 'unit-test' })).setTimeout(120).build();
  const hash = Buffer.from(tx.hash()).toString('hex');
  const server = {
    async sendTransaction(signed) {
      assert.equal(Buffer.from(signed.hash()).toString('hex'), hash);
      events.push('send');
      return { hash, status: 'PENDING' };
    },
    async pollTransaction(id) {
      assert.equal(id, hash);
      events.push('poll');
      return { status: 'NOT_FOUND' };
    },
  };
  const review = { tx, pins: { subject }, client: { server, async assertIssuer() {} } };
  const wallet = {
    async account() { return subject; },
    async signTransaction(encoded, options) {
      assert.deepEqual(options, { networkPassphrase: Networks.TESTNET, address: subject });
      const signed = TransactionBuilder.fromXDR(encoded, Networks.TESTNET);
      signed.sign(signer);
      return { signedTxXdr: signed.toXDR(), signerAddress: subject };
    },
  };
  const run = (guard = async () => {}) => submit(review, guard, id => {
    assert.equal(id, hash);
    events.push('remember');
  }, wallet);
  return { wallet, review, events, hash, run };
}

test('save hash before sending and recover pending confirmation without sending again', async () => {
  const { run, events, review, hash } = setup();
  await assert.rejects(run(), /Confirmation pending/);
  await assert.rejects(confirm(review.pins, null, hash, review.client), /Confirmation pending/);
  assert.deepEqual(events, ['remember', 'send', 'poll', 'poll']);
});

test('wallet rejection, a changed account, invalid signature and lost membership stop submission', async () => {
  for (const reason of ['declined', 'account', 'signature', 'membership']) {
    const { wallet, review, events, run } = setup();
    const sign = wallet.signTransaction;
    wallet.signTransaction = async (...args) => {
      if (reason === 'declined') return { error: true };
      if (reason === 'account') wallet.account = async () => Keypair.random().publicKey();
      if (reason === 'signature') {
        const wrong = TransactionBuilder.fromXDR(args[0], Networks.TESTNET);
        wrong.sign(Keypair.random());
        return { signedTxXdr: wrong.toXDR(), signerAddress: review.pins.subject };
      }
      return sign(...args);
    };
    let checks = 0;
    await assert.rejects(run(async () => {
      if (++checks === 2 && reason === 'membership') throw Error('membership');
    }), new RegExp(reason));
    assert.deepEqual(events, []);
  }
});
