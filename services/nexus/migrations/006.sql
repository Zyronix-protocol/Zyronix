CREATE TABLE evaluation_proofs (
    organization_id TEXT NOT NULL,
    evaluation_id TEXT NOT NULL,
    proof_id TEXT NOT NULL CHECK (length(proof_id) = 64),
    relation TEXT NOT NULL CHECK (relation IN ('bn254-reference-exact-v1', 'atlas16-bls12-381-threshold-v1')),
    context_hex TEXT NOT NULL,
    evidence_hex TEXT NOT NULL,
    metric INTEGER NOT NULL CHECK (metric BETWEEN 0 AND 16),
    key_sha256 TEXT NOT NULL,
    recorded_by TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    PRIMARY KEY (organization_id, evaluation_id, proof_id),
    FOREIGN KEY (organization_id, evaluation_id) REFERENCES evaluations(organization_id, id)
);
CREATE TABLE evaluation_certificates (
    organization_id TEXT NOT NULL,
    evaluation_id TEXT NOT NULL,
    proof_id TEXT NOT NULL,
    issuer TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    certificate_id TEXT NOT NULL,
    subject TEXT NOT NULL,
    nonce_hex TEXT NOT NULL,
    transaction_hash TEXT NOT NULL,
    recorded_by TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    PRIMARY KEY (organization_id, evaluation_id, proof_id),
    UNIQUE (organization_id, issuer, certificate_id),
    FOREIGN KEY (organization_id, evaluation_id, proof_id)
        REFERENCES evaluation_proofs(organization_id, evaluation_id, proof_id)
);
