// Atlas16-BLS12-381 commitments and private witness files, computed on the user's device.
// Poseidon is written from the paper, like experiments/bls12-381/poseidon.py: no constants are
// copied from the Rust prover, so the shared vectors compare independent implementations.
// BigInt arithmetic is not constant time. Use synthetic data only.

export const BLS_FR = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;

export const ROWS = 16;
export const HEADER = 'x0,x1,label';
const MODEL_DOMAIN = 2011n, BENCHMARK_DOMAIN = 2012n;
const WIDTH = 3, RATE = 2, FULL = 8, PARTIAL = 57, FIELD_BITS = 255;
const mod = value => ((value % BLS_FR) + BLS_FR) % BLS_FR;
const fieldHex = value => value.toString(16).padStart(64, '0');

function power(base, exponent) {
  let result = 1n;
  for (; exponent; exponent >>= 1n, base = mod(base * base)) if (exponent & 1n) result = mod(result * base);
  return result;
}

/** Appendix F self-shrinking Grain generator: prime field, x^5 S-box, then the instance sizes. */
function* grain() {
  const bits = (value, size) => value.toString(2).padStart(size, '0');
  const state = [...('010000' + bits(FIELD_BITS, 12) + bits(WIDTH, 12) + bits(FULL, 10) + bits(PARTIAL, 10) +
    '1'.repeat(30))].map(Number);
  let start = 0;
  const step = () => {
    const at = offset => state[(start + offset) % 80];
    const bit = at(62) ^ at(51) ^ at(38) ^ at(23) ^ at(13) ^ at(0);
    state[start] = bit;
    start = (start + 1) % 80;
    return bit;
  };
  for (let i = 0; i < 160; i++) step();
  for (;;) {
    const keep = step(), bit = step();
    if (keep) yield bit;
  }
}

let cached;
function parameters() {
  if (cached) return cached;
  const stream = grain();
  const integer = () => {
    let digits = '0b';
    for (let i = 0; i < FIELD_BITS; i++) digits += stream.next().value;
    return BigInt(digits);
  };
  const canonical = () => {
    for (;;) {
      const value = integer();
      if (value < BLS_FR) return value;
    }
  };
  const constants = Array.from({ length: FULL + PARTIAL }, () => Array.from({ length: WIDTH }, canonical));
  const points = Array.from({ length: 2 * WIDTH }, () => mod(integer()));
  const xs = points.slice(0, WIDTH), ys = points.slice(WIDTH);
  // Cauchy matrix. The published permutation vector in the tests fixes these values.
  cached = { constants, matrix: xs.map(x => ys.map(y => power(mod(x + y), BLS_FR - 2n))) };
  return cached;
}

export function permute(state) {
  const { constants, matrix } = parameters();
  constants.forEach((row, index) => {
    const full = index < FULL / 2 || index >= FULL / 2 + PARTIAL;
    const mixed = state.map((value, i) => {
      const added = mod(value + row[i]);
      return full || i === 0 ? power(added, 5n) : added;
    });
    state = matrix.map(line => mod(line.reduce((sum, m, i) => sum + m * mixed[i], 0n)));
  });
  return state;
}

/** One squeezed element. The capacity element comes first; each domain fixes the input length. */
export function hashFields(domain, values) {
  const items = [domain, ...values];
  if (items.some(item => typeof item !== 'bigint' || item < 0n || item >= BLS_FR)) {
    throw Error('Expected canonical field elements.');
  }
  let state = Array(WIDTH).fill(0n);
  for (let start = 0; start < items.length; start += RATE) {
    if (start) state = permute(state);
    items.slice(start, start + RATE).forEach((item, i) => {
      state[WIDTH - RATE + i] = mod(state[WIDTH - RATE + i] + item);
    });
  }
  return permute(state)[WIDTH - RATE];
}

/** Little-endian packing of at most 31 bytes into one element. */
export function pack(bytes) {
  if (bytes.length > 31) throw Error('Too many bytes for one field element.');
  return bytes.reduceRight((value, byte) => value << 8n | BigInt(byte), 0n);
}

function byte(value, label) {
  if (!Number.isInteger(value) || value < 0 || value > 255) throw Error(`${label}: enter a whole number from 0 to 255.`);
  return value;
}

/** Typed digits, with the same rule as tools/ml/prepare.py: one to three decimal digits. */
export function parseByte(text, label) {
  return byte(/^[0-9]{1,3}$/.test(text) ? Number(text) : NaN, label);
}

function checkSalt(value, label) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) throw Error(`${label}: expected 64 lowercase hex characters.`);
  const number = BigInt('0x' + value);
  if (number === 0n || number >= BLS_FR) throw Error(`${label} is zero or not a canonical BLS12-381 scalar.`);
  return number;
}

function checkModel(value) {
  if (!Array.isArray(value.weights) || value.weights.length !== 2) throw Error('The model needs exactly two weights.');
  return { weights: value.weights.map((weight, i) => byte(weight, `Weight ${i + 1}`)),
    bias: byte(value.bias, 'Bias'), threshold: byte(value.threshold, 'Decision threshold') };
}

function checkRows(rows) {
  if (!Array.isArray(rows) || rows.length !== ROWS) throw Error(`The benchmark needs exactly ${ROWS} rows.`);
  return rows.map((row, i) => {
    if (row === null || typeof row !== 'object' || Object.keys(row).sort().join() !== 'features,label' ||
        !Array.isArray(row.features) || row.features.length !== 2 || typeof row.label !== 'boolean') {
      throw Error(`Row ${i + 1}: expected two features and a true or false label.`);
    }
    return { features: row.features.map((value, j) => byte(value, `Row ${i + 1}, x${j}`)), label: row.label };
  });
}

export function parseRows(text) {
  const lines = text.replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/);
  if (lines.shift() !== HEADER) throw Error(`The first benchmark line must be ${HEADER}.`);
  if (lines.length !== ROWS) throw Error(`The benchmark needs exactly ${ROWS} rows after the header; found ${lines.length}.`);
  return lines.map((line, i) => {
    const cells = line.split(',');
    if (cells.length !== 3) throw Error(`Row ${i + 1}: expected ${HEADER}.`);
    const features = [parseByte(cells[0], `Row ${i + 1}, x0`), parseByte(cells[1], `Row ${i + 1}, x1`)];
    if (cells[2] !== '0' && cells[2] !== '1') throw Error(`Row ${i + 1}: the label must be 0 or 1.`);
    return { features, label: cells[2] === '1' };
  });
}

export const formatRows = rows => [HEADER, ...rows.map(({ features, label }) =>
  [...features, Number(label)].join())].join('\n');

/** A uniform nonzero scalar, by rejection so that no value is favoured. */
export function randomSalt(random = bytes => crypto.getRandomValues(bytes)) {
  for (;;) {
    const bytes = random(new Uint8Array(32));
    bytes[0] &= 0x7f;
    const value = [...bytes].reduce((total, part) => total << 8n | BigInt(part), 0n);
    bytes.fill(0);
    if (value !== 0n && value < BLS_FR) return fieldHex(value);
  }
}

export function modelCommitment(model, salt) {
  const { weights, bias, threshold } = checkModel(model);
  return fieldHex(hashFields(MODEL_DOMAIN, [pack([...weights, bias, threshold]), checkSalt(salt, 'Model salt')]));
}

export function benchmarkCommitment(rows, salt) {
  const packed = checkRows(rows).map(({ features, label }) => [...features, Number(label)]);
  return fieldHex(hashFields(BENCHMARK_DOMAIN, [pack(packed.slice(0, 8).flat()), pack(packed.slice(8).flat()),
    checkSalt(salt, 'Benchmark salt')]));
}

export function localScore({ weights, bias, threshold }, rows) {
  return rows.filter(({ features, label }) =>
    (features[0] * weights[0] + features[1] * weights[1] + bias >= threshold) === label).length;
}

const MODEL_KEYS = ['weights', 'bias', 'threshold'];

/**
 * A private file holds a model part, a benchmark part or both. With both parts and their salts it
 * is exactly the AtlasWitness JSON that zyronix-bls-prover accepts. A plain model.json has no salt.
 */
export function readPrivateFile(text) {
  let value;
  try { value = JSON.parse(text); } catch { throw Error('The file is not valid JSON.'); }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected a JSON object.');
  const has = key => Object.hasOwn(value, key);
  if (Object.keys(value).some(key => ![...MODEL_KEYS, 'rows', 'model_salt', 'benchmark_salt'].includes(key))) {
    throw Error('The file has unknown fields. Choose a model, benchmark or Atlas16 witness file.');
  }
  const model = MODEL_KEYS.some(has), benchmark = has('rows');
  if (!model && !benchmark || has('model_salt') && !model || has('benchmark_salt') && !benchmark) {
    throw Error('The file has no complete model or benchmark.');
  }
  const parts = {};
  if (model) parts.model = { value: checkModel(value) };
  if (benchmark) parts.benchmark = { value: checkRows(value.rows) };
  for (const part of ['model', 'benchmark']) {
    if (!has(part + '_salt')) continue;
    checkSalt(value[part + '_salt'], part === 'model' ? 'Model salt' : 'Benchmark salt');
    parts[part].salt = value[part + '_salt'];
  }
  return parts;
}

export function writePrivateFile({ model, benchmark }) {
  return JSON.stringify({
    ...(model && { ...model.value }), ...(benchmark && { rows: benchmark.value }),
    ...(model && { model_salt: model.salt }), ...(benchmark && { benchmark_salt: benchmark.salt }),
  }, null, 2) + '\n';
}
