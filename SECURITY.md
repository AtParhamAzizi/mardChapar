# Security

The bundled main window has workspace and HTTP commands over Tauri IPC. SQLite uses parameter binding, foreign keys, and transactional mutations. Workspace names do not determine filesystem paths. The desktop content security policy allows local assets and Tauri IPC. Rust sends HTTP requests with TLS verification, no redirects, and no ambient proxy. Request bodies and credentials supplied in a draft are kept in memory and absent from application logs.

The database is ordinary SQLite and inherits the operating system's application data protections. Do not put credentials in workspace names. Future request credentials must use the OS credential service when available. Define an explicit session-only or protected fallback before real credentials are supported. Logs and default exports must exclude secrets.

Interactive JavaScript runs in fresh in-process QuickJS runtimes on background threads, with a 250 ms execution limit, a 16 MiB heap cap, and no direct filesystem, network, or shell functions. Responses are rendered as text. Script output is visible to the author; avoid logging secrets. Process isolation and permission controls are required before adding imported scripts or new script host operations. Importers need resource limits and path containment.

If you discover a security issue, report it privately to the maintainers rather than posting secrets or a live proof of concept in a public issue.
