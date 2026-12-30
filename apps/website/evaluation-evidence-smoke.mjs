import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { ATLAS_RELATION, digest } from "./evaluation-evidence.mjs";
const origin = new URL(process.env.ZYRONIX_REVIEW_URL || "http://127.0.0.1:3014");
assert.ok(["127.0.0.1","localhost","[::1]"].includes(origin.hostname));
const vector = JSON.parse(readFileSync("tools/verify/fixtures/bls-v10-testnet/vector.json"));
const r = JSON.parse(readFileSync("docs/deployments/v10-testnet.json"));
const e = vector.evaluation;
const fixture = {format:"nexus-certificate-reference-v1",draft_id:"1".repeat(32),relation:ATLAS_RELATION,
  model_commitment:e.model_commitment,benchmark_commitment:e.benchmark_commitment,context:e.context,
  evidence:e.evidence,metric:e.minimum_correct,proof_sha256:await digest(vector),key_sha256:await digest(vector.key),
  issuer:r.contract,subject:r.source,profile:r.profile,certificate:r.certificate,nonce:r.nonce,transaction_hash:r.transactions.certify.hash};
const browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined});
try {
  for (const width of [390,1280]) {
    const refs = process.env.ZYRONIX_REFERENCE_DIR
      ? JSON.parse(readFileSync(process.env.ZYRONIX_REFERENCE_DIR + "/reference-" + width + ".json"))
      : fixture;
    assert.equal(refs.certificate, r.certificate);
    assert.equal(refs.proof_sha256, fixture.proof_sha256);
    const page=await browser.newPage({viewport:{width,height:900}});
    const errors=[];page.on("pageerror",error=>errors.push(error.message));
    let rpcRequests=0;
    page.on("request", request=>{if(new URL(request.url()).hostname==="soroban-testnet.stellar.org") rpcRequests++;});
    await page.goto(new URL("/#core-v2",origin).href);
    const form=page.locator("#bls-reference-form");
    const putReference=async reference=>form.locator("[name=reference]").setInputFiles({
      name:"reference.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(reference)),
    });
    const fill=async()=>{
      for(const [name,value] of Object.entries({issuer:r.contract,wasm:r.wasm_sha256,subject:r.source,policy:r.policy,source:r.source})) {
        await form.locator("[name="+name+"]").fill(value);
      }
    };
    await form.locator("[name=vector]").setInputFiles("tools/verify/fixtures/bls-v10-testnet/vector.json");
    await putReference({...refs,proof_sha256:"0".repeat(64)});
    await fill();
    await form.getByRole("button",{name:"Check live Testnet policy"}).click();
    await page.locator("#bls-reference-status").getByText(/digest differs/).waitFor();
    assert.equal(rpcRequests,0);
    assert.equal(await page.locator("#bls-reference-facts").isHidden(),true);
    await putReference(refs);
    const rpc = "https://soroban-testnet.stellar.org/**";
    await page.route(rpc, route => route.abort());
    await form.locator("button").click();
    await page.locator("#bls-reference-status").getByText(/Could not complete the live Testnet/).waitFor();
    assert.equal(await page.locator("#bls-reference-facts").isHidden(),true);
    await page.unroute(rpc);
    // Opt-in real readback: historical synthetic certificate must be denied.
    if(process.env.ZYRONIX_LIVE_REFERENCE==="1"){
      await putReference(refs);
      await form.getByRole("button",{name:"Check live Testnet policy"}).click();
      const status = page.locator("#bls-reference-status");
      await page.locator("#bls-reference-status[data-tone=bad], #bls-reference-status[data-tone=good]").waitFor({timeout:90000});
      assert.match(await status.innerText(), /Policy denied/);
      assert.match(await page.locator("#bls-reference-facts").innerText(),/Revoked\s+Yes/);
      assert.match(await page.locator("#bls-reference-facts").innerText(),/Native pairing\s+Accepted/);
      assert.match(await page.locator("#bls-reference-facts").innerText(),/Matched proof and certificate/);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      await form.locator("[name=policy]").fill("0".repeat(64));
      assert.equal(await page.locator("#bls-reference-facts").isHidden(),true);
    }
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
    assert.equal(overflow,false);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log("Evaluation reference browser checks passed at",width,"px");
  }
} finally { await browser.close(); }
