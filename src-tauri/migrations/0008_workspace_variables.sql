CREATE TABLE workspace_variables (
    workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    values_json TEXT NOT NULL CHECK (length(CAST(values_json AS BLOB)) <= 65536)
) STRICT;
