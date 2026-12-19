CREATE TABLE response_examples (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL REFERENCES saved_requests(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
    status INTEGER NOT NULL CHECK (status BETWEEN 100 AND 599),
    body TEXT NOT NULL CHECK (length(CAST(body AS BLOB)) <= 65536)
) STRICT;

CREATE INDEX response_examples_by_request ON response_examples (request_id, id);
