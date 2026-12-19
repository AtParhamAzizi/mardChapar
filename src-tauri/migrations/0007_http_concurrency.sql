ALTER TABLE app_state ADD COLUMN max_concurrent_requests INTEGER NOT NULL DEFAULT 10
    CHECK (max_concurrent_requests BETWEEN 1 AND 100);
