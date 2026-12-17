# Roadmap

Deliver and test one vertical slice at a time. See [FEATURE_MATRIX.md](FEATURE_MATRIX.md) for the capability inventory and verification status.

| Phase | Build order | Exit evidence |
| --- | --- | --- |
| 1. Foundation | Inspect and inventory → embed desktop UI → migrate SQLite → build workspace lifecycle and shell → bundle local help and preferences | Built application launches with fresh data in an isolated network namespace; workspace operations and persistence survive relaunch. |
| 2. HTTP | Typed requests → transport, limits and cancellation → request editor → response inspector → basic auth, cookies and authentic local server fixtures | Exercise methods, headers, bodies, failures, and cancellation against loopback fixtures; check bounded response memory. |
| 3. Collections and environments | Add workspace scoped collections, folders, variables and request persistence → history → Postman v2.1 and environment exchange | Round trip fixtures preserve fields or report losses; workspace separation, interpolation, and reopen work offline. |
| 4. Scripting and testing | Isolated worker → compatibility APIs → assertion reporting → sequential runner → bounded concurrency, iteration data and reports | Run scripts against local endpoints with denied host access by default; verify limits, results, and offline runner persistence. |
| 5. Protocols | GraphQL → WebSocket and SSE → gRPC unary and streaming → assess MQTT | Each supported protocol runs against a local fixture with its own editor and inspector. |
| 6. Advanced workflows | API docs and spec adapters → advanced auth and TLS → workspace snapshots and exchange → diagnostics and performance | Test documented compatibility, no credential leakage, restore, and large workloads. |
| 7. Distribution | Security review → migration and crash recovery → installers and OS matrix → end to end offline acceptance | On each supported installer, fresh launch and restart offline with a local API, workspace, collection, environment, auth, scripts, and verified tests. |

The first HTTP slice includes a request editor, a bounded response viewer, and local JavaScript hooks. The quick start adds flat collections, reusable saved requests with both hooks, and an insertable status test. Next within Phase 2: cancellation, structured auth, cookies, file uploads, and a response download path. Phase 3 still includes nested folders, persistent variable scopes, history, and exchange formats. Postman scripting compatibility and collection runners remain in Phase 4.

The optional Local API exposes workspace, collection, and saved request metadata plus aggregated request analytics to local scripts. Recording is opt-in per workspace. The API has no write or request execution endpoints.

Optional self-hosted sync is post-release work. It must not affect local startup or execution.
