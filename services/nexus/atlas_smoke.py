"""Real Atlas16 WASM proving and Nexus persistence with isolated wallet and RPC inputs."""
import json
import os
import secrets
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from wsgiref.simple_server import make_server

from playwright.sync_api import expect, sync_playwright

from services.nexus.api import LocalHandler, Nexus
from services.nexus.studio_smoke import exercise


def prove_in_browser(page, atlas, origin, address, data):
    # No live admission or signer is needed. Only replace the account and
    # context reads. Keep the real prover, vector validation and API.
    assert page.viewport_size["width"] == 1280
    module = Path("dist/nexus/certification.js").read_text()
    page.route(origin + "/studio/real.js", lambda r: r.fulfill(body=module, content_type="text/javascript"))
    page.route(origin + "/studio/certification.js", lambda r: r.fulfill(
        body=f"""export * from './real.js';
        export async function account() {{ return {json.dumps(address)}; }}
        export async function context() {{ return {json.dumps(data['context'])}; }}""",
        content_type="text/javascript"))
    receipt = json.loads(Path("docs/deployments/v10-testnet.json").read_text())
    panel = atlas.locator(".wallet-panel").first
    panel.locator("summary").click()
    for name, field in [("issuer", "contract"), ("wasm", "wasm_sha256"), ("profile", "profile")]:
        panel.locator(f'[name={name}]').fill(receipt[field])
    panel.get_by_text("Connect and derive context").click()
    local = panel.locator(".atlas-local")
    expect(local).to_be_visible()
    requests = []
    page.on("request", lambda r: requests.append((r.method, r.url, r.post_data_buffer)))
    def start(key):
        local.locator('[name=key]').set_input_files(key)
        local.locator('[name=witness]').set_input_files(data["witness"])
        local.locator('[name=minimum]').fill("12")
        local.locator('[type=submit]').click()
    start(data["key"])
    local.locator(".cancel").click()
    expect(local.locator('[name=witness]')).to_have_value("")
    start(data["witness"])
    expect(local.locator('[role=status]')).to_contain_text("Invalid Atlas16 proving key", timeout=30000)
    start(data["key"])
    expect(local.locator('[role=status]')).to_contain_text("Verified locally", timeout=300000)
    assert all(method == "GET" and url.startswith(origin + "/studio/") for method, url, _ in requests)
    with page.expect_download() as download:
        local.locator(".vector").click()
    path = download.value.path()
    vector = json.loads(path.read_text())
    assert vector["key"] == data["vk"]
    assert vector["evaluation"]["context"] == data["context"]
    assert vector["evaluation"]["minimum_correct"] == 12
    subprocess.run([sys.executable, "experiments/bls12-381/verify.py", path, vector["relation"]], check=True)
    local.locator(".save").click()
    expect(local.get_by_text("Connect and simulate")).to_be_visible()
    expect(page.locator('#metric-proofs')).to_have_text('1')
    expect(atlas.locator('.evaluation-status')).to_contain_text('Public proof reference recorded')
    writes = [(url, json.loads(body)) for method, url, body in requests if method == "POST"]
    assert len(writes) == 1 and writes[0][0].endswith("/proofs") and writes[0][1] == {"vector": vector}
    assert local.locator('[name=nonce]').input_value()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    print("Atlas16 WASM proof verified independently and saved with certification ready.")


def main():
    prover = Path("experiments/bls12-381/target/release/zyronix-bls-prover").resolve()
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        key = Path(tmp) / "key.secret"
        witness = Path(tmp) / "witness.secret"
        witness.write_text(json.dumps({
            "weights": [1, 2], "bias": 1, "threshold": 15,
            "rows": [{"features": [i, i], "label": i >= 5} for i in range(16)],
            "model_salt": "00" + secrets.token_hex(31), "benchmark_salt": "00" + secrets.token_hex(31),
        }))
        data = {"key": key, "witness": witness, "context": "00" + secrets.token_hex(31),
                "vk": json.loads(subprocess.check_output([prover, "setup", key])),
                "commitments": json.loads(subprocess.check_output([prover, "commitments", witness]))}
        with make_server("127.0.0.1", 0, None, handler_class=LocalHandler) as server:
            origin = f"http://127.0.0.1:{server.server_port}"
            server.set_app(Nexus(Path(tmp) / "test.db", origin))
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                with pw.chromium.launch(executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE") or None) as browser:
                    exercise(browser, origin, 1280, data)
            finally:
                server.shutdown()
                worker.join()


if __name__ == "__main__":
    main()
