# Roadmap

See [FEATURE_MATRIX.md](FEATURE_MATRIX.md) for individual capabilities and verification evidence.

## Completed capabilities

- The desktop app bundles its UI and guide and opens local workspaces through SQLite. It has native collection and environment exchange, nested folders, saved requests, themes, keyboard actions, and opt-in draft restoration.
- The HTTP workbench supports configurable requests and authorization, scoped cookies, bounded response inspection, JavaScript hooks with IntelliSense, and code generation. The optional Local API exposes local metadata and aggregates.

## Current development: stability and release foundation

- Per-execution cancellation, FIFO scheduling, a stored concurrency preference, and typed diagnostics. Acceptance: two tabs can send independently; cancelling one leaves the other intact; limit changes preserve running work; the offline harness verifies settings after relaunch.
- CI, dependency auditing, and package generation. Acceptance: Linux, Windows, and macOS compile checks pass on their runners; Linux acceptance runs with loopback only; each packaged release candidate has checksums, signing status, and an installation smoke test.

## Upcoming priorities

- Improve recovery and migration coverage. Exercise interrupted writes and older schemas with realistic fixtures; preserve user data and explain recovery when a migration cannot complete.
- Complete library management and variable persistence. Verify rename, delete, and ordering across restart; enforce workspace boundaries and keep credential values out of plaintext exports.
- Add repeatable local collection runs. Verify ordered requests, iteration data, cancellation, and bounded concurrency against loopback fixtures, and retain per-run assertion results.
- Expand HTTP uploads and downloads. Verify bounded memory and cancellation with streamed files, multipart uploads, and complete large downloads.

## Future capabilities

- Add import adapters for common API formats with an explicit compatibility report. Test representative fixtures, unsupported fields, validation, and transactional rollback.
- Add protocol-specific GraphQL, WebSocket/SSE and gRPC editors. Each needs a reproducible local integration fixture and an appropriate inspector; assess MQTT separately.
- Improve large collection navigation and performance. Set measurable rendering and memory targets before choosing virtualization or disk-backed tooling.

## Post-release ideas

Optional self-hosted collaboration and sync may build on an explicit backup and workspace exchange format. Removing network access must leave startup, existing data, and core request workflows usable.
