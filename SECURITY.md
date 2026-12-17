# Security

The bundled main window has workspace, collection, and HTTP commands over Tauri IPC. SQLite uses parameter binding, foreign keys, and transactional mutations. Workspace and collection names do not determine filesystem paths. The desktop content security policy allows local assets and Tauri IPC. Rust sends HTTP requests with TLS verification, no redirects, and no ambient proxy. Request contents are absent from application logs.

The database is ordinary SQLite and inherits the operating system's application data protections. Saving a request writes its template and hook source to disk. Resolved variables, responses, and test output stay in memory. Save blocks URL credentials and common literal authentication headers and query fields; it cannot recognize arbitrary secrets in scripts, bodies, custom fields, or names. Keep secrets out of saved content. Future credential fields must use the OS credential service when available.

Interactive JavaScript runs in fresh in-process QuickJS runtimes on background threads, with a 250 ms execution limit, a 16 MiB heap cap, and no direct filesystem, network, or shell functions. Responses are rendered as text. Script output is visible to the author; avoid logging secrets. Process isolation and permission controls are required before adding imported scripts or new script host operations. Importers need resource limits and path containment.

The optional Local API listens on IPv4 loopback after an explicit start in Settings. It checks the exact local Host, rejects browser origins, and requires a randomly generated key held in memory for that run. It returns paginated names, IDs, dates and methods, without saved request contents or credentials. Stopping it closes the listener and invalidates the key.

Request analytics are opt-in per workspace. SQLite stores daily counts and summed durations by status (or transport failure), without URLs, methods, headers, payloads, script contents, or error text. Old buckets are pruned when recording new activity, and users can clear a workspace's analytics. A valid Local API key can read the aggregate reports.

If you discover a security issue, report it privately to the maintainers rather than posting secrets or a live proof of concept in a public issue.
