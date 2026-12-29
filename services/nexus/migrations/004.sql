CREATE TABLE model_heads (
    organization_id TEXT NOT NULL,
    id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    current_version INTEGER NOT NULL CHECK (current_version > 0),
    archived_at INTEGER,
    PRIMARY KEY (organization_id, id),
    FOREIGN KEY (organization_id, project_id) REFERENCES projects(organization_id, id),
    FOREIGN KEY (organization_id, id, current_version)
        REFERENCES model_versions(organization_id, model_id, version) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX model_project_heads ON model_heads(organization_id, project_id, id);
CREATE TABLE model_versions (
    organization_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    model_format TEXT NOT NULL CHECK (model_format = 'bounded-binary-classifier-u8-v1'),
    commitment_hex TEXT,
    onchain_contract TEXT,
    onchain_profile_id TEXT,
    changed_by TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    PRIMARY KEY (organization_id, model_id, version),
    FOREIGN KEY (organization_id, model_id) REFERENCES model_heads(organization_id, id),
    CHECK ((onchain_contract IS NULL) = (onchain_profile_id IS NULL))
);

CREATE TABLE benchmark_heads (
    organization_id TEXT NOT NULL,
    id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    current_version INTEGER NOT NULL CHECK (current_version > 0),
    archived_at INTEGER,
    PRIMARY KEY (organization_id, id),
    FOREIGN KEY (organization_id, project_id) REFERENCES projects(organization_id, id),
    FOREIGN KEY (organization_id, id, current_version)
        REFERENCES benchmark_versions(organization_id, benchmark_id, version) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX benchmark_project_heads ON benchmark_heads(organization_id, project_id, id);
CREATE TABLE benchmark_versions (
    organization_id TEXT NOT NULL,
    benchmark_id TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    relation TEXT NOT NULL CHECK (relation IN ('ReferenceExact', 'AtlasThreshold')),
    row_count INTEGER NOT NULL CHECK ((relation = 'ReferenceExact' AND row_count = 4) OR
                                      (relation = 'AtlasThreshold' AND row_count = 16)),
    commitment_hex TEXT,
    onchain_contract TEXT,
    onchain_profile_id TEXT,
    changed_by TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    PRIMARY KEY (organization_id, benchmark_id, version),
    FOREIGN KEY (organization_id, benchmark_id) REFERENCES benchmark_heads(organization_id, id),
    CHECK ((onchain_contract IS NULL) = (onchain_profile_id IS NULL))
);
