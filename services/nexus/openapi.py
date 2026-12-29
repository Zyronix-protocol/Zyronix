"""OpenAPI description generated from the Nexus route table."""

from .tenants import ID_PATTERN

STRING = {"type": "string"}
INTEGER = {"type": "integer"}
BOOLEAN = {"type": "boolean"}
ACCOUNT = {"type": "string", "pattern": "^G[A-Z2-7]{55}$"}
IDENTIFIER = {"type": "string", "pattern": f"^{ID_PATTERN}$"}
TOKEN = {"type": "string", "pattern": "^[0-9a-f]{64}$"}
ROLE = {"enum": ["owner", "editor", "viewer"]}
NULL = {"type": "null"}

INPUTS = {
    "account": ACCOUNT,
    "vector": {"type": "object", "required": ["curve", "relation", "key", "evaluation"],
               "additionalProperties": False, "properties": {
                   "curve": {"enum": ["bn254", "bls12-381"]},
                   "relation": {"enum": ["bn254-reference-exact-v1", "atlas16-bls12-381-threshold-v1"]},
                   "key": {"type": "object"}, "evaluation": {"type": "object"},
               }},
    "issuer": {"type": "string", "pattern": "^C[A-Z2-7]{55}$"},
    "subject": {"type": "string", "pattern": "^[GC][A-Z2-7]{55}$"},
    "profile_id": TOKEN, "certificate_id": TOKEN, "nonce_hex": TOKEN, "transaction_hash": TOKEN,
    "challenge_id": TOKEN,
    "declared_runtime_account": ACCOUNT,
    "description": {"type": "string", "maxLength": 240},
    "model_id": IDENTIFIER,
    "benchmark_id": IDENTIFIER,
    "model_version": {"type": "integer", "minimum": 1, "maximum": 2**63 - 1},
    "benchmark_version": {"type": "integer", "minimum": 1, "maximum": 2**63 - 1},
    "project_id": IDENTIFIER,
    "model_format": {"const": "bounded-binary-classifier-u8-v1"},
    "relation": {"enum": ["ReferenceExact", "AtlasThreshold"]},
    "row_count": {"enum": [4, 16]},
    "commitment_hex": {"anyOf": [{"type": "string", "pattern": "^[0-9a-f]{64}$"}, NULL]},
    "onchain_contract": {"anyOf": [{"type": "string", "pattern": "^C[A-Z2-7]{55}$"}, NULL]},
    "onchain_profile_id": {"anyOf": [{"type": "string", "pattern": "^[0-9a-f]{64}$"}, NULL]},
    "expected_version": {"type": "integer", "minimum": 1, "maximum": 2**63 - 1},
    "owner_account": ACCOUNT,
    "name": {"type": "string", "minLength": 1, "maxLength": 100},
    "role": {"enum": ["editor", "viewer"]},
    "signature": {"type": "string", "contentEncoding": "base64", "minLength": 88, "maxLength": 88},
}


def fields(**properties):
    return {
        "type": "object", "properties": properties, "required": list(properties),
        "additionalProperties": False,
    }


def ref(name):
    return {"$ref": f"#/components/schemas/{name}"}


def page(name):
    return fields(items={"type": "array", "maxItems": 50, "items": ref(name)},
                  next_cursor={"anyOf": [STRING, NULL]})


def json_response(description, schema):
    return {"description": description, "content": {"application/json": {"schema": schema}}}


MODELS = {
    "Challenge": fields(
        challenge_id=TOKEN, account=ACCOUNT, origin=STRING, network_id=TOKEN,
        expires_at=INTEGER, signing_method={"const": "stellar-sep-53"}, message=STRING,
    ),
    "Session": fields(account=ACCOUNT, expires_at=INTEGER, csrf_token=TOKEN),
    "Organization": fields(id=IDENTIFIER, name=STRING, created_at=INTEGER, role=ROLE),
    "Membership": fields(account=ACCOUNT, role=ROLE, revoked_at={"anyOf": [INTEGER, NULL]}),
    "Project": fields(id=IDENTIFIER, organization_id=IDENTIFIER, name=STRING, created_at=INTEGER),
    "Model": fields(
        id=IDENTIFIER, organization_id=IDENTIFIER, project_id=IDENTIFIER, model_id=IDENTIFIER,
        version=INTEGER, name=STRING, description=STRING, model_format=INPUTS["model_format"],
        commitment_hex={"anyOf": [STRING, NULL]}, onchain_contract={"anyOf": [STRING, NULL]},
        onchain_profile_id={"anyOf": [STRING, NULL]}, changed_by=ACCOUNT, recorded_at=INTEGER,
        archived_at={"anyOf": [INTEGER, NULL]},
    ),
    "Evaluation": fields(
        id=IDENTIFIER, organization_id=IDENTIFIER, project_id=IDENTIFIER,
        model_id=IDENTIFIER, model_version=INTEGER, benchmark_id=IDENTIFIER, benchmark_version=INTEGER,
        model_name=STRING, benchmark_name=STRING, relation=INPUTS["relation"], row_count=INTEGER,
        model_commitment=INPUTS["commitment_hex"], benchmark_commitment=INPUTS["commitment_hex"],
        created_by=ACCOUNT, created_at=INTEGER, state={"enum": ["draft", "proof_recorded", "certificate_referenced"]},
    ),
    "ProofReference": fields(
        organization_id=IDENTIFIER, evaluation_id=IDENTIFIER, proof_id=TOKEN,
        relation=STRING, context_hex=TOKEN, evidence_hex=TOKEN, metric=INTEGER, key_sha256=TOKEN,
        recorded_by=ACCOUNT, recorded_at=INTEGER,
        issuer={"anyOf": [INPUTS["issuer"], NULL]}, profile_id={"anyOf": [TOKEN, NULL]},
        certificate_id={"anyOf": [TOKEN, NULL]}, subject={"anyOf": [INPUTS["subject"], NULL]},
        nonce_hex={"anyOf": [TOKEN, NULL]}, transaction_hash={"anyOf": [TOKEN, NULL]},
        certificate_recorded_by={"anyOf": [ACCOUNT, NULL]}, certificate_recorded_at={"anyOf": [INTEGER, NULL]},
    ),
    "Benchmark": fields(
        id=IDENTIFIER, organization_id=IDENTIFIER, project_id=IDENTIFIER, benchmark_id=IDENTIFIER,
        version=INTEGER, name=STRING, description=STRING, relation=INPUTS["relation"], row_count=INTEGER,
        commitment_hex={"anyOf": [STRING, NULL]}, onchain_contract={"anyOf": [STRING, NULL]},
        onchain_profile_id={"anyOf": [STRING, NULL]}, changed_by=ACCOUNT, recorded_at=INTEGER,
        archived_at={"anyOf": [INTEGER, NULL]},
    ),
    "AuditEvent": fields(
        cursor=INTEGER, actor=ACCOUNT, action=STRING, target={"anyOf": [STRING, NULL]},
        role={"anyOf": [ROLE, NULL]}, recorded_at=INTEGER,
    ),
    "Agent": fields(
        agent_id=IDENTIFIER, organization_id=IDENTIFIER, version=INTEGER, owner_account=ACCOUNT,
        declared_runtime_account=ACCOUNT, name=STRING, description=STRING,
        state={"enum": ["active", "revoked"]}, changed_by=ACCOUNT,
        change={"enum": ["created", "metadata_updated", "key_rotated", "owner_transferred", "revoked"]},
        recorded_at=INTEGER,
    ),
    "Error": fields(error=fields(code=STRING, message=STRING)),
}

RESULTS = {
    "challenge": ref("Challenge"),
    "exchange": ref("Session"),
    "session": ref("Session"),
    "rotate": ref("Session"),
    "logout": fields(logged_out=BOOLEAN),
    "logout_all": fields(logged_out=BOOLEAN),
    "list_orgs": page("Organization"),
    "org": ref("Organization"),
    "new_org": ref("Organization"),
    "members": page("Membership"),
    "set_member": ref("Membership"),
    "revoke_member": fields(account=ACCOUNT, revoked_at=INTEGER),
    "projects": page("Project"),
    "new_project": ref("Project"),
    "project": ref("Project"),
    "list_models": page("Model"), "new_model": ref("Model"), "model": ref("Model"),
    "model_versions": page("Model"), "new_model_version": ref("Model"), "archive_model": ref("Model"),
    "list_evaluations": page("Evaluation"), "new_evaluation": ref("Evaluation"), "evaluation": ref("Evaluation"),
    "proof_references": page("ProofReference"), "record_proof": ref("ProofReference"), "record_certificate": ref("ProofReference"),
    "list_benchmarks": page("Benchmark"), "new_benchmark": ref("Benchmark"), "benchmark": ref("Benchmark"),
    "benchmark_versions": page("Benchmark"), "new_benchmark_version": ref("Benchmark"), "archive_benchmark": ref("Benchmark"),
    "events": page("AuditEvent"),
    "list_agents": page("Agent"),
    "new_agent": ref("Agent"),
    "agent": ref("Agent"),
    "agent_versions": page("Agent"),
    "update_agent": ref("Agent"),
    "rotate_agent": ref("Agent"),
    "transfer_agent": ref("Agent"),
    "revoke_agent": ref("Agent"),
}

ERRORS = {
    400: "Invalid request or Host",
    401: "Missing, stale or rejected credential",
    403: "Invalid origin, CSRF token or organization role",
    404: "Operation or scoped resource unavailable",
    409: "Conflicting state",
    411: "Body length required",
    413: "Request body too large",
    414: "Target too long",
    415: "Unsupported media type",
    429: "Local service capacity reached",
    503: "Database unavailable",
}


def describe(routes, params, cookie):
    paths = {
        "/healthz": {"get": {"responses": {"200": json_response("Process is alive", fields(alive=BOOLEAN))}}},
        "/readyz": {"get": {"responses": {
            "200": json_response("Database is readable", fields(ready=BOOLEAN, network_id=TOKEN)),
            "503": json_response(ERRORS[503], ref("Error")),
        }}},
        "/v1/openapi.json": {"get": {"responses": {"200": json_response("API description", {"type": "object"})}}},
    }
    for route in routes:
        write = route.method != "GET"
        statuses = [400, 403, 404, 414, 503]
        if route.session or route.handler == "exchange":
            statuses.append(401)
        if write:
            statuses.extend([411, 413, 415])
        if route.handler in {
            "set_member", "revoke_member", "update_agent", "rotate_agent", "transfer_agent", "revoke_agent",
            "new_evaluation", "record_proof", "record_certificate", "new_model_version", "archive_model", "new_benchmark_version", "archive_benchmark",
        }:
            statuses.append(409)
        if route.handler in {"challenge", "exchange"}:
            statuses.append(429)
        definitions = {
            "operationId": route.handler,
            "responses": {
                str(route.status): json_response("Success", RESULTS[route.handler]),
                **{str(code): json_response(ERRORS[code], ref("Error")) for code in sorted(statuses)},
            },
            "parameters": [
                {"name": name, "in": "path", "required": True,
                 "schema": {"type": "string", "pattern": f"^{pattern}$"}}
                for name, pattern in params.items() if f"{{{name}}}" in route.path
            ],
        }
        if route.session:
            definitions["security"] = [{"SessionCookie": []}]
        if route.paginated:
            definitions["parameters"].append({
                "name": "after", "in": "query", "schema": {"type": "string", "maxLength": 56},
                "description": "The prior page's next_cursor. Pages contain up to 50 records.",
            })
        if write:
            definitions["parameters"].append({
                "name": "Origin", "in": "header", "required": True,
                "schema": STRING, "description": "Exact deployment origin. Browsers supply this header.",
            })
            definitions["requestBody"] = {
                "required": True,
                "content": {"application/json": {"schema": fields(**{k: INPUTS[k] for k in route.body})}},
            }
            if route.session:
                definitions["parameters"].append({
                    "name": "X-Nexus-CSRF", "in": "header", "required": True, "schema": TOKEN,
                })
        paths.setdefault(route.path, {})[route.method.lower()] = definitions
    return {
        "openapi": "3.1.0",
        "info": {"title": "Zyronix Nexus", "version": "1.0.0",
                 "description": "Local Testnet public key identity and tenant-scoped application resources."},
        "paths": paths,
        "components": {
            "schemas": MODELS,
            "securitySchemes": {"SessionCookie": {"type": "apiKey", "in": "cookie", "name": cookie}},
        },
    }
