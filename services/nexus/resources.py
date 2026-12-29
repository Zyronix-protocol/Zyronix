"""Tenant-scoped, versioned metadata for supported model and benchmark records.

This module stores no weights, benchmark rows, salts or witnesses. Commitment and
on-chain profile references are labels supplied by an authorized member; Nexus
never treats them as registration, admission, mathematical verification or policy.
"""

import re
import uuid

from stellar_sdk import StrKey

from .auth import ApiError
from .store import audit
from .tenants import ID_PATTERN, name_field, page, require_role

MODEL_FORMAT = "bounded-binary-classifier-u8-v1"
RELATIONS = {"ReferenceExact": 4, "AtlasThreshold": 16}
VERSION_MAX = 2**63 - 1


def description_field(value):
    if (not isinstance(value, str) or len(value) > 240 or value != value.strip()
            or (value and not value.isprintable())):
        raise ApiError(400, "invalid_description", "Use a trimmed printable description of up to 240 characters")
    return value


def commitment_field(value):
    if value is None:
        return None
    if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{64}", value):
        raise ApiError(400, "invalid_commitment", "Commitment must be a 32-byte lowercase hexadecimal scalar")
    return value


def chain_reference(contract, profile):
    if contract is None and profile is None:
        return None, None
    if (not isinstance(contract, str) or not StrKey.is_valid_contract(contract)
            or not isinstance(profile, str) or not re.fullmatch(r"[0-9a-f]{64}", profile)):
        raise ApiError(400, "invalid_chain_reference", "Supply both a valid Soroban contract and 32-byte profile ID, or neither")
    return contract, profile


def expected_version(value):
    if type(value) is not int or not 1 <= value <= VERSION_MAX:
        raise ApiError(400, "invalid_version", "A positive integer expected_version is required")
    return value


def current(db, org, resource_id, kind):
    table = "model" if kind == "model" else "benchmark"
    head = f"{table}_heads"
    version = f"{table}_versions"
    row = db.execute(
        f"SELECT h.id, v.*, h.project_id, h.archived_at FROM {head} h JOIN {version} v"
        f" ON v.organization_id=h.organization_id AND v.{table}_id=h.id AND v.version=h.current_version"
        " WHERE h.organization_id=? AND h.id=?", (org, resource_id),
    ).fetchone()
    if row is None:
        raise ApiError(404, f"{kind}_not_found", f"{kind.capitalize()} record is unavailable")
    return dict(row)


def list_records(db, org, actor, after, kind):
    require_role(db, org, actor)
    table = "model" if kind == "model" else "benchmark"
    head, version, ident = f"{table}_heads", f"{table}_versions", f"{table}_id"
    return page(
        db, f"SELECT h.id, v.*, h.project_id, h.archived_at FROM {head} h JOIN {version} v"
        f" ON v.organization_id=h.organization_id AND v.{ident}=h.id AND v.version=h.current_version"
        " WHERE h.organization_id=? AND h.id>? ORDER BY h.id LIMIT ?",
        (org,), after, "id", ID_PATTERN,
    )


def versions(db, org, actor, resource_id, after, kind):
    require_role(db, org, actor)
    current(db, org, resource_id, kind)
    table = "model" if kind == "model" else "benchmark"
    ident = f"{table}_id"
    return page(
        db, f"SELECT * FROM {table}_versions WHERE organization_id=? AND {ident}=? AND version>?"
        " ORDER BY version LIMIT ?", (org, resource_id), after, "version", r"[0-9]{1,19}", numeric=True,
    )


def project_access(db, org, actor, project_id, write=False):
    require_role(db, org, actor, ("owner", "editor") if write else ())
    if not isinstance(project_id, str) or not re.fullmatch(ID_PATTERN, project_id):
        raise ApiError(400, "invalid_project", "A project ID from this organization is required")
    row = db.execute("SELECT 1 FROM projects WHERE organization_id=? AND id=?", (org, project_id)).fetchone()
    if row is None:
        raise ApiError(404, "project_not_found", "Project is unavailable")


def common_fields(name, description, commitment, contract, profile):
    contract, profile = chain_reference(contract, profile)
    return name_field(name), description_field(description), commitment_field(commitment), contract, profile


def create_model(db, now, org, actor, project_id, name, description, model_format,
                 commitment, contract, profile):
    project_access(db, org, actor, project_id, write=True)
    if model_format != MODEL_FORMAT:
        raise ApiError(400, "unsupported_model_format", "Only the bounded two-feature unsigned-byte binary classifier is supported")
    name, description, commitment, contract, profile = common_fields(name, description, commitment, contract, profile)
    ident = uuid.uuid4().hex
    db.execute("INSERT INTO model_heads VALUES (?, ?, ?, 1, NULL)", (org, ident, project_id))
    row = (org, ident, 1, name, description, model_format, commitment, contract, profile, actor, now)
    db.execute("INSERT INTO model_versions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", row)
    audit(db, now, actor, "model.created", org=org, target=ident)
    return current(db, org, ident, "model")


def model(db, org, actor, model_id):
    require_role(db, org, actor)
    return current(db, org, model_id, "model")


def models(db, org, actor, after):
    return list_records(db, org, actor, after, "model")


def model_versions(db, org, actor, model_id, after):
    return versions(db, org, actor, model_id, after, "model")


def append_version(db, now, org, actor, resource_id, version, values, kind):
    table, ident = ("model", "model_id") if kind == "model" else ("benchmark", "benchmark_id")
    require_role(db, org, actor, ("owner", "editor"))
    prior = current(db, org, resource_id, kind)
    if prior["archived_at"] is not None:
        raise ApiError(409, f"{kind}_archived", "Archived records cannot receive new versions")
    version = expected_version(version)
    if prior["version"] != version:
        raise ApiError(409, f"{kind}_version_conflict", "Record changed. Refresh and retry from the current version")
    if version == VERSION_MAX:
        raise ApiError(409, f"{kind}_version_exhausted", "Record reached its version limit")
    updated = db.execute(
        f"UPDATE {table}_heads SET current_version=? WHERE organization_id=? AND id=? AND current_version=? AND archived_at IS NULL",
        (version + 1, org, resource_id, version),
    )
    if updated.rowcount != 1:
        raise ApiError(409, f"{kind}_version_conflict", "Record changed. Refresh and retry from the current version")
    row = (org, resource_id, version + 1, *values, actor, now)
    columns = 11 if kind == "model" else 12
    db.execute(f"INSERT INTO {table}_versions VALUES ({','.join('?' for _ in range(columns))})", row)
    audit(db, now, actor, f"{kind}.version_created", org=org, target=resource_id)
    return current(db, org, resource_id, kind)


def new_model_version(db, now, org, actor, model_id, expected, name, description,
                      model_format, commitment, contract, profile):
    if model_format != MODEL_FORMAT:
        raise ApiError(400, "unsupported_model_format", "Only the bounded two-feature unsigned-byte binary classifier is supported")
    name, description, commitment, contract, profile = common_fields(name, description, commitment, contract, profile)
    values = (name, description, model_format, commitment, contract, profile)
    return append_version(db, now, org, actor, model_id, expected, values, "model")


def archive(db, now, org, actor, resource_id, kind):
    require_role(db, org, actor, ("owner", "editor"))
    record = current(db, org, resource_id, kind)
    if record["archived_at"] is not None:
        raise ApiError(409, f"{kind}_archived", "Record is already archived")
    table = "model" if kind == "model" else "benchmark"
    db.execute(f"UPDATE {table}_heads SET archived_at=? WHERE organization_id=? AND id=? AND archived_at IS NULL",
               (now, org, resource_id))
    audit(db, now, actor, f"{kind}.archived", org=org, target=resource_id)
    return current(db, org, resource_id, kind)


def archive_model(db, now, org, actor, model_id):
    return archive(db, now, org, actor, model_id, "model")


def create_benchmark(db, now, org, actor, project_id, name, description, relation,
                     row_count, commitment, contract, profile):
    project_access(db, org, actor, project_id, write=True)
    if relation not in RELATIONS or type(row_count) is not int or RELATIONS.get(relation) != row_count:
        raise ApiError(400, "unsupported_benchmark_relation", "ReferenceExact requires four rows; AtlasThreshold requires sixteen")
    name, description, commitment, contract, profile = common_fields(name, description, commitment, contract, profile)
    ident = uuid.uuid4().hex
    db.execute("INSERT INTO benchmark_heads VALUES (?, ?, ?, 1, NULL)", (org, ident, project_id))
    row = (org, ident, 1, name, description, relation, row_count, commitment, contract, profile, actor, now)
    db.execute("INSERT INTO benchmark_versions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", row)
    audit(db, now, actor, "benchmark.created", org=org, target=ident)
    return current(db, org, ident, "benchmark")


def benchmark(db, org, actor, benchmark_id):
    require_role(db, org, actor)
    return current(db, org, benchmark_id, "benchmark")


def benchmarks(db, org, actor, after):
    return list_records(db, org, actor, after, "benchmark")


def benchmark_versions(db, org, actor, benchmark_id, after):
    return versions(db, org, actor, benchmark_id, after, "benchmark")


def new_benchmark_version(db, now, org, actor, benchmark_id, expected, name, description,
                          relation, row_count, commitment, contract, profile):
    if relation not in RELATIONS or type(row_count) is not int or RELATIONS.get(relation) != row_count:
        raise ApiError(400, "unsupported_benchmark_relation", "ReferenceExact requires four rows; AtlasThreshold requires sixteen")
    name, description, commitment, contract, profile = common_fields(name, description, commitment, contract, profile)
    values = (name, description, relation, row_count, commitment, contract, profile)
    return append_version(db, now, org, actor, benchmark_id, expected, values, "benchmark")


def archive_benchmark(db, now, org, actor, benchmark_id):
    return archive(db, now, org, actor, benchmark_id, "benchmark")


# Resolve display fields from the exact versions selected at creation, even
# after a new version is published or the resource is archived.
EVALUATION_SELECT = """
    SELECT e.*, m.name AS model_name, b.name AS benchmark_name, b.relation, b.row_count,
           m.commitment_hex AS model_commitment, b.commitment_hex AS benchmark_commitment,
           CASE
             WHEN EXISTS (SELECT 1 FROM evaluation_certificates c WHERE c.organization_id=e.organization_id AND c.evaluation_id=e.id)
               THEN 'certificate_referenced'
             WHEN EXISTS (SELECT 1 FROM evaluation_proofs p WHERE p.organization_id=e.organization_id AND p.evaluation_id=e.id)
               THEN 'proof_recorded'
             ELSE 'draft'
           END AS state
    FROM evaluations e
    JOIN model_versions m ON m.organization_id=e.organization_id
        AND m.model_id=e.model_id AND m.version=e.model_version
    JOIN benchmark_versions b ON b.organization_id=e.organization_id
        AND b.benchmark_id=e.benchmark_id AND b.version=e.benchmark_version
    WHERE e.organization_id=?
"""


def evaluations(db, org, actor, after):
    require_role(db, org, actor)
    return page(db, EVALUATION_SELECT + " AND e.id>? ORDER BY e.id LIMIT ?",
                (org,), after, "id", ID_PATTERN)


def create_evaluation(db, now, org, actor, project_id, model_id, model_version,
                      benchmark_id, benchmark_version):
    project_access(db, org, actor, project_id, write=True)
    for kind, ident, version in (("model", model_id, model_version),
                                 ("benchmark", benchmark_id, benchmark_version)):
        if not isinstance(ident, str) or not re.fullmatch(ID_PATTERN, ident):
            raise ApiError(400, "invalid_resource", "Choose a valid resource ID")
        record = current(db, org, ident, kind)
        if record["project_id"] != project_id:
            raise ApiError(404, "resource_unavailable", "Resource unavailable in this project")
        if record["version"] != expected_version(version) or record["archived_at"] is not None:
            raise ApiError(409, "evaluation_inputs_changed", "Choose active, current versions and retry")

    ident = uuid.uuid4().hex
    result = db.execute(
        "INSERT INTO evaluations (organization_id, project_id, id, model_id, model_version,"
        " benchmark_id, benchmark_version, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
        " ON CONFLICT (organization_id, project_id, model_id, model_version, benchmark_id, benchmark_version)"
        " DO NOTHING",
        (org, project_id, ident, model_id, model_version, benchmark_id, benchmark_version, actor, now),
    )
    if not result.rowcount:
        raise ApiError(409, "duplicate_evaluation", "This version pair already has an evaluation")
    audit(db, now, actor, "evaluation.created", org=org, target=ident)
    return dict(db.execute(EVALUATION_SELECT + " AND e.id=?", (org, ident)).fetchone())


# Evidence references are durable application metadata. Neither a structural
# proof inspection nor a referenced certificate establishes mathematical validity,
# key admission, issuance, revocation status or authorization.
def evaluation(db, org, actor, evaluation_id, write=False):
    require_role(db, org, actor, ("owner", "editor") if write else ())
    row = db.execute(EVALUATION_SELECT + " AND e.id=?", (org, evaluation_id)).fetchone()
    if row is None:
        raise ApiError(404, "evaluation_not_found", "Evaluation is unavailable")
    return dict(row)


PROOF_SELECT = """
    SELECT p.*, c.issuer, c.profile_id, c.certificate_id, c.subject, c.nonce_hex,
           c.transaction_hash, c.recorded_by AS certificate_recorded_by,
           c.recorded_at AS certificate_recorded_at
    FROM evaluation_proofs p LEFT JOIN evaluation_certificates c
      ON c.organization_id=p.organization_id AND c.evaluation_id=p.evaluation_id AND c.proof_id=p.proof_id
    WHERE p.organization_id=? AND p.evaluation_id=?
"""


def proof_references(db, org, actor, evaluation_id, after):
    evaluation(db, org, actor, evaluation_id)
    return page(db, PROOF_SELECT + " AND p.proof_id>? ORDER BY p.proof_id LIMIT ?",
                (org, evaluation_id), after, "proof_id", r"[0-9a-f]{64}")


def proof_reference(db, org, evaluation_id, proof_id):
    row = db.execute(PROOF_SELECT + " AND p.proof_id=?", (org, evaluation_id, proof_id)).fetchone()
    if row is None:
        raise ApiError(404, "proof_not_found", "Proof reference is unavailable")
    return dict(row)


def public_digest(value):
    import hashlib
    import json
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"),
                                     ensure_ascii=True).encode("ascii")).hexdigest()


def record_proof(db, now, org, actor, evaluation_id, vector):
    draft = evaluation(db, org, actor, evaluation_id, write=True)
    expected = {"ReferenceExact": "bn254-reference-exact-v1",
                "AtlasThreshold": "atlas16-bls12-381-threshold-v1"}[draft["relation"]]
    # Use the maintained strict SDK decoder; only the public vector is accepted.
    from zyronix.artifacts import inspect_public_proof
    try:
        checked = inspect_public_proof(vector, expected)
    except (ValueError, TypeError, KeyError):
        raise ApiError(400, "invalid_public_vector", "Public vector does not match the supported evaluation relation or encoding") from None
    model, benchmark, context, metric, evidence = checked["publicInputs"]
    if (draft["model_commitment"], draft["benchmark_commitment"]) != (model, benchmark):
        raise ApiError(409, "commitments_differ", "Public vector commitments must match both selected versions")
    proof_id = public_digest(vector)
    result = db.execute(
        "INSERT INTO evaluation_proofs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        " ON CONFLICT (organization_id, evaluation_id, proof_id) DO NOTHING",
        (org, evaluation_id, proof_id, expected, context, evidence, int(metric, 16),
         public_digest(vector["key"]), actor, now),
    )
    if not result.rowcount:
        raise ApiError(409, "duplicate_proof_reference", "This public proof vector is already recorded")
    audit(db, now, actor, "evaluation.proof_recorded", org=org, target=evaluation_id)
    return proof_reference(db, org, evaluation_id, proof_id)


def record_certificate(db, now, org, actor, evaluation_id, proof_id, issuer, profile_id,
                       certificate_id, subject, nonce_hex, transaction_hash):
    draft = evaluation(db, org, actor, evaluation_id, write=True)
    proof = proof_reference(db, org, evaluation_id, proof_id)
    # Only Core V2 Atlas16 references have the matching BLS live-check workflow.
    if proof["relation"] != "atlas16-bls12-381-threshold-v1":
        raise ApiError(400, "unsupported_certificate_reference", "Certificate references currently support Core V2 Atlas16")
    if (not isinstance(issuer, str) or not StrKey.is_valid_contract(issuer)
            or not isinstance(subject, str)
            or not (StrKey.is_valid_ed25519_public_key(subject) or StrKey.is_valid_contract(subject))
            or any(not isinstance(v, str) or not re.fullmatch(r"[0-9a-f]{64}", v)
                   for v in (profile_id, certificate_id, nonce_hex, transaction_hash))):
        raise ApiError(400, "invalid_certificate_reference", "Supply canonical Testnet issuer, subject and 32-byte identifiers")
    pins = db.execute("""
        SELECT m.onchain_contract, m.onchain_profile_id, b.onchain_contract, b.onchain_profile_id
        FROM evaluations e
        JOIN model_versions m ON m.organization_id=e.organization_id AND m.model_id=e.model_id AND m.version=e.model_version
        JOIN benchmark_versions b ON b.organization_id=e.organization_id AND b.benchmark_id=e.benchmark_id AND b.version=e.benchmark_version
        WHERE e.organization_id=? AND e.id=?
    """, (org, draft["id"])).fetchone()
    if any(contract is not None and (contract, profile) != (issuer, profile_id)
           for contract, profile in ((pins[0], pins[1]), (pins[2], pins[3]))):
        raise ApiError(409, "profile_reference_conflict", "Certificate reference conflicts with the selected version's profile reference")
    result = db.execute(
        "INSERT INTO evaluation_certificates VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        " ON CONFLICT DO NOTHING",
        (org, evaluation_id, proof_id, issuer, profile_id, certificate_id, subject, nonce_hex,
         transaction_hash, actor, now),
    )
    if not result.rowcount:
        raise ApiError(409, "duplicate_certificate_reference", "This proof or certificate already has a reference")
    audit(db, now, actor, "evaluation.certificate_referenced", org=org, target=evaluation_id)
    return proof_reference(db, org, evaluation_id, proof_id)
