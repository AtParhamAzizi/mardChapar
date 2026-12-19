ALTER TABLE collections ADD COLUMN description TEXT NOT NULL DEFAULT ''
    CHECK (length(CAST(description AS BLOB)) <= 4096);
