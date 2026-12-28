import { signTransaction } from '@stellar/freighter-api';
import { Networks, StrKey, rpc, xdr } from '@stellar/stellar-sdk';
import { BlsClient, admissionValue, challengeConfigValue, challengeSeal } from '../../sdk/typescript/src/bls.js';
import { inspectPublicProof } from '../../sdk/typescript/src/artifacts.js';
import { address, buildOperation, hex, id, requiresRestoration } from '../../sdk/typescript/src/index.js';
import { confirmWalletSignature } from './studio-client.js';

const el = name => document.getElementById('challenge-form-' + name);
const RELATION = 'atlas16-bls12-381-threshold-v1';
const PROOF_LIMIT = 64 * 1024;
const SECRETS = ['benchmark', 'opening'];
const PHASES = ['Committing', 'Revealed', 'Finalized', 'Cancelled', 'Failed'];
// ChallengeError in experiments/bls12-381/src/challenge.rs. Raw simulation text is never shown.
const CONTRACT_ERRORS = {
  101: 'a required record is missing', 102: 'the record already exists', 103: 'the ledger window is closed',
  104: 'the round phase does not allow it', 105: 'the benchmark and opening do not match the seal',
  106: 'the round configuration is invalid', 107: 'the profile does not match this round',
  108: 'certification was refused (proof, profile status or replay)', 109: 'the network is not Testnet',
};
export const TASKS = { commit: 'Commit a model', reveal: 'Reveal the benchmark', submit: 'Submit a proof',
  finish: 'Finish the round', cancel: 'Cancel the round' };

function require(condition, message) {
  if (!condition) throw Error(message);
}
function hex32(value, label, { nonzero = true } = {}) {
  require(/^[0-9a-f]{64}$/.test(value ?? ''), `${label}: enter 64 lowercase hex characters.`);
  require(!nonzero || /[1-9a-f]/.test(value), `${label} cannot be zero.`);
  return value;
}
function ledger(value, label) {
  const number = Number(value);
  require(/^[1-9][0-9]*$/.test(value ?? '') && number <= 0xffffffff, `${label}: enter a ledger number.`);
  return number;
}
const fieldHex = value => value.toString(16).padStart(64, '0');

/** The contract derives each record ID this way, so returned IDs and records are checked locally. */
async function contentId(domain, ...values) {
  const preimage = Uint8Array.from(xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(domain), ...values]).toXDR());
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', preimage)));
}

async function readRound(client, roundId) {
  let record;
  try { record = await client.challenge(roundId); } catch (error) {
    require(!/restor/i.test(error.message),
      'This round’s ledger entry is archived and must be restored before it can be read. It is not a missing round.');
    throw error;
  }
  if (!record) return null;
  const phase = Array.isArray(record.phase) && record.phase.length === 1 ? record.phase[0] : undefined;
  require(PHASES.includes(phase), 'Unknown challenge phase in the RPC response.');
  const config = { ...record.config, seal: hex(record.config.seal), round_salt: hex(record.config.round_salt) };
  require(await contentId('ZROUNDV2', challengeConfigValue(config)) === roundId,
    'The returned round does not match its ID.');
  return { config, phase, benchmark: record.benchmark == null ? null : fieldHex(record.benchmark),
    revealedAt: record.revealed_at ?? null };
}

async function latestLedger(client) {
  const latest = (await client.server.getHealth()).latestLedger;
  require(Number.isSafeInteger(latest) && latest > 0, 'Testnet ledger unavailable.');
  return latest;
}

/**
 * Why each transition is unavailable to the source account, or null when it is available.
 * A transaction can land in the next ledger at the earliest, so deadlines are compared with it.
 * The rules mirror experiments/bls12-381/src/challenge.rs; simulation remains the final word.
 */
export function transitions(round, latest, { source, model = null, result = null }) {
  const next = latest + 1;
  const { phase, config } = round;
  const { commit_end: commitEnd, reveal_end: revealEnd, submit_end: submitEnd, curator } = config;
  const closed = `The round is ${phase}.`;
  const curatorOnly = source === curator ? null : 'Only the curator can do this. Use the curator as source account.';
  return {
    commit: phase !== 'Committing' ? closed
      : next >= commitEnd ? `The commit window closed at ledger ${commitEnd}.`
        : model !== null ? 'The source account has already committed a model.' : null,
    reveal: phase !== 'Committing' ? closed
      : next < commitEnd ? `Reveal opens at ledger ${commitEnd}.`
        : next >= revealEnd ? `The reveal deadline passed at ledger ${revealEnd}.` : curatorOnly,
    submit: phase === 'Committing' ? 'The benchmark has not been revealed.'
      : phase !== 'Revealed' ? closed
        : next >= submitEnd ? `The submission deadline passed at ledger ${submitEnd}.`
          : model === null ? 'The source account did not commit a model in this round.'
            : result !== null ? 'The source account has already submitted a proof.' : null,
    finish: phase === 'Revealed' ? (next >= submitEnd ? null : `Finalization opens at ledger ${submitEnd}.`)
      : phase === 'Committing' ? (next >= revealEnd ? null
        : `The round can only be marked failed from ledger ${revealEnd}, if it is not revealed.`)
        : closed,
    cancel: phase !== 'Committing' ? closed
      : next >= revealEnd ? `Cancellation closed at ledger ${revealEnd}.` : curatorOnly,
  };
}

const deadline = (end, latest) => latest + 1 >= end
  ? `Ledger ${end} · passed`
  : `Ledger ${end} · ${end - latest - 1} ledgers after the next one`;

function roundFacts(round, latest) {
  return [['Phase recorded on-chain', round.phase], ['Latest ledger', latest],
    ['Commit deadline', deadline(round.config.commit_end, latest)],
    ['Reveal deadline', deadline(round.config.reveal_end, latest)],
    ['Submission deadline', deadline(round.config.submit_end, latest)],
    ['Curator', round.config.curator], ['Seal', round.config.seal], ['Round salt', round.config.round_salt],
    ['Benchmark commitment', round.benchmark ?? 'Sealed or never revealed'],
    ...(round.revealedAt == null ? [] : [['Revealed at ledger', round.revealedAt]])];
}

/** Proof checks for submit, cheapest first. Nothing is simulated until the context matches. */
async function boundProof(client, file, round, roundId, profileId, source, model) {
  require(file && file.size > 0, 'Choose a public proof file.');
  require(file.size <= PROOF_LIMIT, 'The proof file must be under 64 KiB.');
  let proof;
  try { proof = JSON.parse(await file.text()); } catch { throw Error('The proof file is not JSON.'); }
  try { inspectPublicProof(proof, RELATION); } catch (error) {
    throw Error(`Encoding check failed: ${error.message}. Only a public Atlas16 proof file is accepted.`);
  }
  const nonce = await client.challengeNonce(roundId, source);
  const context = await client.blsContext(profileId, source, nonce);
  require(proof.evaluation.context === context,
    'The proof context does not match this round, subject, profile and issuer.');
  const admission = await client.admission(profileId);
  require(admission, 'The profile is not admitted by the pinned issuer.');
  require(Array.isArray(admission.relation) && admission.relation[0] === 'AtlasThreshold',
    'Challenges accept Atlas16 threshold profiles only.');
  require(await contentId('ZPROFV2', admissionValue({ ...admission, relation: RELATION })) === profileId,
    'The returned admission does not match the profile ID.');
  require(await client.profileActive(profileId), 'The profile is disabled.');
  require(admission.model_owner === source && admission.benchmark_owner === round.config.curator &&
    admission.model_commitment === model && admission.benchmark_commitment === round.benchmark,
  'The profile does not match the subject, curator, committed model and revealed benchmark.');
  const key = ['alpha', 'beta', 'gamma', 'delta'];
  require(key.every(name => proof.key[name] === admission.key[name]) &&
    proof.key.ic.length === admission.key.ic.length && proof.key.ic.every((p, i) => p === admission.key.ic[i]),
  'The proof uses a different verification key from the admitted profile.');
  require(proof.evaluation.model_commitment === model &&
    proof.evaluation.benchmark_commitment === round.benchmark, 'The proof commitments differ from this round.');
  require(await client.verifyPublic(proof, RELATION), 'The proof is not valid under its supplied key.');
  return { proof, nonce };
}

export async function prepareChallenge(values, server) {
  const { task, issuer, issuerWasm, source } = values;
  require(StrKey.isValidContract(issuer), 'Enter a Core V2 issuer contract address.');
  hex32(issuerWasm, 'Issuer WASM hash');
  require(StrKey.isValidEd25519PublicKey(source), 'Enter a source account public address.');
  const client = new BlsClient(issuer, source, server);
  await client.assertIssuer(issuerWasm);
  const latest = await latestLedger(client);
  const facts = [['Network', 'Stellar Testnet · experimental'], ['Issuer', issuer], ['Issuer WASM', issuerWasm],
    ['Source', source]];
  const checks = { encoding: 'Not applicable: no proof file in this task.',
    proof: 'Not checked: no proof in this task.', chain: 'Nothing has been authorized or submitted.' };

  if (task === 'create') {
    const windows = { curator: source, round_salt: hex32(values.round_salt, 'Round salt'),
      commit_end: ledger(values.commit_end, 'Commit deadline'),
      reveal_end: ledger(values.reveal_end, 'Reveal deadline'),
      submit_end: ledger(values.submit_end, 'Submission deadline') };
    require(latest + 1 < windows.commit_end && windows.commit_end < windows.reveal_end &&
      windows.reveal_end < windows.submit_end,
    `Deadlines must increase and the commit deadline must be after ledger ${latest + 1}.`);
    require(values.saved === 'yes', 'Confirm that you saved the benchmark commitment and opening.');
    const seal = await challengeSeal(issuer, windows, hex32(values.benchmark, 'Benchmark commitment', { nonzero: false }),
      hex32(values.opening, 'Opening'));
    const config = { ...windows, seal };
    const roundId = await contentId('ZROUNDV2', challengeConfigValue(config));
    require(!await client.challenge(roundId), 'A round with this configuration already exists.');
    facts.push(['Action', 'Create a sealed challenge round'], ['Round ID (derived locally)', roundId],
      ['Seal (computed locally)', seal], ['Curator', source], ['Latest ledger', latest],
      ['Commit deadline', deadline(config.commit_end, latest)], ['Reveal deadline', deadline(config.reveal_end, latest)],
      ['Submission deadline', deadline(config.submit_end, latest)],
      ['Keep private', 'The benchmark commitment and opening are not in this transaction. Save them yourself.']);
    return { client, source, facts, checks, roundId, operation: client.challengeCreate(config), signer: source,
      expected: roundId, returns: 'id' };
  }

  const roundId = hex32(values.round, 'Round ID');
  const round = await readRound(client, roundId);
  require(round, 'No round with this ID was found on this issuer. It may never have been created.');
  const model = await client.challengeModel(roundId, source);
  const result = await client.challengeResult(roundId, source);
  const available = transitions(round, latest, { source, model, result });
  facts.push(['Round ID', roundId], ...roundFacts(round, latest));
  checks.chain = 'Round record read from the pinned issuer through RPC. A read grants nothing.';

  if (task === 'inspect') {
    if (values.subject) {
      require(StrKey.isValidEd25519PublicKey(values.subject) || StrKey.isValidContract(values.subject),
        'Enter the subject’s public address.');
      const subject = values.subject;
      const submitted = await client.challengeResult(roundId, subject);
      facts.push(['Subject', subject],
        ['Committed model', await client.challengeModel(roundId, subject) ?? 'None'],
        ['Challenge nonce', await client.challengeNonce(roundId, subject)]);
      if (!submitted) facts.push(['Result', 'No submission recorded']);
      else {
        const certificateId = hex(submitted.certificate);
        const certificate = await client.blsCertificate(certificateId);
        facts.push(['Result', 'Submission recorded'], ['Profile', hex(submitted.profile)],
          ['Certificate', certificateId], ['Submitted at ledger', submitted.submitted_at],
          ['Benchmark threshold (not live inference)',
            certificate ? `At least ${certificate.metric} of 16 correct` : 'Certificate unavailable'],
          ['Certificate revoked', certificate ? (certificate.revoked ? 'Yes' : 'No') : 'Unknown']);
      }
    }
    return { client, facts, checks, roundId, available };
  }

  require(Object.hasOwn(TASKS, task), 'Unsupported challenge task.');
  require(available[task] === null, `${TASKS[task]} is unavailable. ${available[task]}`);
  facts.push(['Action', TASKS[task]]);
  const work = { client, source, facts, checks, roundId, signer: source, returns: 'void', available };
  if (task === 'commit') {
    const commitment = hex32(values.model, 'Model commitment', { nonzero: false });
    work.operation = client.challengeCommit(roundId, source, commitment);
    facts.push(['Subject', source], ['Model commitment to publish', commitment]);
  } else if (task === 'reveal') {
    require(values.publish === 'yes', 'Confirm that you understand the reveal publishes the benchmark and opening.');
    const benchmark = hex32(values.benchmark, 'Benchmark commitment', { nonzero: false });
    const opening = hex32(values.opening, 'Opening');
    // Checked locally first: a wrong pair is never sent to the RPC.
    require(await challengeSeal(issuer, round.config, benchmark, opening) === round.config.seal,
      'The benchmark commitment and opening do not match this round’s seal. Nothing was sent.');
    work.operation = client.challengeReveal(roundId, benchmark, opening);
    facts.push(['Publishes', 'The benchmark commitment and opening, permanently, once submitted.']);
  } else if (task === 'submit') {
    const profileId = hex32(values.profile, 'Profile ID');
    const { proof, nonce } = await boundProof(client, values.proof, round, roundId, profileId, source, model);
    work.operation = client.challengeSubmit(roundId, profileId, source, proof);
    work.returns = 'id';
    work.expected = await contentId('ZCERTV2', id(profileId), address(source), id(nonce));
    checks.encoding = 'Passed locally: public Atlas16 proof package, context bound to this round’s nonce.';
    checks.proof = 'Accepted by a Testnet simulation of verify_atlas under the supplied key, which equals the admitted key.';
    facts.push(['Subject', source], ['Profile', profileId], ['Challenge nonce', nonce],
      ['Benchmark threshold (not live inference)', `At least ${proof.evaluation.minimum_correct} of 16 correct`],
      ['Certificate ID (derived locally)', work.expected]);
  } else if (task === 'cancel') {
    work.operation = client.challengeCancel(roundId);
  } else {
    work.operation = client.challengeFinish(roundId);
    work.signer = null;
    work.returns = 'phase';
  }
  return work;
}

/** Simulate and check that the response authorizes exactly the reviewed call. */
export async function simulateChallenge(work, cap) {
  const { client, source, operation, signer, returns, expected } = work;
  const account = await client.server.getAccount(source);
  require(account.accountId() === source, 'Unexpected simulation account.');
  const draft = buildOperation(account, operation, Networks.TESTNET);
  const simulation = await client.server.simulateTransaction(draft, undefined, 'record');
  if (rpc.Api.isSimulationError(simulation)) {
    const code = /Error\(Contract, #(\d+)\)/.exec(simulation.error)?.[1];
    throw Error(`Testnet simulation refused the call: ${CONTRACT_ERRORS[code] ?? 'unrecognized reason'}.`);
  }
  require(!requiresRestoration(simulation), 'Archived ledger entries must be restored before preparing this transaction.');
  const entries = simulation.result?.auth;
  require(Array.isArray(entries) && entries.length === (signer ? 1 : 0), 'Unexpected authorization in the simulation.');
  const call = operation.body.value.hostFunction.value.toXDR('base64');
  for (const { credentials, rootInvocation } of entries) {
    require(credentials.type === 'sorobanCredentialsSourceAccount' &&
      rootInvocation.function.type === 'sorobanAuthorizedFunctionTypeContractFn' &&
      rootInvocation.function.value.toXDR('base64') === call && rootInvocation.subInvocations.length === 0,
    'Unexpected authorization in the simulation.');
  }
  const value = simulation.result.retval;
  if (returns === 'id') {
    require(value.type === 'scvBytes' && hex(value.value.value) === expected,
      'The simulated ID differs from the locally derived ID.');
  } else {
    require(value.type === (returns === 'void' ? 'scvVoid' : 'scvVec'), 'Unexpected simulation result.');
  }
  const transaction = rpc.assembleTransaction(draft, simulation).build();
  const fee = Number(transaction.fee), maximum = Number(cap);
  require(Number.isSafeInteger(maximum) && maximum >= 1 && maximum <= 10000000, 'Enter a maximum fee in stroops.');
  require(Number.isSafeInteger(fee) && fee > 0 && fee <= maximum, 'Prepared fee exceeds your maximum.');
  return transaction;
}

export function mountChallenges({ wallet, renderFacts, clearFacts, status, transactionURL }) {
  const form = document.getElementById('challenge-form');
  const field = name => form.elements.namedItem(name);
  const button = el('prepare');
  let pending, inspected, serial = 0, sending = false;

  function notice(message, tone = '') {
    status('challenge-form-status', message, tone);
    if (!document.getElementById('challenges').hidden) el('status').focus();
  }
  function offer() {
    el('actions').replaceChildren();
    el('actions').hidden = el('unavailable').hidden = true;
    el('unavailable').replaceChildren();
    for (const option of field('task').options) {
      const reason = inspected?.available?.[option.value];
      option.disabled = Boolean(reason);
      option.textContent = option.dataset.label + (reason ? ' (unavailable)' : '');
    }
    if (!inspected) return;
    for (const [task, label] of Object.entries(TASKS)) {
      const reason = inspected.available[task];
      if (reason === null) {
        const action = document.createElement('button');
        action.type = 'button';
        action.className = 'button';
        action.textContent = label;
        action.addEventListener('click', () => {
          field('task').value = task;
          reset();
          form.querySelector('[data-challenge-tasks] input:not(:disabled), #challenge-form-prepare').focus();
        });
        el('actions').append(action);
      } else {
        const item = document.createElement('li');
        item.textContent = `${label}: ${reason}`;
        el('unavailable').append(item);
      }
    }
    el('actions').hidden = !el('actions').childElementCount;
    el('unavailable').hidden = !el('unavailable').childElementCount;
  }
  function reset() {
    serial++;
    pending = undefined;
    button.disabled = false;
    el('review').hidden = el('link').hidden = true;
    el('xdr').value = '';
    clearFacts('challenge-form-facts');
    clearFacts('challenge-form-checks');
    const task = field('task').value;
    for (const group of form.querySelectorAll('[data-challenge-tasks]')) {
      group.hidden = !group.dataset.challengeTasks.split(' ').includes(task);
      for (const control of group.querySelectorAll('input, button')) control.disabled = group.hidden;
    }
    button.textContent = task === 'inspect' ? 'Inspect on Testnet' : 'Simulate and prepare';
    offer();
    status('challenge-form-status', 'No round read yet. Supply an issuer and WASM hash you chose independently.');
  }
  function forget() {
    for (const name of SECRETS) field(name).value = '';
    field('proof').value = '';
    field('saved').checked = field('publish').checked = false;
    field('reveal-secrets').checked = false;
    for (const name of SECRETS) field(name).type = 'password';
    inspected = undefined;
  }

  for (const option of field('task').options) option.dataset.label = option.textContent;
  reset();
  form.addEventListener('input', event => {
    const name = event.target.name;
    if (name === 'reveal-secrets') {
      for (const secret of SECRETS) field(secret).type = event.target.checked ? 'text' : 'password';
      return;
    }
    if (['issuer', 'issuerWasm', 'source', 'round'].includes(name)) inspected = undefined;
    reset();
  });
  el('generate').addEventListener('click', () => {
    reset();
    for (const name of ['round_salt', 'opening']) {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      field(name).value = hex(bytes);
      bytes.fill(0);
    }
    field('saved').checked = false;
    status('challenge-form-status', 'New random salt and opening. Save the opening yourself: it cannot be recovered.');
  });
  window.addEventListener('hashchange', () => {
    if (location.hash !== '#challenges') { forget(); reset(); }
  });
  document.getElementById('privacy-clear').addEventListener('click', () => { form.reset(); forget(); reset(); });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    reset();
    const current = serial;
    const values = Object.fromEntries(new FormData(form));
    button.disabled = true;
    notice('Checking the pinned issuer and Testnet state…');
    try {
      const work = await prepareChallenge(values);
      if (current !== serial) return;
      const transaction = work.operation ? await simulateChallenge(work, values.cap) : undefined;
      if (current !== serial) return;
      if (values.task === 'inspect') inspected = work;
      offer();
      renderFacts('challenge-form-facts', transaction ? [...work.facts,
        ['Total fee bid (stroops)', transaction.fee], ['Your maximum (stroops)', values.cap]] : work.facts);
      renderFacts('challenge-form-checks', [['Encoding validity', work.checks.encoding],
        ['Supplied-key proof validity', work.checks.proof],
        ['On-chain authorization', transaction
          ? 'Simulated only. Nothing is signed, submitted or authorized.' : work.checks.chain]]);
      if (!transaction) return notice('Round inspected. Transitions are listed for the source account.');
      el('xdr').value = transaction.toXDR();
      el('review').hidden = false;
      // The opening is only kept in the form; the prepared envelope is what gets signed.
      const { benchmark, opening, proof, ...checked } = values;
      pending = { work, transaction, values: checked };
      notice('Simulation passed. Review every field before asking your wallet to sign.');
    } catch (error) {
      if (current === serial) notice(error.message, 'bad');
    } finally {
      if (current === serial) button.disabled = false;
    }
  });

  el('cancel').addEventListener('click', () => { forget(); reset(); button.focus(); });
  el('confirm').addEventListener('click', async () => {
    if (!pending || sending) return;
    const { work, transaction, values } = pending;
    const { client, roundId } = work;
    const { task, source } = values;
    const current = serial;
    pending = undefined;
    sending = form.inert = el('review').inert = true;
    let submitted = false;
    try {
      require(await wallet() === source, 'Select the reviewed source account in Freighter.');
      await client.assertIssuer(values.issuerWasm);
      require(Number(transaction.timeBounds.maxTime) > Date.now() / 1000, 'Review expired. Simulate again.');
      // The round may have moved on while the review was open.
      const latest = await latestLedger(client);
      const round = await readRound(client, roundId);
      if (task === 'create') {
        require(!round && latest + 1 < Number(values.commit_end), 'This round can no longer be created. Start again.');
      } else {
        require(round, 'The round is no longer available.');
        const reason = transitions(round, latest, { source,
          model: await client.challengeModel(roundId, source),
          result: await client.challengeResult(roundId, source) })[task];
        require(reason === null, `This transition is no longer available. ${reason}`);
      }
      if (current !== serial) return;
      notice('Confirm the reviewed transaction in Freighter.');
      const response = await signTransaction(transaction.toXDR(), { networkPassphrase: Networks.TESTNET, address: source });
      require(!response.error && response.signerAddress === source, 'Freighter did not sign with the expected account.');
      const signed = confirmWalletSignature(transaction, response.signedTxXdr, source);
      if (current !== serial) return;
      const hash = hex(signed.hash());
      el('link').href = transactionURL(hash);
      el('link').hidden = false;
      submitted = true;
      const sent = await client.server.sendTransaction(signed);
      require(sent.hash === hash && ['PENDING', 'DUPLICATE'].includes(sent.status), 'Submission unconfirmed.');
      const outcome = await client.server.pollTransaction(hash, { attempts: 24 });
      require(outcome.status === rpc.Api.GetTransactionStatus.SUCCESS, 'Transaction failed or unconfirmed.');
      if (current !== serial) return;
      for (const name of SECRETS) field(name).value = '';
      notice(`Confirmed at ledger ${outcome.ledger}. Inspect round ${roundId} for current state.`, 'good');
    } catch (error) {
      if (current === serial) notice(submitted ? 'Check the transaction on Stellar Expert before retrying.' : error.message, 'bad');
    } finally {
      sending = form.inert = el('review').inert = false;
    }
  });

  return {
    /** Puts a locally created commitment into the form of the task that needs it. Sends nothing. */
    useCommitment(task, name, value) {
      if (sending) return;
      inspected = undefined;
      field('task').value = task;
      field(name).value = value;
      field('saved').checked = false;
      reset();
      field(name).focus();
      status('challenge-form-status', name === 'model'
        ? 'Model commitment added. Enter the round and pins, then simulate.'
        : 'Benchmark commitment added and still private. Generate a salt and opening, and save both secrets.');
    },
  };
}
