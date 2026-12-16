# Contributing

Use the prerequisites and build commands in [README.md](README.md). Use the lockfiles when installing dependencies.

- Keep the Rust command interface and TypeScript contract in sync. Put persistence and business rules in Rust.
- Include a migration for schema changes. Keep previously released migrations intact.
- Add tests for meaningful behavior and regressions. Use a temporary data directory for database tests and use loopback fixtures for protocol tests.
- Run `cargo fmt --all --manifest-path src-tauri/Cargo.toml`, `cargo test --locked --manifest-path src-tauri/Cargo.toml`, `npm test`, and `npm run build` before handing off changes.
- Run the Linux offline smoke test for startup and persistence changes. Update the feature matrix based on actual verification.
- Introduce no mandatory connection, credential, or remote callback to launch and open local workspaces.
