# Architecture

mardChapar is a local desktop application. Tauri embeds the compiled React UI, and the UI calls typed Rust commands over Tauri IPC. Rust owns persistence and request execution. Launch never checks the network.

| Boundary | Phase 1 decision |
| --- | --- |
| Desktop | Tauri 2 hosts one main window. Production uses assets packaged in the executable; the Vite server is only used for development. |
| Frontend | React, TypeScript, Vite, and Tailwind CSS. A shell coordinates workspace selection; feature views render the workspace manager, built-in guide, and preferences. A single service maps types to IPC commands. |
| Application | Rust commands validate inputs and forward to storage. Serde contracts use camel case. Commands return typed user errors; tracing records internal failures without workspace content. |
| Storage | SQLx with bundled SQLite, foreign keys, WAL, full synchronous commits, a busy timeout, and embedded migrations. The database lives under the OS application data directory. |
| State | A singleton row stores the active workspace, theme, and HTTP concurrency preference. Workspace mutations use immediate transactions so selection and removal cannot race. The initial migration seeds one workspace. |
| Documentation | The built-in guide ships with the frontend and filters entirely in memory. Imported API documentation will have its own data model. |

## Project layout

- `frontend/src/app`: desktop shell, navigation, and startup.
- `frontend/src/features`: workspace management, local help, settings.
- `frontend/src/services`: frontend side of the Tauri IPC contract.
- `src-tauri/src/commands.rs`: command boundary.
- `src-tauri/src/storage`: connection, migration, and workspace persistence.
- `src-tauri/migrations`: append-only SQLite schema history.
- `src-tauri/tests`, `frontend/tests`, and `scripts`: verification.

## Request execution

The interactive HTTP engine uses Tokio and Reqwest with Rustls. Each Send creates a canonical UUID v4 and supplies its workspace and tab IDs. After the app registers the execution in Rust, its Tauri channel acknowledges either Queued or Running. The frontend retains a cancellation intent until this acknowledgement. If cancellation arrives while the frontend is still reading a local fixture, it stops before invoking Rust. Each flight observes only acknowledgements with matching IDs.

```mermaid
flowchart LR
    Idle --> Registration
    Registration --> Queued
    Registration --> Running
    Registration --> Rejected
    Queued --> Running
    Queued --> Cancelled
    Running --> Cancelling --> Cancelled
    Running --> Completed
    Running --> Failed
    Running --> TimedOut["Timed out"]
    Completed --> Cleanup
    Failed --> Cleanup
    TimedOut --> Cleanup
    Cancelled --> Cleanup
```

The app-wide registry stores execution IDs, scope, admission state and cancellation tokens, with a FIFO queue capped at 32. Each running execution holds one slot from registration or admission through scripts and response processing. The queue excludes network timeout and timing. Settings change the limit in place; reducing it does not revoke a slot. A guard releases the slot and admits new work even if the command future is dropped. Cancelling and completing race under the same short registry lock; the first terminal outcome wins. Workspace deletion and app exit signal the matching tokens. Workspace switching leaves separate tab sessions active.

Cancellation is biased ahead of the transport future, so it drops pending connection, upload, exchange, or response reads. Dropping the network operation cannot reverse server-side actions. QuickJS checks a cooperative interrupt token, and execution awaits the script worker before releasing its slot. The pre- and post-response hooks are skipped if cancellation has already won before they start. React rejects late results for closed tabs and merges only the script’s variable changes into the current workspace.

The HTTP result adds a structured error with stable code, category, safe message, stage, and retryability; the legacy string remains for compatibility. Typed I/O and TLS causes support specific classifications where available. Unknown causes retain an intentionally generic transport classification. HTTP statuses are responses, and reaching the preview bound is a successful truncated response. Technical details do not include raw exception strings or request data. Explicit script logs and test messages remain available in their own panel.

## Data and supporting tools

Collections and saved request templates use SQLite. Collection names are unique within a workspace. Creating a collection from Save and writing the request share a transaction. The collection listing returns names and methods without loading template contents; opening a request fetches its full configuration and hooks. Reads and writes bind the workspace ID, and a composite foreign key enforces that saved requests and collections have the same workspace.

Environments and history are scoped to the in-memory workspace session. Workspace variables, including script changes, are stored in SQLite per workspace and override the active environment; unresolved templates fail validation. Desktop variable writes are serialized per workspace, and deleting a workspace cascades to its stored variables. Collection, folder, and global variable scopes and native secure credential storage are future work.

The interactive hooks run in fresh QuickJS contexts on blocking pool threads, with time, stack, and heap limits. They receive only JSON data and the `mc` script API. Live responses and logs stay in memory. Unsaved draft text is persisted only with the user’s restore preference. Mutations made by scripts when sending a request do not alter the saved request template.

The optional Local API is an HTTP/1 listener owned by desktop state. It binds IPv4 loopback on an assigned port, authenticates with an in-memory key, and limits simultaneous connections and their duration. Its read queries use workspace and collection IDs plus keyset pagination; the listener never reads request templates.

Analytics updates use transport results from desktop sends and exclude cancellations. Timeouts remain part of aggregate transport failures; session history labels them separately. SQLite atomically increments UTC day and status counters only when workspace recording is enabled. Reads cover at most 365 UTC days, and recording prunes older counters. The desktop and authenticated Local API read the same aggregates; no per-request history is stored by Analytics.

Importers will parse into validated intermediate types and report unsupported constructs before a transactional commit. Format adapters must retain source data when needed to avoid silent loss. Use a versioned logical format for workspace sharing and a separate consistent snapshot for database backup.

Loopback Rust fixtures exercise HTTP status, typed errors, and cancellation without external endpoints. The standalone desktop acceptance harness additionally uses a fresh data directory and a Linux network namespace that contains only loopback; it checks startup, restart, preference persistence, and behavior across tabs. Packaging validation is tracked separately.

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
