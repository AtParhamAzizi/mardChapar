ALTER TABLE collections ADD COLUMN folders TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(folders) AND json_type(folders) = 'array');
ALTER TABLE saved_requests ADD COLUMN folder TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(folder) AND json_type(folder) = 'array');
