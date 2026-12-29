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
           'draft' AS state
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
