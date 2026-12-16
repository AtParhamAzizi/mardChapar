# Architecture

mardChapar is a local desktop application. Tauri embeds the compiled React UI, and the UI calls typed Rust commands over Tauri IPC. Rust owns persistence and will own request execution. Launch never checks the network.

| Boundary | Phase 1 decision |
| --- | --- |
| Desktop | Tauri 2 hosts one main window. Production uses assets packaged in the executable; the Vite server is only used for development. |
| Frontend | React, TypeScript, Vite, and Tailwind CSS. A shell coordinates workspace selection; feature views render the workspace manager, built-in guide, and preferences. A single service maps types to IPC commands. |
| Application | Rust commands validate inputs and forward to storage. Serde contracts use camel case. Commands return typed user errors; tracing records internal failures without workspace content. |
| Storage | SQLx with bundled SQLite, foreign keys, WAL, full synchronous commits, a busy timeout, and embedded migrations. The database lives under the OS application data directory. |
| State | A singleton row stores the active workspace and theme. Workspace mutations use immediate transactions so selection and removal cannot race. The initial migration seeds one workspace. Names are trimmed and unique under Unicode lowercase mapping. |
| Documentation | The built-in guide ships with the frontend and filters entirely in memory. Imported API documentation will have its own data model. |

## Project layout

- `frontend/src/app`: desktop shell, navigation, and startup.
- `frontend/src/features`: workspace management, local help, settings.
- `frontend/src/services`: frontend side of the Tauri IPC contract.
- `src-tauri/src/commands.rs`: command boundary.
- `src-tauri/src/storage`: connection, migration, and workspace persistence.
- `src-tauri/migrations`: append-only SQLite schema history.
- `src-tauri/tests`, `frontend/tests`, and `scripts`: verification.

## Design for subsequent phases

The HTTP engine will use a Tokio request coordinator and Reqwest with Rustls. An immutable resolved request will cross into the transport module. Response metadata, bounded previews, and streamed files will use separate contracts so large bodies stay out of the IPC path. A cancellation ID will follow each operation from the tab to the transport.

Collections, environments, and history will be stored under workspace IDs. Repositories and integration tests must bind that ID in every workspace-scoped read or write. Variable lookup will be deterministic: local/script → iteration → request → folder (nearest first) → environment → collection → global. Unresolved names surface as validation errors; secrets resolve through a credential service.

The script worker will be separate from the application and expose a narrow message interface. It will have a deterministic execution budget, a memory cap, and no direct filesystem or network access. Explicitly enabled script HTTP requests will use the same Rust transport and permission checks as other requests. The collection runner will use the same executor as interactive requests.

Importers will parse into validated intermediate types and report unsupported constructs before a transactional commit. Format adapters must retain source data when needed to avoid silent loss. Use a versioned logical format for workspace sharing and a separate consistent snapshot for database backup.

## Main risks

| Risk | Design response and release gate |
| --- | --- |
| Script code escapes its limits | Isolate workers, mediate host calls and test timeouts, memory pressure, cancellation, and permission denial. |
| Secrets leak through history, logs, or exports | Use OS secure storage; establish redaction and explicit export rules before auth and history ship together. |
| Large payloads stall the desktop | Stream to bounded buffers and files; benchmark preview and cancellation before promoting the HTTP milestone. |
| Import can omit or mutate user data | Validate limits, warn on incompatibilities, use transactional import and representative round trip fixtures. |
| Backup or migration damages user data | Test upgrades with older DB fixtures; use a consistent backup mechanism that accounts for WAL; stage restore before replacing data. |
| Packaging masks an offline dependency | Start the built app with network isolation and fresh app data; test each supported OS and installer separately. |
| Protocols appear interchangeable | Reuse shared execution metadata, identity, and storage concepts, but give HTTP, streams, GraphQL and gRPC distinct editors and contracts. |
