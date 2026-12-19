# Contributing

Use the prerequisites and build commands in [README.md](README.md). Use the lockfiles when installing dependencies.

- Keep the Rust command interface and TypeScript contract in sync. Put persistence and business rules in Rust.
- Include a migration for schema changes. Keep previously released migrations intact.
- Add tests for meaningful behavior and regressions. Use a temporary data directory for database tests and use loopback fixtures for protocol tests.
- Run `cargo fmt --all --check --manifest-path src-tauri/Cargo.toml`, `cargo clippy --locked --all-targets --manifest-path src-tauri/Cargo.toml -- -D warnings`, `cargo test --locked --manifest-path src-tauri/Cargo.toml`, `npm test`, `npm run build`, and `git diff --check` before handing off changes. The frontend build includes strict TypeScript and unused-code checks.
- Run the Linux offline acceptance test for changes that affect startup, persistence, request execution, or another workflow intended to work offline. Record the commands and results; report missing coverage explicitly.
- Update user documentation and the bundled offline guide when behavior changes. Update the feature matrix for capability changes, with references to the evidence.
- Include a security and privacy review for changes to IPC, authorization, network transport, persistence, exports, scripts, errors, or logging. Use synthetic secrets and local fixtures for privacy regressions.
- Introduce no mandatory connection, credential, or remote callback to launch and open local workspaces.
