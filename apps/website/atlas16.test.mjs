import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { BLS_FR as SDK_FR } from '../../dist/sdk/typescript/src/bls.js';
import {
  BLS_FR, benchmarkCommitment, formatRows, hashFields, localScore, modelCommitment, pack, parseByte, parseRows,
  permute, randomSalt, readPrivateFile, writePrivateFile,
} from './atlas16.js';

const root = new URL('../../', import.meta.url);
const hex = value => value.toString(16).padStart(64, '0');
const example = parseRows(await readFile(new URL('examples/ml/atlas16.csv', root), 'utf8'));
const model = JSON.parse(await readFile(new URL('examples/ml/model.json', root), 'utf8'));
const edgeRows = Array.from({ length: 16 }, (_, i) => ({ features: [255, i], label: i % 2 === 0 }));
const salts = { model: hex(0x1234n), benchmark: hex(0xabcdefn) };

test('Poseidon matches the published permutation and signed Testnet evidence', async () => {
  assert.equal(BLS_FR, SDK_FR);
  // poseidonperm_x5_255_3 from the Poseidon authors' hadeshash repository, code/test_vectors.txt.
  assert.deepEqual(permute([0n, 1n, 2n]).map(hex), [
    '28ce19420fc246a05553ad1e8c98f5c9d67166be2c18e9e4cb4b4e317dd2a78a',
    '51f3e312c95343a896cfd8945ea82ba956c1118ce9b9859b6ea56637b4b1ddc4',
    '3b2b69139b235626a0bfb56c9527ae66a7bf486ad8c11c14d1da0c69bbe0f79a']);
  const { records } = JSON.parse(await readFile(new URL('docs/deployments/horizon-public-proofs.json', root), 'utf8'));
  assert.ok(Object.keys(records).length);
  for (const [name, claim] of Object.entries(records)) {
    const values = [claim.model_commitment, claim.input_commitment, claim.context].map(value => BigInt('0x' + value));
    assert.equal(hex(hashFields(4013n, [...values, BigInt(claim.output)])), claim.evidence, name);
  }
});

test('commitments match the Python reference and the Rust prover', () => {
  // Computed with experiments/bls12-381/poseidon.py and `zyronix-bls-prover commitments`.
  assert.equal(modelCommitment(model, salts.model), '3b841ba889b16c194ecd67662c2961ccf38ffef01dfba6b9ff56166b69526edb');
  assert.equal(benchmarkCommitment(example, salts.benchmark),
    '2506d5e0f046713deaa0228ebd45bcc697e1e15b97ffdeca2f6e84886202f429');
  assert.equal(modelCommitment({ weights: [255, 0], bias: 255, threshold: 255 }, hex(BLS_FR - 1n)),
    '05fa8c8558a73834ede6e4d2aae2c9c7c0946c611cc871057f1f39b3fc8aea12');
  assert.equal(benchmarkCommitment(edgeRows, salts.benchmark),
    '6d84778e76cb1aa8df0c71ed0e7805766296afaa94b47f7404be0424152328c5');
});

test('commitments depend on every value, the row order and the salt', () => {
  const base = benchmarkCommitment(example, salts.benchmark);
  assert.notEqual(benchmarkCommitment([...example].reverse(), salts.benchmark), base);
  assert.notEqual(benchmarkCommitment(example, salts.model), base);
  assert.notEqual(benchmarkCommitment(example.with(15, { ...example[15], label: !example[15].label }), salts.benchmark), base);
  for (const changed of [{ weights: [3, 2] }, { bias: 2 }, { threshold: 11 }]) {
    assert.notEqual(modelCommitment({ ...model, ...changed }, salts.model), modelCommitment(model, salts.model));
  }
});

test('noncanonical fields, salts and oversized packing are refused', () => {
  for (const values of [[BLS_FR], [-1n], [1], ['1'], [true]]) assert.throws(() => hashFields(1n, values), /canonical/);
  assert.throws(() => pack(Array(32).fill(0)), /Too many/);
  for (const salt of [undefined, '', hex(0n), hex(BLS_FR), 'A'.repeat(64), '1'.repeat(63)]) {
    assert.throws(() => modelCommitment(model, salt), /Model salt/);
    assert.throws(() => benchmarkCommitment(example, salt), /Benchmark salt/);
  }
});

test('typed values and benchmark rows accept only the documented format', () => {
  assert.deepEqual(['0', '7', '255'].map(value => parseByte(value, 'x')), [0, 7, 255]);
  for (const bad of ['', '256', '-1', '1.5', '1e2', ' 1', '0x1', '1000']) assert.throws(() => parseByte(bad, 'x'), /0 to 255/);
  const text = formatRows(example), lines = text.split('\n');
  assert.deepEqual(parseRows(text), example);
  assert.deepEqual(parseRows('\uFEFF' + lines.join('\r\n') + '\r\n'), example);
  assert.throws(() => parseRows(lines.slice(1).join('\n')), /first benchmark line/);
  assert.throws(() => parseRows(lines.slice(0, 16).join('\n')), /exactly 16 rows.*found 15/);
  assert.throws(() => parseRows(text + '\n1,1,1'), /found 17/);
  assert.throws(() => parseRows(text.replace('\n1,0,0', '\n\n1,0,0')), /found 17/);
  for (const [row, message] of [['1,2', /Row 1: expected/], ['1,2,3', /label must be 0 or 1/], ['1,256,0', /Row 1, x1/],
    ['1,2,true', /label/], ['1,2,0,0', /Row 1: expected/]]) {
    assert.throws(() => parseRows(lines.with(1, row).join('\n')), message, row);
  }
});

test('the local score follows the prover comparison without overflow', () => {
  assert.equal(localScore(model, example), 13);
  assert.equal(localScore({ weights: [255, 255], bias: 255, threshold: 255 }, edgeRows), 8);
  assert.equal(localScore({ weights: [0, 0], bias: 9, threshold: 10 }, edgeRows), 8);
});

test('salts are canonical, nonzero and rejection sampled', () => {
  const queue = [0n, BLS_FR, BLS_FR - 1n];
  const random = bytes => { bytes.set(Buffer.from(hex(queue.shift()), 'hex')); return bytes; };
  assert.equal(randomSalt(random), hex(BLS_FR - 1n));
  assert.equal(queue.length, 0);
  assert.notEqual(randomSalt(), randomSalt());
});

test('private files restore the same commitments and refuse unclear content', () => {
  const parts = { model: { value: model, salt: salts.model }, benchmark: { value: example, salt: salts.benchmark } };
  const witness = writePrivateFile(parts);
  assert.deepEqual(Object.keys(JSON.parse(witness)).sort(),
    ['benchmark_salt', 'bias', 'model_salt', 'rows', 'threshold', 'weights']);
  assert.deepEqual(readPrivateFile(witness), parts);
  for (const name of ['model', 'benchmark']) {
    assert.deepEqual(readPrivateFile(writePrivateFile({ [name]: parts[name] })), { [name]: parts[name] });
  }
  assert.deepEqual(readPrivateFile(JSON.stringify(model)), { model: { value: model } });
  const change = values => JSON.stringify({ ...JSON.parse(witness), ...values });
  for (const [text, message] of [['x', /not valid JSON/], ['[]', /JSON object/], ['null', /JSON object/], ['{}', /no complete/],
    [change({ proof: {} }), /unknown fields/], [JSON.stringify({ rows: example, model_salt: salts.model }), /no complete/],
    [JSON.stringify({ weights: [1, 2] }), /Bias/], [change({ weights: [1] }), /two weights/],
    [change({ weights: ['1', 2] }), /Weight 1/], [change({ threshold: 256 }), /Decision threshold/],
    [change({ rows: example.slice(1) }), /exactly 16/], [change({ rows: example.with(3, { features: [1, 2], label: 1 }) }), /Row 4/],
    [change({ rows: example.with(3, { ...example[3], extra: 1 }) }), /Row 4/], [change({ model_salt: hex(0n) }), /Model salt/],
    [change({ benchmark_salt: null }), /Benchmark salt/]]) {
    assert.throws(() => readPrivateFile(text), message, text.slice(0, 60));
  }
});
