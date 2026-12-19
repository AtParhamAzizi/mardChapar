# Security

The bundled main window has workspace, collection, and HTTP commands over Tauri IPC. SQLite uses parameter binding, foreign keys, and transactional mutations. Workspace and collection names do not determine filesystem paths. The desktop content security policy allows local assets and Tauri IPC. Rust sends HTTP requests with TLS verification, no redirects, and no ambient proxy. Request contents are absent from application logs.

The database is ordinary SQLite and inherits the operating system's application data protections. Saving a request writes its template and hook source to disk. The optional unsaved draft preference stores draft text on the device. Workspace variable values are saved without encryption, including values set by scripts and captures. The eye control masks only what is displayed. Removing a variable removes it from the current workspace, but does not securely erase database history or backups. Environments, live responses, and test output stay in memory; explicitly saved response examples and exported data can contain sensitive fragments. Save blocks URL credentials and common literal authentication headers and query fields; it cannot recognize arbitrary secrets in scripts, bodies, custom fields, or names.

The request registry stores execution identifiers, workspace and tab scope, queue state, timing, and cancellation tokens. It does not store request payloads or credentials. Error details use fixed descriptions and typed source classifications. Raw Reqwest, SQLite, and QuickJS exception strings are not exposed by the new error fields. The application intentionally displays script-authored logs and assertion messages separately. Avoid logging secrets in scripts.

Session history retains only the method, saved request name (or a generic label), time, and outcome; it does not retain URLs or payloads. Opt-in analytics aggregate status and timing and exclude cancelled attempts. Cancellation does not undo data already sent to the server.

The dependency workflow uses `npm audit --audit-level=high` (high and critical fail) and RustSec `cargo audit` (any vulnerability fails; informational warnings remain visible). No advisory IDs are suppressed. These checks use public registries during CI preparation; the installed app does not use those services.

The Rust audit currently reports two findings also present in the pre-Phase 1 lockfile: `RUSTSEC-2026-0459` for bundled `libsqlite3-sys` and `RUSTSEC-2023-0071` for `rsa` in the optional SQLx MySQL graph. The latter is in the lockfile but not selected by the app's Cargo feature graph. Track the SQLite upgrade with migration and bundled desktop checks; the audit remains a failing check until the lockfile findings are resolved.

Interactive JavaScript runs in fresh in-process QuickJS runtimes on background threads, with a 250 ms execution limit, a 16 MiB heap cap, and no direct filesystem, network, or shell functions. Responses are rendered as text. Script output is visible to the author; avoid logging secrets. Process isolation and permission controls are required before adding imported scripts or new script host operations. Importers need resource limits and path containment.

The optional Local API listens on IPv4 loopback after an explicit start in Settings. It checks the exact local Host, rejects browser origins, and requires a randomly generated key held in memory for that run. It returns paginated names, IDs, dates and methods, without saved request contents or credentials. Stopping it closes the listener and invalidates the key.

Request analytics are opt-in per workspace. SQLite stores daily counts and summed durations by status (or transport failure), without URLs, methods, headers, payloads, script contents, or error text. Old buckets are pruned when recording new activity, and users can clear a workspace's analytics. A valid Local API key can read the aggregate reports.

If you discover a security issue, report it privately to the maintainers rather than posting secrets or a live proof of concept in a public issue.
