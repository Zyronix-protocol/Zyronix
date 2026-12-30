import { Networks, TransactionBuilder, scValToNative } from "@stellar/stellar-sdk";
// Public-only handoff from Nexus. The independent pins are supplied by the verifier.
export const ATLAS_RELATION = "atlas16-bls12-381-threshold-v1";
const fields = ["format", "draft_id", "relation", "model_commitment", "benchmark_commitment",
  "proof_sha256", "key_sha256", "context", "evidence", "metric", "issuer", "profile",
  "certificate", "subject", "nonce", "transaction_hash"];
const hex = (value, length = 64) => typeof value === "string" && value.length === length && /^[0-9a-f]+$/.test(value);
const assert = (condition, message) => { if (!condition) throw new Error(message); };

// Match Nexus's sorted compact ASCII JSON exactly for the supported strict
// vector (ASCII field names, lowercase hexadecimal strings, bounded integers).
export function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value !== null && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

export async function digest(value) {
  const result = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson(value)));
  return Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function inspectReference(ref, vector, pins, inspectPublicProof) {
  assert(ref && typeof ref === "object" && !Array.isArray(ref) &&
    Object.keys(ref).length === fields.length && fields.every(key => Object.hasOwn(ref, key)),
    "Unsupported Nexus certificate reference format.");
  assert(ref.format === "nexus-certificate-reference-v1" && ref.relation === ATLAS_RELATION &&
    hex(ref.draft_id, 32) && Number.isInteger(ref.metric) && ref.metric >= 1 && ref.metric <= 16,
    "Unsupported Nexus reference relation or metric.");
  assert(fields.filter(key => !["format","draft_id","relation","metric","issuer","subject"].includes(key)).every(key => hex(ref[key])),
    "Certificate reference identifiers must be canonical lowercase hex.");
  assert(ref.issuer === pins.issuer && ref.subject === pins.subject && hex(pins.wasm) && hex(pins.policy),
    "Reference does not match the independently specified issuer and subject, or policy pins are invalid.");
  inspectPublicProof(vector, ATLAS_RELATION);
  const e = vector.evaluation;
  assert(e.model_commitment === ref.model_commitment && e.benchmark_commitment === ref.benchmark_commitment &&
    e.context === ref.context && e.evidence === ref.evidence && e.minimum_correct === ref.metric,
    "Public vector statement differs from the recorded reference.");
  const [proofHash,keyHash] = await Promise.all([digest(vector),digest(vector.key)]);
  assert(proofHash === ref.proof_sha256 && keyHash === ref.key_sha256,
    "Public vector or verification-key digest differs from the reference.");
  return ref;
}

// No transaction is submitted. A positive verdict describes the independent
// policy simulation at read time, not a durable authorization or atomic snapshot.
export async function verifyReference(client, reference, vector, pins) {
  await client.assertIssuer(pins.wasm);
  const profile = await client.admission(reference.profile);
  assert(profile && Array.isArray(profile.relation) && profile.relation.length === 1 &&
    profile.relation[0] === "AtlasThreshold" &&
    profile.model_commitment === reference.model_commitment &&
    profile.benchmark_commitment === reference.benchmark_commitment &&
    await digest(profile.key) === reference.key_sha256,
    "Admitted profile, commitments or verification key differ from the public vector.");
  const context = await client.blsContext(reference.profile, pins.subject, reference.nonce);
  assert(context === reference.context, "Contract-derived certificate context differs from the vector.");
  assert(await client.verifyPublic(vector, ATLAS_RELATION) === true, "Native supplied-key pairing rejected the public vector.");
  const cert = await client.blsCertificate(reference.certificate);
  assert(cert && cert.profile === reference.profile && cert.subject === pins.subject &&
    cert.relation === "AtlasThreshold" && cert.metric === reference.metric &&
    cert.evidence === reference.evidence && cert.nonce === reference.nonce,
    "Live certificate differs from the public proof statement or is unavailable.");
  const policy = await client.blsPolicy(pins.policy);
  assert(policy && policy.profile === reference.profile, "Independently selected policy not found or profile differs.");
  const active = await client.profileActive(reference.profile);
  const allowed = await client.blsSatisfies(pins.policy, reference.certificate, pins.subject);
  await client.assertIssuer(pins.wasm);
  return { cert, policy, active, satisfied: allowed === true && active === true &&
    cert.revoked === false && cert.metric >= policy.minimum };
}

const bytesHex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");

// Historical availability is independent of the current policy decision.
// Only direct, single-operation Testnet certifications are supported here.
export function checkIssuance(result, ref, cert, expectedCall) {
  if (result?.status === "NOT_FOUND") return "unavailable";
  assert(result?.status === "SUCCESS" && result.txHash === ref.transaction_hash &&
    result.ledger === cert.issued_at, "Transaction status, hash or issuance ledger differs.");
  const envelope = result.envelopeXdr;
  assert(envelope?.type === "envelopeTypeTx", "Expected a direct certification transaction.");
  const transaction = TransactionBuilder.fromXDR(envelope.toXDR("base64"), Networks.TESTNET);
  assert(bytesHex(transaction.hash()) === ref.transaction_hash, "Testnet transaction envelope hash differs.");
  const operations = envelope.value.tx.operations;
  assert(operations.length === 1 && operations[0].body.type === "invokeHostFunction" &&
    operations[0].body.value.hostFunction.toXDR("base64") === expectedCall.body.value.hostFunction.toXDR("base64"),
    "Transaction does not invoke the expected certification with this proof.");
  const issued = result.returnValue?.type === "scvBytes" && scValToNative(result.returnValue);
  assert(issued instanceof Uint8Array && bytesHex(issued) === ref.certificate,
    "Transaction returned a different certificate.");
  return "matched";
}

export async function readIssuance(client, ref, vector, cert) {
  let result;
  try {
    result = await client.server.getTransaction(ref.transaction_hash);
  } catch {
    return "unavailable";
  }
  const expected = client.blsCertify(ref.profile, ref.subject, ref.nonce, vector, ATLAS_RELATION);
  return checkIssuance(result, ref, cert, expected);
}
