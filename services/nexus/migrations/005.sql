CREATE UNIQUE INDEX model_project_identity ON model_heads(organization_id, project_id, id);
CREATE UNIQUE INDEX benchmark_project_identity ON benchmark_heads(organization_id, project_id, id);

CREATE TABLE evaluations (
    organization_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    model_version INTEGER NOT NULL,
    benchmark_id TEXT NOT NULL,
    benchmark_version INTEGER NOT NULL,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (organization_id, id),
    UNIQUE (organization_id, project_id, model_id, model_version, benchmark_id, benchmark_version),
    FOREIGN KEY (organization_id, project_id, model_id)
        REFERENCES model_heads(organization_id, project_id, id),
    FOREIGN KEY (organization_id, project_id, benchmark_id)
        REFERENCES benchmark_heads(organization_id, project_id, id),
    FOREIGN KEY (organization_id, model_id, model_version)
        REFERENCES model_versions(organization_id, model_id, version),
    FOREIGN KEY (organization_id, benchmark_id, benchmark_version)
        REFERENCES benchmark_versions(organization_id, benchmark_id, version)
);
