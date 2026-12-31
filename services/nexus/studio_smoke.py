"""Opt-in browser exercise using a temporary local Nexus and ephemeral keys."""
import base64
import json
import os
import tempfile
import threading
from pathlib import Path
from wsgiref.simple_server import make_server

from playwright.sync_api import expect, sync_playwright
from stellar_sdk import Keypair

from services.nexus.api import LocalHandler, Nexus


def exercise(browser, origin, width, proving=None):
    context = browser.new_context(viewport={"width": width, "height": 900})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(5000)
    page.goto(origin + "/studio/agents")
    key = Keypair.random()
    if width == 390 and Path('dist/nexus/certification.js').is_file():
        # Exercise Freighter's browser message protocol with an ephemeral SEP-53 signer.
        requests = []
        def respond(message):
            requests.append(message["type"])
            if message["type"] == "REQUEST_NETWORK_DETAILS":
                return {"networkDetails": {"networkPassphrase": "Test SDF Network ; September 2015"}}
            if message["type"] == "REQUEST_ALLOWED_STATUS":
                return {"isAllowed": True}
            if message["type"] == "REQUEST_ACCESS":
                return {"publicKey": key.public_key}
            if message["type"] == "SUBMIT_BLOB":
                assert message["accountToSign"] == key.public_key
                assert message["blob"].startswith("Zyronix Nexus sign-in v1\nOrigin: " + origin + "\n")
                return {"signedBlob": base64.b64encode(key.sign_message(message["blob"])).decode(),
                        "signerAddress": key.public_key}
            raise AssertionError(message["type"])
        page.expose_function("testFreighter", respond)
        page.evaluate("""() => window.addEventListener('message', async ({source, data}) => {
          if (source !== window || data?.source !== 'FREIGHTER_EXTERNAL_MSG_REQUEST') return;
          const answer = await window.testFreighter(data);
          window.postMessage({...answer, source: 'FREIGHTER_EXTERNAL_MSG_RESPONSE', messagedId: data.messageId}, location.origin);
        })""")
        page.click('#wallet-connect')
        expect(page.locator('#message')).to_contain_text(key.public_key)
        page.click('#wallet-login')
        expect(page.locator('#workspace')).to_be_visible()
        assert requests.count("SUBMIT_BLOB") == 1
        page.click('#logout')
        expect(page.locator('#login')).to_be_visible()
    page.fill('[name=account]', key.public_key)
    page.locator('[name=account]').press('Enter')
    page.wait_for_selector('#message:visible')
    message = page.inner_text('#message')
    assert origin in message and key.public_key in message
    signature = base64.b64encode(key.sign_message(message)).decode()
    page.fill('[name=signature]', signature)
    page.locator('[name=signature]').press('Enter')
    page.wait_for_selector('#workspace:visible')
    page.wait_for_selector('main:not([inert])')
    expect(page.locator('#notice')).to_be_focused()
    page.fill('#newOrg input', 'Quality lab')
    page.click('#newOrg button')
    page.wait_for_selector('main:not([inert])')
    page.fill('#newProject input', 'Classifier evaluation')
    page.click('#newProject button')
    expect(page.locator('#notice')).to_contain_text('Project created.')
    page.fill('#model-create [name=name]', 'Synthetic model')
    page.fill('#model-create [name=commitment_hex]', 'a' * 64)
    page.click('#model-create button')
    expect(page.locator('#notice')).to_contain_text('Model metadata saved.')
    expect(page.locator('#models .resource-card')).to_have_count(1)
    page.fill('#benchmark-create [name=name]', 'Four row reference')
    page.select_option('#benchmark-create [name=relation]', 'ReferenceExact')
    page.fill('#benchmark-create [name=commitment_hex]', 'b' * 64)
    page.click('#benchmark-create button')
    expect(page.locator('#benchmarks .resource-card')).to_have_count(1)
    expect(page.locator('#benchmarks .resource-card')).to_contain_text('ReferenceExact · 4 rows')
    page.click('#draft button')
    expect(page.locator('#drafts article')).to_contain_text('Synthetic model · v1')
    with page.expect_download() as download:
        page.get_by_role('button', name='Download comparison file').click()
    comparison = json.loads(download.value.path().read_text())
    assert comparison == {
        "format": "nexus-commitments-v1", "draft_id": page.inner_text('#drafts code'),
        "relation": "ReferenceExact", "model_commitment": "a" * 64, "benchmark_commitment": "b" * 64,
    }
    expect(page.locator('#metric-models')).to_have_text('1')
    expect(page.locator('#metric-benchmarks')).to_have_text('1')
    expect(page.locator('#metric-drafts')).to_have_text('1')
    expect(page.locator('#metric-ready')).to_have_text('1')
    page.click('#draft button')
    expect(page.locator('#notice')).to_contain_text('already has an evaluation')
    # Use the real V10 public proof's commitments for a distinct version-pinned draft.
    vector = json.loads(Path("tools/verify/fixtures/bls-v10-testnet/vector.json").read_text())
    evaluation = proving["commitments"] if proving else vector["evaluation"]
    page.fill('#model-create [name=name]', 'Atlas model')
    page.fill('#model-create [name=commitment_hex]', evaluation["model_commitment"])
    page.click('#model-create button')
    expect(page.locator('#metric-models')).to_have_text('2')
    page.fill('#benchmark-create [name=name]', 'Atlas benchmark')
    page.select_option('#benchmark-create [name=relation]', 'AtlasThreshold')
    page.fill('#benchmark-create [name=commitment_hex]', evaluation['benchmark_commitment'])
    page.click('#benchmark-create button')
    expect(page.locator('#metric-benchmarks')).to_have_text('2')
    page.locator('#draft-model').select_option(label=page.locator('#draft-model option').filter(has_text='Atlas model').inner_text())
    page.locator('#draft-benchmark').select_option(label=page.locator('#draft-benchmark option').filter(has_text='Atlas benchmark').inner_text())
    page.click('#draft button')
    expect(page.locator('#metric-drafts')).to_have_text('2')
    expect(page.locator('#metric-ready')).to_have_text('2')
    atlas = page.locator('#drafts article').filter(has_text='AtlasThreshold')
    with page.expect_download() as download:
        atlas.get_by_role('button', name='Download comparison file').click()
    assert json.loads(download.value.path().read_text()) == {
        "format": "nexus-commitments-v1", "draft_id": atlas.locator('code').inner_text(),
        "relation": "AtlasThreshold", "model_commitment": evaluation["model_commitment"], "benchmark_commitment": evaluation["benchmark_commitment"],
    }
    if proving:
        from services.nexus.atlas_smoke import prove_in_browser
        prove_in_browser(page, atlas, origin, key.public_key, proving)
        assert not errors, errors
        context.close()
        return
    # Save the public vector reference and attach the historical, revoked Testnet receipt.
    atlas.get_by_text('Proof and certificate references').click()
    atlas.locator('[name=public_vector]').set_input_files('tools/verify/fixtures/bls-v10-testnet/vector.json')
    atlas.get_by_role('button', name='Record public proof reference').click()
    expect(page.locator('#notice')).to_contain_text('Public proof reference saved.')
    expect(page.locator('#metric-drafts')).to_have_text('1')
    atlas.get_by_text('Proof and certificate references').click()
    atlas.get_by_role('button', name='Load saved references').click()
    receipt = json.loads(Path('docs/deployments/v10-testnet.json').read_text())
    expect(atlas.get_by_text('Certify with Freighter', exact=True)).to_be_visible()
    if Path('dist/nexus/certification.js').is_file():
        wallet = atlas.locator('.proof-reference .wallet-panel')
        wallet.locator('summary').click()
        # Exercise the actual bundle against a persisted proof. Stop at the
        # first RPC read so the test never needs a live account or extension.
        for name, value in {
            'issuer': receipt['contract'], 'profile': receipt['profile'],
            'wasm': '0' * 64, 'nonce': receipt['nonce'],
            'hash': receipt['transactions']['certify']['hash'],
        }.items():
            wallet.locator(f'[name={name}]').fill(value)
        wallet.locator('[name=publicProof]').set_input_files('tools/verify/fixtures/bls-v10-testnet/vector.json')
        reads = []
        def refuse_rpc(route):
            if route.request.method == 'POST':
                reads.append(route.request.post_data_json['method'])
            route.abort()
        page.route('https://soroban-testnet.stellar.org/**', refuse_rpc)
        with page.expect_request('https://soroban-testnet.stellar.org/**', timeout=15000):
            wallet.get_by_role('button', name='Check confirmation and save').click()
        expect(wallet.get_by_role('status')).to_contain_text('without signing')
        assert reads and set(reads) <= {'getNetwork', 'getLedgerEntries'}
        expect(wallet.locator('[name=hash]')).to_have_value(receipt['transactions']['certify']['hash'])
        expect(wallet.get_by_role('button', name='Approve in Freighter and submit')).to_be_hidden()
        with page.expect_download() as saved:
            wallet.get_by_role('button', name='Download recovery file').click()
        bundle = json.loads(saved.value.path().read_text())
        assert set(bundle) == {'format', 'subject', 'issuer', 'profile', 'proof', 'evaluation',
                               'transaction', 'nonce', 'vector'}
        assert bundle['vector'] == json.loads(Path('tools/verify/fixtures/bls-v10-testnet/vector.json').read_text())
        for field in ('nonce', 'hash'):
            wallet.locator(f'[name={field}]').fill('')
        wallet.locator('[name=publicProof]').set_input_files([])
        recovery = wallet.locator('[name=recovery]')
        def choose(data):
            recovery.set_input_files({'name': 'resume.json', 'mimeType': 'application/json',
                                      'buffer': json.dumps(data).encode()})
        reads.clear()
        for change in ({'subject': Keypair.random().public_key}, {'evaluation': 'different'},
                       {'transaction': ''}, {'wasm': '0' * 64}, {'profile': 'f' * 64}):
            choose({**bundle, **change})
            wallet.get_by_role('button', name='Check confirmation and save').click()
            expect(wallet.get_by_role('status')).to_contain_text('Choose a Testnet recovery file')
            expect(wallet.get_by_role('button', name='Approve in Freighter and submit')).to_be_hidden()
        assert not reads
        choose(bundle)
        with page.expect_request('https://soroban-testnet.stellar.org/**', timeout=15000):
            wallet.get_by_role('button', name='Check confirmation and save').click()
        expect(wallet.get_by_role('status')).to_contain_text('without signing')
        assert reads and set(reads) <= {'getNetwork', 'getLedgerEntries'}
        expect(wallet.locator('[name=hash]')).to_have_value(bundle['transaction'])
        expect(wallet.locator('[name=hash]')).not_to_be_editable()
        recovery.set_input_files([])
        expect(wallet.locator('[name=hash]')).to_be_editable()
        page.unroute('https://soroban-testnet.stellar.org/**', refuse_rpc)
        wallet.locator('summary').click()
    atlas.get_by_text('Attach an existing receipt manually').click()
    picker = atlas.locator('.receipt-import')
    writes = []
    def capture_write(request):
        if request.method == 'POST' and request.url.endswith('/certificate'):
            writes.append(request.post_data_json)
    page.on('request', capture_write)
    expected_fields = {
        'issuer': receipt['contract'], 'profile_id': receipt['profile'],
        'certificate_id': receipt['certificate'], 'subject': receipt['source'],
        'nonce_hex': receipt['nonce'], 'transaction_hash': receipt['transactions']['certify']['hash'],
    }
    # Imported JSON stays local. A rejected replacement clears earlier values.
    picker.set_input_files('docs/deployments/v10-testnet.json')
    expect(page.locator('#notice')).to_contain_text('Receipt fields filled locally.')
    for bad, reason in [
        ({**receipt, 'network': 'mainnet'}, 'completed Atlas16 Testnet'),
        ({**receipt, 'stored': {**receipt['stored'], 'metric': 1}}, 'metric or evidence differs'),
        ({**receipt, 'stored': {**receipt['stored'], 'evidence': '0' * 64}}, 'metric or evidence differs'),
        ({**receipt, 'nonce': '0' * 64}, 'consistent issuance fields'),
    ]:
        picker.set_input_files({'name': 'invalid.json', 'mimeType': 'application/json',
                                'buffer': json.dumps(bad).encode()})
        expect(page.locator('#notice')).to_contain_text(reason)
        for name in expected_fields:
            expect(atlas.locator(f'.certificate-reference-form [name={name}]')).to_have_value('')
    picker.set_input_files('docs/deployments/v10-testnet.json')
    expect(page.locator('#notice')).to_contain_text('Receipt fields filled locally.')
    for name, value in expected_fields.items():
        expect(atlas.locator(f'.certificate-reference-form [name={name}]')).to_have_value(value)
    assert writes == []
    atlas.get_by_role('button', name='Save certificate reference').click()
    expect(page.locator('#notice')).to_contain_text('Certificate reference saved.')
    assert writes == [expected_fields]
    page.remove_listener('request', capture_write)
    atlas.get_by_text('Proof and certificate references').click()
    atlas.get_by_role('button', name='Load saved references').click()
    expect(atlas).to_contain_text('Current status unknown')
    if Path('dist/nexus/certification.js').is_file():
        check = atlas.locator('.certificate-check')
        check.locator('summary').click()
        for name, value in {'issuer': receipt['contract'], 'policy': receipt['policy'],
                            'wasm': '0' * 64, 'subject': key.public_key}.items():
            target = check.locator(f'[name={name}]')
            expect(target).to_have_value('')
            target.fill(value)
        check.locator('[name=vector]').set_input_files('tools/verify/fixtures/bls-v10-testnet/vector.json')
        check.locator('button').click()
        expect(check.get_by_role('status')).to_contain_text('independently specified issuer')
        check.locator('[name=subject]').fill(receipt['source'])
        expect(check.get_by_role('status')).to_contain_text('No current verification')
        reads.clear()
        page.route('https://soroban-testnet.stellar.org/**', refuse_rpc)
        with page.expect_request('https://soroban-testnet.stellar.org/**'):
            check.locator('button').click()
        expect(check.get_by_role('status')).to_contain_text('Do not authorize')
        assert reads and set(reads) <= {'getNetwork', 'getLedgerEntries'}
        expect(check.locator('dl')).to_be_hidden()
        page.unroute('https://soroban-testnet.stellar.org/**', refuse_rpc)
        check.locator('summary').click()
    with page.expect_download() as download:
        atlas.get_by_role('button', name='Download certificate reference').click()
    reference = json.loads(download.value.path().read_text())
    assert reference['format'] == 'nexus-certificate-reference-v1'
    assert reference['certificate'] == receipt['certificate']
    assert reference['metric'] == evaluation['minimum_correct']
    # Optional bridge for the public workspace browser regression. Export the
    # actual download from this temporary tenant, with no session material.
    export_dir = os.environ.get('ZYRONIX_REFERENCE_DIR')
    if export_dir:
        destination = Path(export_dir)
        destination.mkdir(parents=True, exist_ok=True)
        download.value.save_as(destination / f'reference-{width}.json')
    model_card = page.locator('#models .resource-card').filter(has_text='Synthetic model')
    model_card.get_by_text('View versions').click()
    expect(model_card.locator('.version-history li')).to_have_count(1)
    model_card.locator('details summary').click()
    model_card.locator('details [name=name]').fill('Revised model')
    model_card.get_by_text('Save next version').click()
    expect(page.locator('#models .resource-card').filter(has_text='Revised model')).to_contain_text('Version 2')
    page.on('dialog', lambda dialog: dialog.accept())
    page.locator('#models .resource-card').filter(has_text='Revised model').get_by_text('Archive model', exact=True).click()
    expect(page.locator('#models .resource-card').filter(has_text='Revised model')).to_contain_text('Archived')
    expect(page.locator('#draft')).to_be_visible()
    expect(page.locator('#drafts article').filter(has_text='ReferenceExact')).to_contain_text('Synthetic model · v1')
    expect(page.locator('#metric-models')).to_have_text('1')
    page.fill('#register [name=title]', 'Atlas <b>reviewer</b>')
    page.fill('[name=runtime]', Keypair.random().public_key)
    page.click('#register button')
    expect(page.locator('#records article h3')).to_have_text('Atlas <b>reviewer</b>')
    expect(page.locator('#notice')).to_be_focused()
    expect(page.locator('#notice')).to_have_text('Agent registered.')
    page.reload()
    expect(page.locator('#records article small')).to_have_text('active · v1')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    editor = Keypair.random().public_key
    page.fill('#grant [name=member]', editor)
    page.click('#grant button')
    member = page.locator('#members li').filter(has_text=editor)
    expect(page.locator('#notice')).to_have_text('Membership saved.')
    expect(member).to_contain_text('viewer')
    member.locator('button').click()
    expect(page.locator('#notice')).to_have_text('Access revoked.')
    expect(member).to_contain_text('Revoked')
    page.fill('#grant [name=member]', editor)
    page.select_option('#grant [name=role]', 'editor')
    page.click('#grant button')
    expect(page.locator('#notice')).to_have_text('Membership saved.')
    expect(member).to_contain_text('editor')
    page.click('#audit summary')
    expect(page.locator('#events')).to_contain_text('membership.revoked')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    stale = page.context.new_page()
    stale.goto(origin + '/studio/agents')
    expect(stale.locator('#records article small')).to_have_text('active · v1')
    stale.click('#records summary')
    stale.fill('#records details [name=name]', 'Outdated change')
    page.click('#records summary')
    page.fill('#records details [name=name]', 'Atlas reviewer')
    page.get_by_text('Save changes').click()
    expect(page.locator('#records article small')).to_have_text('active · v2')
    page.click('#records summary')
    stale.get_by_text('Save changes').click()
    expect(stale.locator('#notice')).to_contain_text('Refresh to load current records')
    expect(stale.locator('#notice')).to_be_focused()
    expect(stale.locator('#records article')).to_have_count(0)
    stale.click('#reload')
    expect(stale.locator('#records article h3')).to_have_text('Atlas reviewer')
    stale.close()
    runtime = Keypair.random().public_key
    page.fill('#records details [name=declared_runtime_account]', runtime)
    page.get_by_text('Rotate key').click()
    expect(page.locator('#records article small')).to_have_text('active · v3')
    expect(page.locator('#records article')).to_contain_text(runtime)
    page.click('#records summary')
    page.fill('#records details [name=owner_account]', editor)
    page.get_by_text('Transfer ownership').click()
    expect(page.locator('#records article small')).to_have_text('active · v4')
    expect(page.locator('#records article')).to_contain_text(editor)
    page.get_by_text('Revoke record', exact=True).click()
    expect(page.locator('#records article small')).to_have_text('revoked · v5')
    page.get_by_text('View history').click()
    expect(page.locator('#records article li')).to_have_count(5)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    screenshot_dir = os.environ.get('STUDIO_SCREENSHOT_DIR')
    if screenshot_dir:
        destination = Path(screenshot_dir)
        destination.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(destination / f'agents-{width}.png'), full_page=True)
    first = page.input_value('#org')
    page.fill('#newOrg input', 'Separate lab')
    page.click('#newOrg button')
    page.wait_for_selector('main:not([inert])')
    expect(page.locator('#records')).to_have_text('Create a project before adding model, benchmark or agent metadata.')
    expect(page.locator('#models .resource-card')).to_have_count(0)
    expect(page.locator('#benchmarks .resource-card')).to_have_count(0)
    expect(page.locator('#records article')).to_have_count(0)
    expect(member).to_have_count(0)
    expect(page.locator('#drafts article')).to_have_count(0)
    expect(page.locator('#project-overview')).to_be_hidden()
    expect(page.locator('#events li')).to_have_count(0)
    expect(page.locator('#grant [name=member]')).to_have_value('')
    page.select_option('#org', first)
    expect(page.locator('#records article small')).to_have_text('revoked · v5')
    page.click('#logout')
    expect(page.locator('#login')).to_be_visible()
    expect(page.locator('#notice')).to_be_focused()
    expect(page.locator('#records article')).to_have_count(0)
    assert not errors, errors
    context.close()


def main():
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        with make_server('127.0.0.1', 0, None, handler_class=LocalHandler) as server:
            origin = f'http://127.0.0.1:{server.server_port}'
            server.set_app(Nexus(Path(tmp) / 'test.db', origin))
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                browser = pw.chromium.launch(
                    executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE') or None
                )
                for width in (390, 1280):
                    exercise(browser, origin, width)
                    print(f'Workspace lifecycle passed at {width}px')
                browser.close()
            finally:
                server.shutdown()
                worker.join()


if __name__ == '__main__':
    main()
