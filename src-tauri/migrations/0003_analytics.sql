ALTER TABLE workspaces ADD COLUMN analytics_enabled INTEGER NOT NULL DEFAULT 0 CHECK (analytics_enabled IN (0, 1));

CREATE TABLE request_analytics_daily (
    workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    status INTEGER NOT NULL CHECK (status = 0 OR status BETWEEN 100 AND 999),
    calls INTEGER NOT NULL CHECK (calls > 0),
    elapsed_ms INTEGER NOT NULL CHECK (elapsed_ms >= 0),
    PRIMARY KEY (workspace_id, day, status)
) STRICT;

CREATE INDEX request_analytics_by_day ON request_analytics_daily (day);
