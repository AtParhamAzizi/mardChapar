CREATE TABLE workspaces (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
    name_key TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE app_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    active_workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
    theme TEXT NOT NULL DEFAULT 'dark' CHECK (theme IN ('dark', 'light'))
) STRICT;

INSERT INTO workspaces (id, name, name_key) VALUES (1, 'Personal', 'personal');
INSERT INTO app_state (id, active_workspace_id) VALUES (1, 1);
