# Feature matrix

Status records the strongest available verification. `PLANNED` means no production implementation; `IN_PROGRESS` means partial implementation; `IMPLEMENTED` means production code exists without recorded independent verification; `TESTED` means relevant automated checks passed; `VERIFIED_OFFLINE` means the standalone workflow passed with loopback only; `RELEASED` requires public release evidence and does not replace verification evidence. No public release is recorded in this table.

| Capability | Status | Implementation, evidence, or limit |
| --- | --- | --- |
| Offline desktop startup and restart | VERIFIED_OFFLINE | `scripts/offline-linux.sh`: embedded assets, fresh data, loopback-only namespace |
| Workspace create, rename, select, delete | VERIFIED_OFFLINE | `storage/workspaces.rs`; desktop acceptance checks workspace lifecycle |
| Workspace and selection persistence | VERIFIED_OFFLINE | `tests/workspaces.rs`; desktop relaunch and SQLite integrity |
| Appearance and shortcut preferences | VERIFIED_OFFLINE | Settings, SQLite theme, and browser-local layout preferences; both palettes in desktop acceptance |
| Offline guide and command palette | VERIFIED_OFFLINE | Bundled guide search, command palette, and navigation in desktop acceptance |
| Nested collection folders | VERIFIED_OFFLINE | `storage/collections.rs`; create and nest folders in desktop acceptance |
| Rename folders | PLANNED | Collection names can be changed; folders do not have a rename action |
| Delete folders | PLANNED | No folder deletion action |
| Move saved requests | VERIFIED_OFFLINE | Move dialog and drag-and-drop scope checks in desktop acceptance |
| Reorder saved requests | PLANNED | Moving across locations does not define an ordering |
| Reorder folders | PLANNED | No user-defined folder ordering |
| Collection descriptions | VERIFIED_OFFLINE | SQLite-backed Markdown text and Overview; desktop acceptance |
| Collection import/export | VERIFIED_OFFLINE | Native v1/v2 JSON; see `docs/collection-v*.schema.json` and `tests/collections.rs` |
| Postman v2.1, OpenAPI, cURL, HAR interchange | PLANNED | No import compatibility layer for these formats |
| Environment switching, sharing, and import | VERIFIED_OFFLINE | Session-only environments; desktop acceptance and frontend variable tests |
| Workspace variables and dynamic values | VERIFIED_OFFLINE | Templates, scripted variables, and environment precedence in loopback acceptance |
| Persistent workspace variables and per-value reveal | VERIFIED_OFFLINE | `MARDCHAPAR_ACCEPTANCE_VARIABLES_ONLY=1 scripts/offline-linux.sh` checks masked display, reveal, reuse, and removal across restarts |
| Global and collection variables | PLANNED | Workspace and session environment scopes are available |
| Capture response text as session variable | VERIFIED_OFFLINE | Response selection and reuse in desktop acceptance |
| History | VERIFIED_OFFLINE | Memory-only lookup with method, label, outcome, and timing; no bodies or raw URLs |
| Request tabs and duplication | VERIFIED_OFFLINE | Tab shortcuts and duplication in desktop acceptance |
| Draft restoration | VERIFIED_OFFLINE | Saved tabs reopen; opted-in unsaved draft restoration covered on relaunch |
| HTTP methods, URL, query, headers, and path fields | VERIFIED_OFFLINE | Reqwest and loopback tests; including method coverage, disabled headers, and encoding |
| Basic, Bearer, API Key, and Digest Auth | VERIFIED_OFFLINE | Local authorization and challenge fixtures |
| OAuth 1.0 and OAuth 2.0 Client Credentials | VERIFIED_OFFLINE | Local signing and token exchange fixtures; no interactive OAuth flows |
| Hawk, AWS SigV4, EdgeGrid, and Atlassian ASAP | VERIFIED_OFFLINE | Local fixture workflow; limitations in README |
| NTLM, client certificates, and OS credential vault | PLANNED | The guide can identify NTLM challenges; no NTLM exchange or mTLS |
| TLS verification and custom CA | VERIFIED_OFFLINE | Custom CA, untrusted certificate, and hostname acceptance checks |
| Workspace session cookies | VERIFIED_OFFLINE | Opt-in memory-only exact-origin reuse; clearing and expiry covered |
| Response cookie inspection | VERIFIED_OFFLINE | Set-Cookie viewer; no per-cookie editing |
| Individual cookie editing | PLANNED | Whole workspace can clear its session jar |
| JSON, text, XML, HTML, JavaScript and URL-encoded bodies | TESTED | Transport and HTTP fixture coverage; HTML and JavaScript are sent as data |
| Binary test file requests | VERIFIED_OFFLINE | Raw bytes up to 1 MiB; fixture compares Send and snippet replay |
| Streaming file and multipart uploads | PLANNED | Existing binary test file is buffered and bounded |
| Request cancellation | VERIFIED_OFFLINE | Loopback desktop check covers queueing, Escape, safe tab closing, and isolation; Rust checks response streaming |
| Bounded concurrency | VERIFIED_OFFLINE | Loopback desktop check covers increasing the limit while requests are queued; Rust checks FIFO, capacity, and reducing the limit |
| Concurrency preference persistence | VERIFIED_OFFLINE | SQLite reopen test in `src-tauri/tests/workspaces.rs` and desktop Settings check after relaunch |
| HTTP timeout and structured failures | TESTED | Local timeout, invalid input and truncated connection fixtures; typed failures keep HTTP status distinct |
| Bounded response previews | VERIFIED_OFFLINE | 512 KiB text / 4 KiB binary view in transport; response tools checks |
| Response downloads | VERIFIED_OFFLINE | Complete text responses; truncated and binary previews cannot be downloaded |
| Saved response examples | VERIFIED_OFFLINE | Per-request SQLite examples; explicitly saved excerpts can contain response data |
| JSON tree inspection | VERIFIED_OFFLINE | Expand, collapse, and copy JSON values or paths |
| JSON table inspection | VERIFIED_OFFLINE | Structured JSON table with bounds; no scriptable visualizer |
| Request diagnostics | TESTED | HTTP timings, error stages and sanitized technical details; `RequestDiagnostics.tsx` |
| cURL, Python, and Node.js code generation | VERIFIED_OFFLINE | All three snippets replayed against loopback; some authorization modes cannot be rendered |
| JavaScript request and response hooks | VERIFIED_OFFLINE | Bounded QuickJS runtime, variables, console and tests; no host filesystem or network APIs |
| Script IntelliSense | VERIFIED_OFFLINE | Runtime metadata and TypeScript worker; completion and keyboard smoke checks |
| Collection runners, iteration data, and reports | PLANNED | Individual request assertions are available |
| Local API and service discovery | VERIFIED_OFFLINE | Opt-in authenticated loopback API for metadata and catalog reads |
| Local analytics and metadata | VERIFIED_OFFLINE | Opt-in local aggregates; cancellation excluded; no export of raw request content |
| GraphQL, WebSocket, SSE, gRPC, and MQTT editors | PLANNED | Current workspace is for HTTP requests |
| Backup, workspace exchange and collaboration | PLANNED | Native collection/environment exchange exists; no sync |
| Multi-platform packaging and hosted checks | IN_PROGRESS | Workflows configured; published installers and target-OS acceptance require evidence |

Implementation paths are relative to the repository; Rust integration tests are in `src-tauri/tests`. Desktop verification uses `scripts/offline_desktop.py` under Bubblewrap and is independent of installer verification.
