import { getNetworkDetails, requestAccess, signTransaction } from "@stellar/freighter-api";
import { Networks, rpc, StrKey } from "@stellar/stellar-sdk";
import { BlsClient } from "../../../sdk/typescript/src/bls.js";
import { buildOperation, hex, requiresRestoration } from "../../../sdk/typescript/src/index.js";
import { inspectPublicProof } from "../../../sdk/typescript/src/artifacts.js";
import { confirmWalletSignature, certificateFromResult } from "../../../apps/website/studio-client.js";
import { ATLAS_RELATION, digest, checkIssuance } from "../../../apps/website/evaluation-evidence.mjs";

function check(ok, message) {
  if (!ok) throw Error(message);
}

export async function account() {
  const net = await getNetworkDetails();
  check(!net.error && net.networkPassphrase === Networks.TESTNET, "Open Freighter and select Stellar Testnet.");
  const access = await requestAccess();
  check(!access.error && StrKey.isValidEd25519PublicKey(access.address), "Connect a Freighter account to continue.");
  return access.address;
}

export function binding({issuer, wasm, profile, nonce}, subject) {
  check(StrKey.isValidContract(issuer) && StrKey.isValidEd25519PublicKey(subject), "Check the issuer and subject addresses.");
  check([profile, wasm, nonce].every(v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v)),
    "Enter the independently trusted WASM hash, profile and proof nonce as 64 lowercase hex characters each.");
  return {issuer, wasm, profile, nonce, subject};
}

export async function validateVector(vector, proof, draft) {
  inspectPublicProof(vector, ATLAS_RELATION);
  const e = vector.evaluation;
  check(proof.relation === ATLAS_RELATION && proof.evaluation_id === draft.id &&
    draft.relation === "AtlasThreshold" && draft.row_count === 16 &&
    e.model_commitment === draft.model_commitment && e.benchmark_commitment === draft.benchmark_commitment &&
    e.context === proof.context_hex && e.minimum_correct === proof.metric && e.evidence === proof.evidence_hex &&
    await digest(vector) === proof.proof_id && await digest(vector.key) === proof.key_sha256,
    "Choose the original public Atlas16 vector for this evaluation and proof digest.");
}

export async function profileContext(client, pins, draft, keyHash) {
  await client.assertIssuer(pins.wasm);
  const record = await client.admission(pins.profile);
  check(record && Array.isArray(record.relation) && record.relation.length === 1 &&
    record.relation[0] === "AtlasThreshold" && record.model_commitment === draft.model_commitment &&
    record.benchmark_commitment === draft.benchmark_commitment &&
    (!keyHash || await digest(record.key) === keyHash), "The admitted profile differs from this evaluation or key.");
  check(await client.profileActive(pins.profile) === true, "This Testnet profile is inactive.");
  return client.blsContext(pins.profile, pins.subject, pins.nonce);
}

export async function context(pins, draft) {
  return profileContext(new BlsClient(pins.issuer, pins.subject), pins, draft);
}

export async function prepare(pins, draft, proof, vector, client = new BlsClient(pins.issuer, pins.subject)) {
  await validateVector(vector, proof, draft);
  const ctx = await profileContext(client, pins, draft, proof.key_sha256);
  check(ctx === vector.evaluation.context, "The proof context differs. Check the wallet, nonce, issuer and profile.");
  const op = client.blsCertify(pins.profile, pins.subject, pins.nonce, vector, ATLAS_RELATION);
  const draftTx = buildOperation(await client.server.getAccount(pins.subject), op, Networks.TESTNET);
  const sim = await client.server.simulateTransaction(draftTx);
  check(!rpc.Api.isSimulationError(sim), "Certification simulation failed. Check the proof, profile and whether this nonce has already been used.");
  check(!requiresRestoration(sim) && sim.result && sim.result.auth.length === 1 && sim.result.auth.every(a =>
    a.credentials.type === "sorobanCredentialsSourceAccount" &&
    a.rootInvocation.subInvocations.length === 0 &&
    a.rootInvocation.function.type === "sorobanAuthorizedFunctionTypeContractFn" &&
    a.rootInvocation.function.value.toXDR("base64") === op.body.value.hostFunction.value.toXDR("base64")),
    "The simulation requires restoration or unexpected authorizations.");
  const expected = certificateFromResult({returnValue: sim.result.retval});
  check(expected, "Simulation did not return a certificate.");
  const tx = rpc.assembleTransaction(draftTx, sim).build();
  const fee = Number(tx.fee);
  check(Number.isSafeInteger(fee) && fee > 0 && fee <= 10000000, "Maximum Testnet fee exceeds the 1 XLM limit.");
  return {client, pins, vector, op, tx, expected, fee};
}

export async function submit(review, guard, remember, wallet = {account, signTransaction}) {
  const {client, pins, tx} = review;
  async function recheck() {
    check(await wallet.account() === pins.subject, "Freighter account changed. Prepare a new review.");
    await client.assertIssuer(pins.wasm);
    await guard();
    check(Number(tx.timeBounds?.maxTime) > Date.now()/1000, "The transaction expired. Prepare a new review.");
  }
  await recheck();
  const reply = await wallet.signTransaction(tx.toXDR(), {networkPassphrase:Networks.TESTNET, address:pins.subject});
  check(!reply.error && reply.signerAddress === pins.subject, "Freighter declined or changed the signer. Nothing submitted.");
  const signed = confirmWalletSignature(tx, reply.signedTxXdr, pins.subject);
  await recheck();
  const hash = hex(signed.hash());
  remember(hash);
  const sent = await client.server.sendTransaction(signed);
  check(sent.hash === hash && ["PENDING","DUPLICATE"].includes(sent.status),
    "Submission was not acknowledged. Check the transaction hash before retrying.");
  return confirm(pins, review.vector, hash, client, review.expected);
}

export async function confirm(pins, vector, hash, client = new BlsClient(pins.issuer, pins.subject), expected) {
  check(/^[a-f0-9]{64}$/.test(hash), "Enter a valid Testnet transaction hash.");
  await client.assertIssuer(pins.wasm);
  const result = await client.server.pollTransaction(hash, {attempts:18});
  check(result.status !== "FAILED", "Stellar rejected this transaction. Inspect it before preparing another.");
  check(result.status === "SUCCESS", "Confirmation pending. Check again using the same hash.");
  const id = certificateFromResult(result);
  check(id && (!expected || id === expected), "Unexpected certificate returned by Testnet.");
  const cert = await client.blsCertificate(id);
  const e = vector.evaluation;
  check(cert && cert.subject === pins.subject && cert.profile === pins.profile && cert.nonce === pins.nonce &&
    cert.metric === e.minimum_correct && cert.evidence === e.evidence && cert.relation === "AtlasThreshold" &&
    cert.issued_at > 0 && await client.blsContext(pins.profile,pins.subject,pins.nonce) === e.context,
    "The certificate or proof context does not match this evaluation.");
  const op = client.blsCertify(pins.profile,pins.subject,pins.nonce,vector,ATLAS_RELATION);
  check(checkIssuance(result,{transaction_hash:hash,certificate:id},cert,op) === "matched", "Issuance could not be verified.");
  await client.assertIssuer(pins.wasm);
  return {ledger:cert.issued_at, revoked:cert.revoked, fields:{issuer:pins.issuer, profile_id:pins.profile,
    subject:pins.subject, nonce_hex:pins.nonce, certificate_id:id, transaction_hash:hash}};
}
