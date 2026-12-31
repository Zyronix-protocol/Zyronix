const el = id => document.getElementById(id);
const orgs = '/v1/organizations';
let session, challenge, membership, expiry;
let generation = 0;

function clearContext() {
  el('draft').hidden = true;
  el('project-overview').hidden = true;
  for (const id of ['metric-models', 'metric-benchmarks', 'metric-drafts', 'metric-ready', 'metric-proofs', 'metric-certs']) el(id).textContent = '';
  for (const id of ['draft-model', 'draft-benchmark', 'drafts', 'draft-help']) el(id).replaceChildren();
  membership = null;
  for (const id of ['records', 'models', 'benchmarks', 'members', 'events']) el(id).replaceChildren();
  el('grant').reset();
  el('register').reset();
  for (const id of ['access', 'access-link', 'editor', 'resource-editor', 'newProject']) el(id).hidden = true;
  el('audit').open = false;
  el('more-events').hidden = true;
}

function clearSession() {
  clearContext();
  generation++;
  clearTimeout(expiry);
  session = challenge = membership = null;
  for (const id of ['account', 'message', 'org', 'project']) el(id).replaceChildren();
  for (const form of document.forms) form.reset();
  el('workspace').hidden = el('exchange').hidden = true;
  el('login').hidden = false;
}

async function api(path, body, method = 'POST') {
  const version = generation;
  const headers = {};
  if (body) {
    headers['Content-Type'] = 'application/json';
    if (session) headers['X-Nexus-CSRF'] = session.csrf_token;
  }
  const response = await fetch(path, {
    method: body ? method : 'GET', headers, body: JSON.stringify(body),
    mode: 'same-origin', redirect: 'error', cache: 'no-store',
  });
  const data = await response.json();
  if (version !== generation) throw Error('Sign in again.');
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) clearSession();
    if (response.status === 401 && path === '/v1/session') return null;
    if (response.status === 404 || /^(agent|model|benchmark)_version_conflict$/.test(data.error.code)) {
      clearContext();
      throw Error(data.error.message + ' Refresh to load current records.');
    }
    throw Error(data.error.message);
  }
  return data;
}

async function collection(path) {
  const items = [];
  let cursor = '';
  do {
    const page = await api(path + (cursor ? '?after=' + encodeURIComponent(cursor) : ''));
    items.push(...page.items);
    cursor = page.next_cursor;
  } while (cursor);
  return items;
}

function explainError(error) {
  if (error?.code === -32004) return 'Stellar Testnet is busy. Wait a moment and retry the check.';
  if (error?.message === 'Ledger entries require restoration')
    return 'The issuer needs archived ledger entries restored. Contact its operator and retry.';
  return error?.message || 'The operation could not be completed.';
}

async function run(action) {
  const main = document.querySelector('main');
  if (main.inert) return;
  const focused = document.activeElement;
  let failed = false;
  main.inert = true;
  el('notice').textContent = 'Working…';
  try {
    el('notice').textContent = await action() || '';
  } catch (error) {
    failed = true;
    el('notice').textContent = explainError(error);
  } finally {
    main.inert = false;
    // A refresh often removes the button that started the action. Return
    // keyboard focus to the announced result instead of leaving it on body.
    if (failed || (focused && focused !== document.body &&
        (!focused.isConnected || !focused.getClientRects().length ||
         document.activeElement === document.body))) {
      el('notice').focus();
    }
  }
}

function submit(id, action) {
  el(id).onsubmit = event => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.target));
    run(() => action(fields));
  };
}

async function openSession(data) {
  session = data;
  expiry = setTimeout(() => {
    clearSession();
    el('notice').textContent = 'Session expired. Sign in again.';
  }, Math.max(0, data.expires_at * 1000 - Date.now()));
  el('account').textContent = data.account;
  el('login').hidden = true;
  el('workspace').hidden = false;
  await memberships();
}

async function memberships(selected) {
  const list = await collection(orgs);
  el('org').replaceChildren(...list.map(o => new Option(o.name + ' · ' + o.role + ' · ' + o.id, o.id)));
  if (selected) el('org').value = selected;
  await refresh();
}

function organizationPath() {
  return orgs + '/' + el('org').value;
}

async function changeAccess(account, role) {
  const path = organizationPath();
  const action = role ? 'Grant ' + role + ' access to' : 'Revoke access for';
  if (!confirm(action + ' ' + account + ' in ' + membership.name + ' (' + membership.id + ')?')) return;
  await api(path + '/members/' + encodeURIComponent(account), role ? {role} : {}, role ? 'PUT' : 'DELETE');
  await refresh();
  return role ? 'Membership saved.' : 'Access revoked.';
}

submit('grant', ({member, role}) => changeAccess(member, role));

async function showMembers(path) {
  const members = await collection(path + '/members');
  for (const member of members) {
    const row = document.createElement('li');
    const key = document.createElement('code');
    key.textContent = member.account;
    const state = document.createElement('strong');
    state.textContent = member.revoked_at === null ? member.role : 'Revoked';
    row.append(key, state);
    if (member.role !== 'owner' && member.revoked_at === null) {
      const revoke = document.createElement('button');
      revoke.className = 'quiet';
      revoke.textContent = 'Revoke access';
      revoke.setAttribute('aria-label', 'Revoke access for ' + member.account);
      revoke.onclick = () => run(() => changeAccess(member.account, null));
      row.append(revoke);
    }
    el('members').append(row);
  }
  el('access').hidden = el('access-link').hidden = false;
}

async function loadEvents(after = '') {
  const page = await api(organizationPath() + '/audit' + (after ? '?after=' + encodeURIComponent(after) : ''));
  if (!after) el('events').replaceChildren();
  for (const event of page.items) {
    const row = document.createElement('li');
    row.textContent = [new Date(event.recorded_at * 1000).toISOString(), event.action,
      event.actor, event.target, event.role].filter(Boolean).join(' · ');
    el('events').append(row);
  }
  el('more-events').hidden = !page.next_cursor;
  el('more-events').onclick = () => run(() => loadEvents(page.next_cursor));
  return el('events').childElementCount + ' activity entries loaded.';
}

el('audit').ontoggle = () => {
  if (el('audit').open) run(() => loadEvents());
};

async function refresh() {
  const previous = el('project').value;
  const context = el('org').value + '/' + previous;
  if (el('workspace').dataset.context !== context) {
    for (const id of ['newProject', 'model-create', 'benchmark-create']) el(id).reset();
  }
  clearContext();
  el('project').replaceChildren();
  if (!el('org').value) return;
  const path = orgs + '/' + el('org').value;
  membership = await api(path);
  const roleCanWrite = ['owner', 'editor'].includes(membership.role);
  if (membership.role === 'owner') await showMembers(path);
  const projects = await collection(path + '/projects');
  el('project').replaceChildren(...projects.map(item => new Option(item.name + ' · ' + item.id, item.id)));
  if (projects.some(item => item.id === previous)) el('project').value = previous;
  const projectId = el('project').value;
  el('workspace').dataset.context = el('org').value + '/' + projectId;
  el('newProject').hidden = !roleCanWrite;
  el('resource-editor').hidden = !roleCanWrite || !projectId;
  el('editor').hidden = !roleCanWrite || !projectId;
  if (!projects.length) {
    el('project').add(new Option('Create a project to begin', ''));
    el('records').textContent = 'Create a project before adding model, benchmark or agent metadata.';
    return;
  }
  const [agents, models, benchmarks, evaluations] = await Promise.all([
    collection(path + '/agents'), collection(path + '/models'), collection(path + '/benchmarks'), collection(path + '/evaluations'),
  ]);
  const selectedModels = models.filter(item => item.project_id === projectId);
  const selectedBenchmarks = benchmarks.filter(item => item.project_id === projectId);
  const selectedDrafts = evaluations.filter(item => item.project_id === projectId);
  el('metric-models').textContent = selectedModels.filter(item => item.archived_at === null).length;
  el('metric-benchmarks').textContent = selectedBenchmarks.filter(item => item.archived_at === null).length;
  updateEvaluationCounts(selectedDrafts);
  el('project-overview').hidden = false;
  showDrafts(selectedModels, selectedBenchmarks, selectedDrafts, roleCanWrite);
  if (!selectedModels.length) el('models').textContent = 'No model records in this project.';
  for (const item of selectedModels) renderResource(item, 'model', path);
  if (!selectedBenchmarks.length) el('benchmarks').textContent = 'No benchmark records in this project.';
  for (const item of selectedBenchmarks) renderResource(item, 'benchmark', path);
  if (!agents.length) el('records').textContent = 'No agent records in this organization.';
  for (const item of agents) render(item, path + '/agents/' + item.agent_id);
}

function optional(value) { return value.trim() || null; }

function updateEvaluationCounts(selectedDrafts) {
  el('metric-drafts').textContent = selectedDrafts.filter(item => item.state === 'draft').length;
  el('metric-proofs').textContent = selectedDrafts.filter(item => item.state !== 'draft').length;
  el('metric-certs').textContent = selectedDrafts.filter(item => item.state === 'certificate_referenced').length;
  el('metric-ready').textContent = selectedDrafts.filter(item => item.model_commitment && item.benchmark_commitment).length;
}

function describeEvaluation(status, draft) {
  status.textContent = ({draft: 'Draft', proof_recorded: 'Public proof reference recorded',
    certificate_referenced: 'Certificate reference saved (not live verified)'})[draft.state] +
    ' · ' + draft.relation + ' · ' + draft.row_count + ' rows';
}

function showDrafts(models, benchmarks, drafts, canWrite) {
  for (const [select, items] of [[el('draft-model'), models], [el('draft-benchmark'), benchmarks]]) {
    for (const item of items) {
      if (item.archived_at !== null) continue;
      const relation = item.relation ? ' · ' + item.relation : '';
      const option = new Option(item.name + ' · v' + item.version + relation + ' · ' + item.id, item.id);
      option.dataset.version = String(item.version);
      select.add(option);
    }
  }
  const ready = el('draft-model').length && el('draft-benchmark').length;
  el('draft').hidden = !canWrite || !ready;
  if (!ready && canWrite) el('draft-help').textContent = 'Add an active model and benchmark to prepare an evaluation.';
  if (!drafts.length) el('drafts').textContent = 'No drafts in this project.';
  for (const draft of drafts) {
    const card = document.createElement('article');
    card.className = 'panel resource-card';
    const title = document.createElement('h3');
    title.textContent = draft.model_name + ' · v' + draft.model_version + ' · ' +
      draft.benchmark_name + ' · v' + draft.benchmark_version;
    const status = document.createElement('p');
    status.className = 'evaluation-status';
    describeEvaluation(status, draft);
    const id = document.createElement('code');
    id.textContent = draft.id;
    card.append(title, status, id);
    for (const [label, value] of [['Model', draft.model_commitment], ['Benchmark', draft.benchmark_commitment]]) {
      const commitment = document.createElement('p');
      commitment.textContent = label + ' commitment · ' + (value || 'unspecified');
      card.append(commitment);
    }
    const help = document.createElement('p');
    const atlas = draft.relation === 'AtlasThreshold' && draft.row_count === 16;
    const reference = draft.relation === 'ReferenceExact' && draft.row_count === 4;
    if (!atlas && !reference) {
      help.textContent = 'Unsupported evaluation relation.';
    } else if (!draft.model_commitment || !draft.benchmark_commitment) {
      help.textContent = 'To compare with a proof, save both commitments in new input versions and create a new draft.';
    } else {
      const download = document.createElement('button');
      download.type = 'button';
      download.className = 'quiet';
      download.textContent = 'Download comparison file';
      download.onclick = () => {
        const comparison = {
          format: 'nexus-commitments-v1', draft_id: draft.id, relation: draft.relation,
          model_commitment: draft.model_commitment, benchmark_commitment: draft.benchmark_commitment,
        };
        const blob = new Blob([JSON.stringify(comparison, null, 2)], {type: 'application/json'});
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = 'nexus-' + draft.id + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      };
      card.append(download);
      help.textContent = atlas
        ? 'Generate a proof on this device or import a public vector. Download the commitments for independent comparison in Core V2.'
        : 'Open Proof Studio and attach this file before generating or importing a proof. It includes the draft ID, relation and both public commitments.';
    }
    card.append(help);
    if ((atlas || reference) && draft.model_commitment && draft.benchmark_commitment) {
      mountEvaluationEvidence(card, draft, canWrite);
    }
    el('drafts').append(card);
  }
}

function downloadJson(name, payload) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'});
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

function exactKeys(value, expected) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
}

// Reject non-public shapes locally before sending the compact vector to Nexus.
function publicVector(value, draft) {
  const atlas = draft.relation === 'AtlasThreshold';
  const relation = atlas ? 'atlas16-bls12-381-threshold-v1' : 'bn254-reference-exact-v1';
  const metric = atlas ? 'minimum_correct' : 'score';
  const width = atlas ? 96 : 64;
  const hex = (v, n) => typeof v === 'string' && v.length === n && /^[0-9a-f]+$/.test(v);
  if (!exactKeys(value, ['curve', 'relation', 'key', 'evaluation']) ||
      value.relation !== relation || value.curve !== (atlas ? 'bls12-381' : 'bn254') ||
      !exactKeys(value.key, ['alpha', 'beta', 'gamma', 'delta', 'ic']) ||
      !exactKeys(value.evaluation, ['model_commitment', 'benchmark_commitment', 'context', metric, 'evidence', 'proof']) ||
      !exactKeys(value.evaluation.proof, ['a', 'b', 'c']) ||
      !Array.isArray(value.key.ic) || value.key.ic.length !== 6 ||
      ![value.key.alpha, ...value.key.ic, value.evaluation.proof.a, value.evaluation.proof.c].every(v => hex(v, width * 2)) ||
      ![value.key.beta, value.key.gamma, value.key.delta, value.evaluation.proof.b].every(v => hex(v, width * 4)) ||
      !['model_commitment', 'benchmark_commitment', 'context', 'evidence'].every(k => hex(value.evaluation[k], 64)) ||
      !Number.isInteger(value.evaluation[metric]) || value.evaluation[metric] < (atlas ? 1 : 0) ||
      value.evaluation[metric] > (atlas ? 16 : 4)) {
    throw Error('Choose only the supported public vector JSON, without private witness fields.');
  }
  if (value.evaluation.model_commitment !== draft.model_commitment ||
      value.evaluation.benchmark_commitment !== draft.benchmark_commitment) {
    throw Error('Both public commitments must match this evaluation.');
  }
  return value;
}

// Read the public runner receipt locally. The receipt is an untrusted hint:
// live issuer, proof and policy checks still happen in Core V2.
function certificateFields(receipt, proof) {
  const stored = receipt?.stored;
  const tx = receipt?.transactions?.certify;
  const hex = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  if (receipt?.network !== 'testnet' || receipt.completed !== true ||
      receipt.relation !== 'atlas16-bls12-381-threshold-v1' || receipt.relation !== proof.relation ||
      !Array.isArray(stored?.relation) || stored.relation.length !== 1 || stored.relation[0] !== 'AtlasThreshold' ||
      !Number.isSafeInteger(tx?.ledger) || tx.ledger <= 0 || stored.issued_at !== tx.ledger ||
      typeof receipt.contract !== 'string' || !/^C[A-Z2-7]{55}$/.test(receipt.contract) ||
      typeof receipt.source !== 'string' || !/^G[A-Z2-7]{55}$/.test(receipt.source) ||
      ![receipt.profile, receipt.certificate, receipt.nonce, tx.hash].every(hex) ||
      stored.profile !== receipt.profile || stored.subject !== receipt.source || stored.nonce !== receipt.nonce) {
    throw Error('Choose a completed Atlas16 Testnet runner receipt with consistent issuance fields.');
  }
  if (stored.metric !== proof.metric || stored.evidence !== proof.evidence_hex) {
    throw Error('Receipt metric or evidence differs from this saved proof.');
  }
  return {
    issuer: receipt.contract, profile_id: receipt.profile, certificate_id: receipt.certificate,
    subject: stored.subject, nonce_hex: stored.nonce, transaction_hash: tx.hash,
  };
}

function mountReceiptImport(row, form, proof) {
  const label = document.createElement('label');
  label.textContent = 'Fill from a public Atlas16 Testnet receipt (optional, read locally)';
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = '.json,application/json';
  picker.className = 'receipt-import';
  label.append(picker);
  const note = document.createElement('p');
  note.textContent = 'Review all six identifiers before saving. A receipt cannot establish current certificate status.';
  picker.onchange = () => {
    const file = picker.files[0];
    if (!file) return;
    form.reset();
    run(async () => {
      try {
        if (!file.size || file.size > 128 * 1024) throw Error('Choose a public receipt up to 128 KiB.');
        let receipt;
        try { receipt = JSON.parse(await file.text()); }
        catch { throw Error('The selected receipt could not be read as JSON.'); }
        const fields = certificateFields(receipt, proof);
        if (!form.isConnected) return;
        for (const [name, value] of Object.entries(fields)) form.elements.namedItem(name).value = value;
        return 'Receipt fields filled locally. Review before saving. Live status is unknown.';
      } finally {
        picker.value = '';
      }
    });
  };
  // Keep the file picker outside the form. Only the six text fields may be sent.
  row.append(label, note);
}

async function walletTools() {
  try { return await import('./certification.js'); }
  catch { throw Error('Wallet tools unavailable. Build Nexus with npm run nexus:build and reload.'); }
}

function localAtlas(parent, draft, pins, context, active) {
  const section = document.createElement('section');
  section.className = 'atlas-local';
  section.innerHTML = `<h4>Prove on this device</h4>
    <p>Use a trusted Atlas16 proving key for this profile. Only the public minimum and proof are disclosed. Keep the witness and key private.</p>
    <form class="form-stack" autocomplete="off">
      <label>Private Atlas16 witness JSON<input type="file" name="witness" required></label>
      <label>Compressed Atlas16 proving key<input type="file" name="key" required></label>
      <label>Public minimum correct out of 16<input type="number" min="1" max="16" step="1" name="minimum" required></label>
      <button type="submit">Generate local proof</button>
      <button type="button" class="quiet cancel" hidden>Cancel proving</button>
    </form>
    <p role="status" aria-live="polite"></p>
    <div class="form-stack result" hidden>
      <button type="button" class="quiet vector">Download public vector</button>
      <button type="button" class="quiet binding">Download public context and nonce</button>
      <button type="button" class="save">Save public proof and continue</button>
    </div>`;
  parent.append(section);
  const form = section.querySelector('form'), output = section.querySelector('.result');
  const notice = section.querySelector('[role=status]'), cancel = section.querySelector('.cancel');
  const start = form.querySelector('[type=submit]');
  let worker, vector, revision = 0, timer;
  function stop() {
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
    start.disabled = false;
    cancel.hidden = true;
  }
  function reset() {
    revision++;
    stop();
    vector = null;
    output.hidden = true;
    notice.textContent = '';
  }
  const observer = new MutationObserver(() => {
    if (!section.isConnected) { reset(); observer.disconnect(); }
  });
  observer.observe(document.body, {childList:true, subtree:true});
  form.oninput = reset;
  cancel.onclick = () => { reset(); form.reset(); notice.textContent = 'Proving cancelled. Private files cleared.'; };
  form.onsubmit = async event => {
    event.preventDefault();
    reset();
    const id = revision;
    const valid = () => id === revision && section.isConnected;
    const {witness, key, minimum} = Object.fromEntries(new FormData(form));
    function fail(message) {
      if (!valid()) return;
      reset();
      form.reset();
      notice.textContent = message;
    }
    if (!witness.size || witness.size > 128 * 1024 || !key.size || key.size > 64 * 1024 * 1024)
      return fail('Choose a witness up to 128 KiB and a proving key up to 64 MiB.');
    start.disabled = true;
    cancel.hidden = false;
    notice.textContent = 'Loading the local proof engine…';
    timer = setTimeout(() => fail('Proving timed out. Retry on a device with more memory.'), 300000);
    try {
      const response = await fetch('/studio/atlas.wasm', {mode:'same-origin', redirect:'error'});
      if (!response.ok) return fail('Local prover unavailable. Build Nexus with npm run nexus:atlas.');
      if (!valid()) return;
      const [wasm, secret, pk] = await Promise.all([response.arrayBuffer(), witness.arrayBuffer(), key.arrayBuffer()]);
      if (!valid()) return;
      active();
      worker = new Worker('/studio/atlas-worker.js');
      worker.onerror = () => fail('Could not start the private proof worker.');
      worker.onmessage = ({data}) => {
        if (!valid()) return;
        stop();
        form.reset();
        if (data.error) return fail(data.error);
        try {
          active();
          vector = publicVector(data, draft);
          if (vector.evaluation.context !== context || vector.evaluation.minimum_correct !== Number(minimum))
            throw Error('Unexpected proof context or threshold.');
          notice.textContent = 'Verified locally with the supplied key. Public minimum ' + minimum +
            ' / 16. Download both files for recovery. Saving rechecks admission and sends only the public vector to Nexus.';
          output.hidden = false;
        } catch (error) { fail(error.message); }
      };
      notice.textContent = 'Generating and checking your proof locally…';
      worker.postMessage({wasm, witness:secret, key:pk, minimum:Number(minimum), context}, [wasm, secret, pk]);
    } catch { fail('Local proving unavailable. Check the browser and selected files.'); }
  };
  output.querySelector('.vector').onclick = () => downloadJson('atlas-' + draft.id + '.json', vector);
  output.querySelector('.binding').onclick = () => downloadJson('atlas-context-' + draft.id + '.json',
    {evaluation:draft.id, ...pins, context});
  output.querySelector('.save').onclick = () => run(async () => {
    active();
    const tools = await walletTools();
    if (await tools.context(pins, draft, vector.key) !== context) throw Error('The Testnet context changed. Start again.');
    active();
    const path = organizationPath() + '/evaluations/' + draft.id + '/proofs';
    const proof = await api(path, {vector});
    active();
    await tools.validateVector(vector, proof, draft);
    form.hidden = true;
    output.querySelector('.save').hidden = true;
    notice.textContent = 'Proof reference saved. Review the transaction below before signing.';
    walletPanel(section, draft, proof, path, {pins, vector});
    try {
      const drafts = await collection(organizationPath() + '/evaluations');
      active();
      const saved = drafts.find(item => item.id === draft.id);
      if (!saved) throw Error('Evaluation unavailable.');
      updateEvaluationCounts(drafts.filter(item => item.project_id === draft.project_id));
      describeEvaluation(section.closest('article').querySelector('.evaluation-status'), saved);
    } catch {
      return 'Proof saved. Refresh the workspace to update the counts.';
    }
    return 'Proof saved. Certification still needs wallet approval.';
  });
}

// The download is a recovery hint, never an issuer trust source or receipt.
function recoveryFile(draft, proof, pins, hash, vector) {
  return {format:'nexus-atlas16-testnet-recovery-v1', evaluation:draft.id, proof:proof.proof_id,
    subject:pins.subject, issuer:pins.issuer, profile:pins.profile, nonce:pins.nonce,
    transaction:hash, vector:publicVector(vector, draft)};
}

async function readRecovery(file, draft, proof, fields, subject) {
  const invalid = 'Choose a Testnet recovery file for this account, evaluation, issuer and profile.';
  if (!file.size || file.size > 128 * 1024) throw Error(invalid);
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw Error(invalid); }
  if (!exactKeys(data, ['format','evaluation','proof','subject','issuer','profile','nonce','transaction','vector']) ||
      data.format !== 'nexus-atlas16-testnet-recovery-v1' || data.evaluation !== draft.id ||
      data.proof !== proof.proof_id || data.subject !== subject || data.issuer !== fields.issuer.value ||
      data.profile !== fields.profile.value ||
      ![data.transaction,data.nonce].every(v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)))
    throw Error(invalid);
  if (fields.hash.value && fields.hash.value !== data.transaction)
    throw Error('Different pending transaction. Check the existing hash before switching files.');
  return data;
}

function walletPanel(parent, draft, proof, proofPath, generated) {
  const panel = document.createElement('details');
  panel.className = 'wallet-panel';
  panel.innerHTML = `<summary></summary>
    <form class="form-stack" autocomplete="off" spellcheck="false">
      <p>Use independently verified issuer details. Freighter must match the signed-in account on Stellar Testnet.</p>
      <label>Issuer contract<input name="issuer" required pattern="C[A-Z2-7]{55}" maxlength="56"></label>
      <label>Expected issuer WASM SHA-256<input name="wasm" required pattern="[a-f0-9]{64}" maxlength="64"></label>
      <label>Admitted profile ID<input name="profile" required pattern="[a-f0-9]{64}" maxlength="64"></label>
      <label class="resume">Resume from a Testnet recovery file (optional)
        <input name="recovery" type="file" accept="application/json,.json">
        This replaces the nonce and vector below. Confirmation never requests a signature.
      </label>
      <label class="proof-only">Original proof nonce<input name="nonce" pattern="[a-f0-9]{64}" maxlength="64"></label>
      <label class="proof-only">Original public vector JSON<input name="publicProof" type="file" accept="application/json,.json"></label>
      <label class="proof-only">Existing transaction hash for recovery (optional)<input name="hash" pattern="[a-f0-9]{64}" maxlength="64"></label>
      <button type="submit"></button>
    </form>
    <div class="backup" hidden>
      <button type="button">Download recovery file</button>
      <p>Includes your public proof and transaction hash. Keep it private until submission. It does not establish issuance.</p>
    </div>
    <div class="review" hidden><dl></dl><button type="button" hidden>Approve in Freighter and submit</button></div>
    <p role="status" aria-live="polite"></p><a hidden target="_blank" rel="noopener noreferrer"></a>`;
  parent.append(panel);
  const form = panel.querySelector('form');
  const submitButton = form.querySelector('button');
  const sign = panel.querySelector('.review button');
  const summary = panel.querySelector('summary');
  const review = panel.querySelector('.review');
  const notice = panel.querySelector('[role=status]');
  const link = panel.querySelector('a');
  const fields = form.elements;
  const current = generation;
  const subject = session.account;
  const org = organizationPath();
  const backup = panel.querySelector('.backup');
  fields.recovery.closest('label').hidden = !proof || Boolean(generated);
  function offerBackup(pins, hash, vector) {
    const payload = recoveryFile(draft, proof, pins, hash, vector);
    backup.querySelector('button').onclick = () => downloadJson('atlas16-' + hash + '.json', payload);
    backup.hidden = false;
  }
  let prepared;
  const storageKey = proof && ['zyronix-pending', subject, draft.id, proof.proof_id].join(':');
  summary.textContent = proof ? 'Certify with Freighter' : 'Generate an Atlas16 proof';
  for (const label of form.querySelectorAll('.proof-only')) label.hidden = !proof;
  fields.nonce.required = Boolean(proof);
  fields.publicProof.required = Boolean(proof && !generated);
  if (generated) {
    panel.open = true;
    for (const name of ['issuer','wasm','profile','nonce']) {
      fields[name].value = generated.pins[name];
      fields[name].readOnly = true;
    }
    fields.publicProof.closest('label').hidden = true;
  }
  function reset() {
    prepared = null;
    panel.querySelector(':scope > .atlas-local')?.remove();
    review.hidden = sign.hidden = link.hidden = backup.hidden = true;
    backup.querySelector('button').onclick = null;
    const recovering = Boolean(fields.recovery.files.length);
    fields.publicProof.disabled = fields.nonce.disabled = recovering;
    fields.hash.readOnly = recovering;
    notice.textContent = '';
    submitButton.textContent = !proof ? 'Connect and derive context' :
      recovering || fields.hash.value ? 'Check confirmation and save' : 'Connect and simulate';
  }
  function remember(hash) {
    fields.hash.value = hash;
    try { sessionStorage.setItem(storageKey, hash); } catch { /* Recovery by hash still works. */ }
    reset();
    link.href = 'https://stellar.expert/explorer/testnet/tx/' + hash;
    link.textContent = 'View Testnet transaction · ' + hash;
    link.hidden = false;
    notice.textContent = 'Waiting for confirmation. Keep this hash to recover without signing again.';
  }
  reset();
  if (proof) {
    let hash;
    try { hash = sessionStorage.getItem(storageKey); } catch { /* Storage may be disabled. */ }
    if (hash && /^[a-f0-9]{64}$/.test(hash)) remember(hash);
  }
  form.addEventListener('input', reset);
  function render(items) {
    const list = review.querySelector('dl');
    list.replaceChildren();
    for (const [name,value] of items) {
      const term = document.createElement('dt'), detail = document.createElement('dd');
      term.textContent = name; detail.textContent = value;
      list.append(term, detail);
    }
    review.hidden = false;
  }
  function active() {
    if (generation !== current || !panel.isConnected || session?.account !== subject || org !== organizationPath())
      throw Error('Session or evaluation changed. Reopen the evaluation.');
  }
  async function guard() {
    active();
    const member = await api(org);
    if (!['owner','editor'].includes(member.role)) throw Error('An editor or owner is required.');
    const refs = await collection(proofPath);
    if (!refs.some(item => item.proof_id === proof.proof_id && !item.certificate_id))
      throw Error('Proof is missing or already linked. Refresh the evaluation.');
    active();
  }
  async function persist(result) {
    active();
    const {fields:body, ledger, revoked} = result;
    await api(proofPath + '/' + proof.proof_id + '/certificate', body);
    try { sessionStorage.removeItem(storageKey); } catch { /* The record is now saved. */ }
    await refresh();
    return 'Certificate ' + body.certificate_id + ' confirmed at ledger ' + ledger +
      ' and linked to this evaluation.' + (revoked ? ' It has been revoked.' : ' Check policy separately.');
  }
  function execute(task) {
    run(async () => {
      try { return await task(); }
      catch (error) {
        const recovery = proof && fields.hash.value ? ' Keep the hash and check confirmation again without signing.' : '';
        const message = explainError(error) + recovery;
        notice.textContent = message;
        return message;
      }
    });
  }
  form.onsubmit = event => {
    event.preventDefault();
    reset();
    execute(async () => {
      const tools = await walletTools();
      const recovery = fields.recovery.files[0];
      const resume = recovery && await readRecovery(recovery, draft, proof, fields, subject);
      const hash = resume?.transaction ?? fields.hash.value;
      const nonce = proof ? (resume?.nonce ?? fields.nonce.value) : Array.from(crypto.getRandomValues(new Uint8Array(32)),
        byte => byte.toString(16).padStart(2,'0')).join('');
      const pins = tools.binding({issuer:fields.issuer.value, wasm:fields.wasm.value, profile:fields.profile.value, nonce}, subject);
      if (!proof) {
        if (await tools.account() !== subject) throw Error('Select your Nexus account in Freighter.');
        const context = await tools.context(pins, draft);
        active();
        render([['Subject',subject],['Nonce',nonce],['Context',context]]);
        localAtlas(panel, draft, pins, context, active);
        return 'Testnet context ready. Keep the nonce for recovery.';
      }
      const file = fields.publicProof.files[0];
      if (!generated && !resume && (!file?.size || file.size > 128 * 1024)) throw Error('Choose the original public vector up to 128 KiB.');
      const vector = generated?.vector ?? publicVector(resume ? resume.vector : JSON.parse(await file.text()), draft);
      await tools.validateVector(vector, proof, draft);
      await guard();
      // Refuse mismatched version pins before asking the subject to pay a fee.
      for (const kind of ['model','benchmark']) {
        const versions = await collection(org + '/' + kind + 's/' + draft[kind + '_id'] + '/versions');
        const version = versions.find(item => item.version === draft[kind + '_version']);
        if (!version || (version.onchain_contract && (version.onchain_contract !== pins.issuer ||
            version.onchain_profile_id !== pins.profile))) throw Error('The issuer or profile conflicts with the saved ' + kind + ' version.');
      }
      active();
      if (hash) {
        remember(hash);
        offerBackup(pins, hash, vector);
        const result = await tools.confirm(pins, vector, hash);
        await guard();
        return persist(result);
      }
      if (await tools.account() !== subject) throw Error('Select your Nexus account in Freighter.');
      const candidate = await tools.prepare(pins,draft,proof,vector);
      active();
      prepared = candidate;
      offerBackup(pins, candidate.hash, vector);
      render([['Operation','Certify Atlas16 · Stellar Testnet'],['Subject',subject],['Issuer',pins.issuer],
        ['Profile',pins.profile],['Nonce',nonce],['Public minimum',proof.metric + ' / ' + draft.row_count],
        ['Proof SHA-256',proof.proof_id],['Expected certificate',candidate.expected],
        ['Maximum fee',(candidate.fee / 10000000).toFixed(7) + ' XLM'],
        ['Expires',new Date(Number(candidate.tx.timeBounds.maxTime)*1000).toLocaleTimeString()]]);
      sign.hidden = false;
      return 'Simulation passed. Review the transaction and maximum fee before signing.';
    });
  };
  sign.onclick = () => {
    if (!prepared) return;
    const candidate = prepared;
    prepared = null;
    sign.hidden = true;
    execute(async () => {
      const tools = await walletTools();
      return persist(await tools.submit(candidate,guard,hash => {
        remember(hash);
        offerBackup(candidate.pins, hash, candidate.vector);
      }));
    });
  };
}

function verificationPanel(row, reference) {
  const panel = document.createElement('details');
  panel.className = 'wallet-panel certificate-check';
  panel.innerHTML = `<summary>Check certificate and policy on Testnet</summary>
    <form class="form-stack" autocomplete="off" spellcheck="false">
      <p>Get these expectations independently. The unsigned check uses your signed-in public account and sends public proof data to Testnet.</p>
      <label>Expected issuer contract<input name="issuer" required pattern="C[A-Z2-7]{55}" maxlength="56"></label>
      <label>Expected issuer WASM SHA-256<input name="wasm" required pattern="[a-f0-9]{64}" maxlength="64"></label>
      <label>Expected subject<input name="subject" required pattern="[GC][A-Z2-7]{55}" maxlength="56"></label>
      <label>Expected policy ID<input name="policy" required pattern="[a-f0-9]{64}" maxlength="64"></label>
      <label>Original public vector JSON<input type="file" name="vector" required accept=".json,application/json"></label>
      <button type="submit">Verify saved certificate</button>
    </form>
    <p role="status" aria-live="polite"></p><dl hidden></dl>`;
  row.append(panel);
  const form = panel.querySelector('form'), list = panel.querySelector('dl');
  const notice = panel.querySelector('[role=status]');
  const source = session.account, current = generation;
  let revision = 0;
  function reset() {
    revision++;
    list.hidden = true;
    list.replaceChildren();
    notice.textContent = 'No current verification result.';
  }
  reset();
  form.oninput = reset;
  form.onsubmit = event => {
    event.preventDefault();
    reset();
    const request = revision;
    const active = () => request === revision && current === generation && panel.isConnected;
    run(async () => {
      notice.textContent = 'Checking proof, issuer, certificate and policy…';
      try {
        const {vector: file, ...pins} = Object.fromEntries(new FormData(form));
        if (!file?.size || file.size > 128 * 1024) throw Error('Choose a public vector up to 128 KiB.');
        const vector = JSON.parse(await file.text());
        const tools = await walletTools();
        if (!active()) return;
        const result = await tools.checkSavedCertificate(reference, vector, pins, source);
        if (!active()) return;
        const {cert, policy, active: enabled, satisfied, issuance} = result;
        for (const [name, value] of [
          ['Observed', new Date().toLocaleString()], ['Admitted key and commitments', 'Match'],
          ['Native pairing', 'Accepted'], ['Certificate', reference.certificate],
          ['Issued at ledger', cert.issued_at], ['Revoked', cert.revoked ? 'Yes' : 'No'],
          ['Profile active', enabled ? 'Yes' : 'No'], ['Certified minimum', cert.metric + ' / 16'],
          ['Policy minimum', policy.minimum], ['Policy simulation', satisfied ? 'Satisfied' : 'Denied'],
          ['Issuance transaction', issuance === 'matched' ? 'Matched' : 'Unconfirmed · history unavailable'],
        ]) {
          const term = document.createElement('dt'), detail = document.createElement('dd');
          term.textContent = name; detail.textContent = value;
          list.append(term, detail);
        }
        list.hidden = false;
        notice.textContent = satisfied ? 'Policy satisfied at simulation time only. Recheck before use.' :
          'Policy denied. Do not authorize this evaluation.';
      } catch (error) {
        if (!active()) return;
        notice.textContent = 'Verification incomplete. Do not authorize. ' +
          (error instanceof SyntaxError ? 'Choose valid public JSON.' :
            explainError(error));
      }
      return 'Certificate check finished. Review the result on the evaluation.';
    });
  };
}

function mountEvaluationEvidence(card, draft, canWrite) {
  const path = organizationPath() + '/evaluations/' + draft.id + '/proofs';
  if (canWrite && draft.relation === 'AtlasThreshold' && draft.model_commitment && draft.benchmark_commitment)
    walletPanel(card, draft);
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'Proof and certificate references';
  details.append(summary);
  const note = document.createElement('p');
  note.textContent = 'Nexus stores public digests and identifiers, not proof files. Saved references are not mathematical, ledger or authorization checks.';
  details.append(note);
  if (canWrite) {
    const form = document.createElement('form');
    form.className = 'form-stack';
    const label = document.createElement('label');
    label.textContent = 'Public vector JSON (sent to Nexus)';
    const file = document.createElement('input');
    file.type = 'file'; file.accept = '.json,application/json'; file.required = true;
    file.name = 'public_vector';
    label.append(file);
    const submitProof = document.createElement('button');
    submitProof.textContent = 'Record public proof reference';
    form.append(label, submitProof);
    form.onsubmit = event => {
      event.preventDefault();
      run(async () => {
        const selected = file.files[0];
        if (!selected?.size || selected.size > 128 * 1024) throw Error('Choose a public vector JSON up to 128 KiB.');
        const vector = publicVector(JSON.parse(await selected.text()), draft);
        await api(path, {vector});
        await refresh();
        return 'Public proof reference saved. No mathematical verification established.';
      });
    };
    details.append(form);
  }
  const load = document.createElement('button');
  load.type = 'button'; load.className = 'quiet'; load.textContent = 'Load saved references';
  const list = document.createElement('div');
  load.onclick = () => run(async () => {
    list.replaceChildren();
    const proofs = await collection(path);
    if (!proofs.length) list.textContent = 'No saved references.';
    for (const proof of proofs) {
      const row = document.createElement('article');
      row.className = 'panel proof-reference';
      const title = document.createElement('h4');
      title.textContent = 'Public proof digest (SHA-256)';
      const digest = document.createElement('code');
      digest.textContent = proof.proof_id;
      const metric = document.createElement('p');
      metric.textContent = 'Recorded metric · ' + proof.metric + ' / ' + draft.row_count + ' · Encoding and commitments checked only';
      row.append(title, digest, metric);
      if (proof.certificate_id) {
        const certificate = document.createElement('p');
        certificate.textContent = 'Saved Testnet certificate reference · ' + proof.certificate_id + ' · Current status unknown';
        const transaction = document.createElement('a');
        transaction.href = 'https://stellar.expert/explorer/testnet/tx/' + proof.transaction_hash;
        transaction.target = '_blank'; transaction.rel = 'noopener noreferrer';
        transaction.textContent = 'Inspect referenced transaction';
        const exportButton = document.createElement('button');
        exportButton.type = 'button'; exportButton.className = 'quiet';
        exportButton.textContent = 'Download certificate reference';
        const reference = {
          format: 'nexus-certificate-reference-v1', draft_id: draft.id, relation: proof.relation,
          model_commitment: draft.model_commitment, benchmark_commitment: draft.benchmark_commitment,
          proof_sha256: proof.proof_id, key_sha256: proof.key_sha256, context: proof.context_hex,
          evidence: proof.evidence_hex, metric: proof.metric, issuer: proof.issuer, profile: proof.profile_id,
          certificate: proof.certificate_id, subject: proof.subject, nonce: proof.nonce_hex,
          transaction_hash: proof.transaction_hash,
        };
        exportButton.onclick = () => downloadJson('nexus-certificate-' + draft.id + '.json', reference);
        row.append(certificate, transaction, exportButton);
        verificationPanel(row, reference);
      } else if (canWrite && proof.relation === 'atlas16-bls12-381-threshold-v1') {
        walletPanel(row, draft, proof, path);
        const manual = document.createElement('details');
        manual.innerHTML = '<summary>Attach an existing receipt manually</summary>';
        row.append(manual);
        const form = document.createElement('form');
        form.className = 'form-stack certificate-reference-form';
        for (const [name, text, pattern, length] of [
          ['issuer', 'Testnet issuer contract', 'C[A-Z2-7]{55}', 56],
          ['profile_id', 'Profile ID', '[0-9a-f]{64}', 64],
          ['certificate_id', 'Certificate ID', '[0-9a-f]{64}', 64],
          ['subject', 'Certificate subject', '[GC][A-Z2-7]{55}', 56],
          ['nonce_hex', 'Certification nonce', '[0-9a-f]{64}', 64],
          ['transaction_hash', 'Certification transaction hash', '[0-9a-f]{64}', 64],
        ]) {
          const label = document.createElement('label'); label.textContent = text;
          const field = document.createElement('input');
          field.name = name; field.required = true; field.pattern = pattern; field.maxLength = length;
          field.autocomplete = 'off'; field.spellcheck = false; label.append(field); form.append(label);
        }
        const submit = document.createElement('button');
        submit.textContent = 'Save certificate reference';
        form.append(submit);
        form.onsubmit = event => {
          event.preventDefault();
          run(async () => {
            await api(path + '/' + proof.proof_id + '/certificate', Object.fromEntries(new FormData(form)));
            await refresh();
            return 'Certificate reference saved. Check live chain state independently.';
          });
        };
        mountReceiptImport(manual, form, proof);
        manual.append(form);
      }
      list.append(row);
    }
    return proofs.length + ' proof references loaded.';
  });
  details.append(load, list); card.append(details);
}

submit('draft', async () => {
  const model = el('draft-model').selectedOptions[0];
  const benchmark = el('draft-benchmark').selectedOptions[0];
  await api(organizationPath() + '/evaluations', {
    project_id: el('project').value,
    model_id: model.value, model_version: Number(model.dataset.version),
    benchmark_id: benchmark.value, benchmark_version: Number(benchmark.dataset.version),
  });
  await refresh();
  return 'Draft saved with the selected versions.';
});

function renderResource(record, kind, orgPath) {
  const id = record.id || record[`${kind}_id`];
  const path = `${orgPath}/${kind === 'model' ? 'models' : 'benchmarks'}/${id}`;
  const card = document.createElement('article');
  card.className = 'panel resource-card';
  const heading = document.createElement('div');
  heading.className = 'resource-title';
  const title = document.createElement('h4'); title.textContent = record.name;
  const state = document.createElement('span'); state.textContent = record.archived_at ? 'Archived' : `Version ${record.version}`;
  heading.append(title, state); card.append(heading);
  const type = document.createElement('p');
  type.textContent = kind === 'model' ? `Model format · ${record.model_format}` : `${record.relation} · ${record.row_count} rows`;
  card.append(type);
  const project = document.createElement('p'); project.textContent = `Project · ${record.project_id}`; card.append(project);
  const description = document.createElement('p'); description.textContent = record.description || 'No description'; card.append(description);
  const commitment = document.createElement('p'); commitment.textContent = record.commitment_hex
    ? `Public commitment · ${record.commitment_hex}` : 'Public commitment · not recorded'; card.append(commitment);
  const chain = document.createElement('p'); chain.textContent = record.onchain_contract
    ? `On-chain profile reference · ${record.onchain_contract} · ${record.onchain_profile_id} (not live-verified)`
    : 'On-chain profile reference · none'; card.append(chain);
  const recordId = document.createElement('code'); recordId.textContent = id; card.append(recordId);

  const historyButton = document.createElement('button'); historyButton.type = 'button'; historyButton.className = 'quiet';
  historyButton.textContent = 'View versions';
  const history = document.createElement('ol'); history.className = 'version-history';
  historyButton.onclick = () => run(async () => {
    history.replaceChildren();
    const versions = await collection(path + '/versions');
    for (const item of versions) {
      const li = document.createElement('li');
      const detail = kind === 'model' ? item.model_format : `${item.relation} · ${item.row_count} rows`;
      li.textContent = `v${item.version} · ${item.name} · ${detail} · ${new Date(item.recorded_at * 1000).toISOString()} · ${item.changed_by}`;
      history.append(li);
    }
    return `${versions.length} immutable versions loaded.`;
  });
  card.append(historyButton, history);
  if (!record.archived_at && ['owner', 'editor'].includes(membership.role)) {
    const details = document.createElement('details');
    const summary = document.createElement('summary'); summary.textContent = 'Create next immutable version'; details.append(summary);
    const form = document.createElement('form'); form.className = 'form-stack';
    const fields = [['name', 'Name', 100, true], ['description', 'Description', 240, false],
      ['commitment_hex', 'Public commitment · 64 lowercase hex', 64, false],
      ['onchain_contract', 'Optional contract address', 56, false],
      ['onchain_profile_id', 'Optional profile ID · 64 lowercase hex', 64, false]];
    for (const [name, label, maxLength, required] of fields) {
      const wrapper = document.createElement('label'); wrapper.textContent = label;
      const input = document.createElement('input'); input.name = name; input.maxLength = maxLength; input.required = required; input.autocomplete = 'off';
      if (name === 'commitment_hex' || name === 'onchain_profile_id') input.pattern = '[0-9a-f]{64}';
      wrapper.append(input); form.append(wrapper);
    }
    let relation;
    if (kind === 'benchmark') {
      const wrapper = document.createElement('label'); wrapper.textContent = 'Supported relation';
      relation = document.createElement('select'); relation.name = 'relation';
      for (const [value, label] of [['ReferenceExact', 'ReferenceExact · 4 rows'], ['AtlasThreshold', 'AtlasThreshold · 16 rows']]) relation.add(new Option(label, value));
      relation.value = record.relation; wrapper.append(relation); form.append(wrapper);
      const count = document.createElement('input'); count.name = 'row_count'; count.type = 'hidden'; form.append(count);
      relation.onchange = () => { count.value = relation.value === 'ReferenceExact' ? '4' : '16'; };
      count.value = String(record.row_count);
    }
    const save = document.createElement('button'); save.textContent = 'Save next version'; form.append(save);
    form.onsubmit = event => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      const body = { expected_version: record.version, name: data.name.trim(), description: data.description.trim(),
        commitment_hex: optional(data.commitment_hex), onchain_contract: optional(data.onchain_contract),
        onchain_profile_id: optional(data.onchain_profile_id) };
      if (kind === 'model') body.model_format = record.model_format;
      else { body.relation = data.relation; body.row_count = Number(data.row_count); }
      run(async () => { await api(path + '/versions', body); await refresh(); return `New ${kind} version saved.`; });
    };
    details.append(form); card.append(details);
    const archive = document.createElement('button'); archive.type = 'button'; archive.className = 'quiet'; archive.textContent = `Archive ${kind}`;
    archive.onclick = () => run(async () => {
      if (!confirm(`Archive ${kind} ${record.name}? Existing versions remain available for audit.`)) return;
      await api(path + '/archive', {}); await refresh(); return `${kind} archived.`;
    });
    card.append(archive);
  }
  (kind === 'model' ? el('models') : el('benchmarks')).append(card);
}

function controls(card, record, path) {
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'Manage record';
  details.append(summary);
  card.append(details);

  function action(label, suffix, fields, confirmation) {
    const form = document.createElement('form');
    for (const [name, caption, limit] of fields) {
      const field = document.createElement('label');
      field.textContent = caption;
      const input = document.createElement('input');
      input.required = name !== 'description';
      input.name = name;
      input.maxLength = limit;
      if (suffix) {
        input.pattern = 'G[A-Z2-7]{55}';
        input.autocomplete = 'off';
      } else {
        input.value = record[name];
      }
      field.append(input);
      form.append(field);
    }
    const button = document.createElement('button');
    button.textContent = label;
    form.append(button);
    form.onsubmit = event => {
      event.preventDefault();
      const body = {expected_version: record.version};
      for (const [name, value] of new FormData(form)) body[name] = value.trim();
      run(async () => {
        if (confirmation && !confirm([confirmation, record.name, record.agent_id,
          body.owner_account || body.declared_runtime_account].join('\n'))) return;
        await api(path + suffix, body, suffix ? 'POST' : 'PUT');
        await refresh();
        return 'Registry updated. Stellar permissions are unchanged.';
      });
    };
    details.append(form);
  }

  action('Save changes', '', [['name', 'Agent name', 100], ['description', 'Description', 240]]);
  action('Rotate key', '/rotate', [['declared_runtime_account', 'New declared runtime public key', 56]],
    'Replace the declared runtime key for this record?');
  action('Transfer ownership', '/transfer', [['owner_account', 'New owner (existing editor or organization owner)', 56]],
    'Transfer control of this registry record to this member?');
}

function render(record, path) {
  const card = document.createElement('article');
  const add = (tag, label) => {
    const node = document.createElement(tag);
    node.textContent = label;
    card.append(node);
    return node;
  };
  add('small', record.state + ' · v' + record.version);
  add('h3', record.name);
  if (record.description) add('p', record.description);
  add('code', record.agent_id);
  add('p', 'Owner · ' + record.owner_account);
  add('p', 'Declared runtime · ' + record.declared_runtime_account);
  const history = add('button', 'View history');
  history.className = 'quiet';
  const versions = add('ol', '');
  history.onclick = () => run(async () => {
    versions.replaceChildren();
    for (const item of await collection(path + '/versions')) {
      const li = document.createElement('li');
      li.textContent = ['v' + item.version, item.change, new Date(item.recorded_at * 1000).toISOString(),
        item.changed_by, item.name, item.description, 'Owner ' + item.owner_account,
        'Runtime ' + item.declared_runtime_account].join(' · ');
      versions.append(li);
    }
  });
  if (record.state === 'active' && (membership.role === 'owner' ||
      (membership.role === 'editor' && record.owner_account === session.account))) {
    controls(card, record, path);
    add('button', 'Revoke record').onclick = () => run(async () => {
      if (!confirm('Permanently revoke this registry record? ' + record.name + ' · ' + record.agent_id)) return;
      await api(path + '/revoke', {expected_version: record.version});
      await refresh();
      return 'Registry record revoked. Stellar permissions are unchanged.';
    });
  }
  el('records').append(card);
}

async function requestChallenge(account) {
  challenge = null;
  el('exchange').hidden = true;
  el('exchange').reset();
  challenge = await api('/v1/auth/challenge', {account});
  el('message').textContent = challenge.message;
  el('exchange').hidden = false;
  return 'Review the origin, account and expiry before signing.';
}
submit('challenge', ({account}) => requestChallenge(account));
el('challenge').oninput = () => {
  challenge = null;
  el('exchange').hidden = true;
  el('exchange').reset();
  el('message').replaceChildren();
};
el('wallet-connect').onclick = () => run(async () => {
  const tools = await walletTools();
  const address = await tools.account();
  el('challenge').elements.account.value = address;
  return requestChallenge(address);
});
async function exchangeSignature(signature) {
  const data = await api('/v1/auth/exchange', {challenge_id: challenge.challenge_id, signature});
  clearSession();
  await openSession(data);
}
submit('exchange', ({signature}) => exchangeSignature(signature));
el('wallet-login').onclick = () => run(async () => {
  const tools = await walletTools();
  const pending = challenge;
  const signature = await tools.signLogin(pending, el('challenge').elements.account.value, location.origin);
  if (!pending || pending !== challenge) throw Error('Request a fresh challenge.');
  return exchangeSignature(signature);
});
submit('newOrg', async ({title}) => {
  const org = await api(orgs, {name: title.trim()});
  el('newOrg').reset();
  await memberships(org.id);
});
submit('model-create', async fields => {
  const projectId = el('project').value;
  await api(orgs + '/' + el('org').value + '/models', {
    project_id: projectId, name: fields.name.trim(), description: fields.description.trim(),
    model_format: 'bounded-binary-classifier-u8-v1', commitment_hex: optional(fields.commitment_hex),
    onchain_contract: optional(fields.onchain_contract), onchain_profile_id: optional(fields.onchain_profile_id),
  });
  el('model-create').reset(); await refresh(); return 'Model metadata saved. It has not been registered or admitted on Stellar.';
});
submit('benchmark-create', async fields => {
  const projectId = el('project').value;
  await api(orgs + '/' + el('org').value + '/benchmarks', {
    project_id: projectId, name: fields.name.trim(), description: fields.description.trim(),
    relation: fields.relation, row_count: Number(fields.row_count), commitment_hex: optional(fields.commitment_hex),
    onchain_contract: optional(fields.onchain_contract), onchain_profile_id: optional(fields.onchain_profile_id),
  });
  el('benchmark-create').reset(); await refresh(); return 'Benchmark metadata saved. Its private rows have not left this device.';
});
el('benchmark-create').elements.relation.onchange = event => {
  el('benchmark-create').elements.row_count.value = event.target.value === 'ReferenceExact' ? '4' : '16';
};
submit('newProject', async ({title}) => {
  const project = await api(orgs + '/' + el('org').value + '/projects', {name: title.trim()});
  el('newProject').reset(); await refresh(); el('project').value = project.id; await refresh();
  return 'Project created. Add model or benchmark metadata.';
});
submit('register', async ({title, description, runtime}) => {
  await api(orgs + '/' + el('org').value + '/agents', {
    name: title.trim(), description: description.trim(), declared_runtime_account: runtime,
  });
  await refresh();
  return 'Agent registered.';
});
el('logout').onclick = () => run(async () => {
  await api('/v1/session/logout', {});
  clearSession();
  return 'Signed out.';
});
el('org').onchange = () => run(refresh);
el('project').onchange = () => run(refresh);
el('reload').onclick = () => run(() => memberships(el('org').value));
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
run(async () => {
  const data = await api('/v1/session');
  if (data) await openSession(data);
});
