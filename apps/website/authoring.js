import {
  benchmarkCommitment, formatRows, localScore, modelCommitment, parseByte, parseRows, randomSalt, readPrivateFile,
  writePrivateFile,
} from './atlas16.js';

const el = name => document.getElementById('author-form-' + name);
const FILE_LIMIT = 16 * 1024;
const MODEL_FIELDS = { w0: 'Weight 1', w1: 'Weight 2', bias: 'Bias', threshold: 'Decision threshold' };

/**
 * Turns a model, a benchmark or both into Atlas16 commitments for the challenge form.
 * Nothing here uses the network. Values and salts live in this closure and the form until cleared.
 */
export function mountAuthoring({ renderFacts, clearFacts, status, useCommitment }) {
  const form = document.getElementById('author-form');
  const field = name => form.elements.namedItem(name);
  // A salt belongs to one exact part, so editing that part drops it.
  let salts = {}, made, serial = 0;
  const saved = new Set(); // Salts the user already has in a file.

  function notice(message, tone = '') {
    status('author-form-status', message, tone);
    if (!document.getElementById('challenges').hidden) el('status').focus();
  }
  function invalidate() {
    serial++;
    made = undefined;
    clearFacts('author-form-facts');
    el('result').hidden = true;
    status('author-form-status', 'No commitments yet. Everything in this panel stays on this device.');
  }
  function offer() {
    for (const name of ['model', 'benchmark']) el('use-' + name).disabled = !saved.has(made[name]?.salt);
  }
  function clear() {
    form.reset();
    salts = {};
    saved.clear();
    invalidate();
  }
  function readForm() {
    const typed = Object.keys(MODEL_FIELDS).map(name => field(name).value.trim());
    const parts = {};
    if (typed.some(Boolean)) {
      const [w0, w1, bias, threshold] = Object.values(MODEL_FIELDS).map((label, i) => parseByte(typed[i], label));
      parts.model = { value: { weights: [w0, w1], bias, threshold } };
    }
    if (field('rows').value.trim()) parts.benchmark = { value: parseRows(field('rows').value) };
    if (!parts.model && !parts.benchmark) throw Error('Enter a model, a benchmark or both.');
    return parts;
  }

  clear();
  form.addEventListener('input', ({ target }) => {
    if (target.type === 'file') return;
    delete salts[target.name === 'rows' ? 'benchmark' : 'model'];
    invalidate();
  });
  field('file').addEventListener('change', async () => {
    const [file] = field('file').files;
    if (!file) return;
    invalidate();
    const current = serial;
    try {
      if (!file.size || file.size > FILE_LIMIT) throw Error('Choose a nonempty file under 16 KiB.');
      const text = await file.text();
      if (current !== serial) return;
      const parts = /\.csv$/i.test(file.name) ? { benchmark: { value: parseRows(text) } } : readPrivateFile(text);
      if (parts.model) {
        const { weights, bias, threshold } = parts.model.value;
        Object.entries({ w0: weights[0], w1: weights[1], bias, threshold }).forEach(([name, value]) => {
          field(name).value = value;
        });
      }
      if (parts.benchmark) field('rows').value = formatRows(parts.benchmark.value);
      for (const [name, { salt }] of Object.entries(parts)) {
        salts[name] = salt;
        if (salt) saved.add(salt);
      }
      notice(`Loaded ${Object.keys(parts).join(' and ')} on this device. Now create the commitments.`);
    } catch (error) {
      if (current === serial) notice(error.message, 'bad');
    } finally {
      field('file').value = '';
    }
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    invalidate();
    try {
      const parts = readForm();
      for (const name of Object.keys(parts)) salts[name] ??= randomSalt();
      if (parts.model && parts.benchmark && salts.model === salts.benchmark) {
        throw Error('The model and benchmark salts must differ. Edit one part to replace its salt.');
      }
      for (const name of Object.keys(parts)) parts[name].salt = salts[name];
      made = parts;
      const facts = [];
      if (parts.model) facts.push(['Model commitment', modelCommitment(parts.model.value, parts.model.salt)]);
      if (parts.benchmark) facts.push(['Benchmark commitment', 'Created. Hidden here because it stays private until the reveal.']);
      if (parts.model && parts.benchmark) {
        facts.push(['Local score (not a proof)', `${localScore(parts.model.value, parts.benchmark.value)} of 16 correct`]);
      }
      facts.push(['Private file', parts.model && parts.benchmark ? 'Complete Atlas16 witness for the local prover'
        : `${parts.model ? 'Model' : 'Benchmark'} and its salt only. The prover also needs the other part.`]);
      renderFacts('author-form-facts', facts);
      el('result').hidden = false;
      offer();
      notice(Object.values(parts).every(({ salt }) => saved.has(salt)) ? 'Commitments recreated from your private file.'
        : 'Commitments created with new random salts. Download the private file before you use them.', 'good');
    } catch (error) {
      notice(error.message, 'bad');
    }
  });

  el('download').addEventListener('click', () => {
    if (!made) return;
    const url = URL.createObjectURL(new Blob([writePrivateFile(made)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `zyronix-atlas16-private-${made.model && made.benchmark ? 'witness' : made.model ? 'model' : 'benchmark'}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5_000);
    for (const { salt } of Object.values(made)) saved.add(salt);
    offer();
    status('author-form-status', 'Private file downloaded. Check that you have it: the salts cannot be recovered.');
  });
  el('use-model').addEventListener('click', () => {
    if (made?.model) useCommitment('commit', 'model', modelCommitment(made.model.value, made.model.salt));
  });
  el('use-benchmark').addEventListener('click', () => {
    if (made?.benchmark) useCommitment('create', 'benchmark', benchmarkCommitment(made.benchmark.value, made.benchmark.salt));
  });
  el('clear').addEventListener('click', () => { clear(); field('w0').focus(); });
  window.addEventListener('hashchange', () => { if (location.hash !== '#challenges') clear(); });
  document.getElementById('privacy-clear').addEventListener('click', clear);
}
