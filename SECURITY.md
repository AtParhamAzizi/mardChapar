# Security

Phase 1 stores workspace metadata and theme locally and exposes a narrow IPC surface from the bundled main window. SQLite uses parameter binding, foreign keys, and transactional mutations. Workspace names do not determine any filesystem paths. The desktop content security policy allows local assets and Tauri IPC. There is no filesystem, shell, HTTP, or updater plugin available to the webview.

The database is ordinary SQLite and inherits the operating system's application data protections. Do not put credentials in workspace names. Future request credentials must use the OS credential service when available. Define an explicit session-only or protected fallback before real credentials are supported. Logs and default exports must exclude secrets.

Before introducing networking, retain TLS verification by default and scope proxy, trust and certificate settings. Before introducing scripts or previews of untrusted content, require worker isolation, resource limits, mediated capabilities and inert rendering. Importers need resource limits and path containment; imported scripts must stay inactive until authorized.

If you discover a security issue, report it privately to the maintainers rather than posting secrets or a live proof of concept in a public issue.
