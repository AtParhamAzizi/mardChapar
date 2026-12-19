# Release packages

The release workflow validates the version, runs the shared CI checks, and builds packages on each platform. Use a manually dispatched branch run to check unsigned packaging. This does not create a release. A matching version tag, including tags such as `v0.2.0-rc.1`, can create a draft release. No workflow publishes the draft.

1. Update the version in the root and frontend npm manifests, npm lockfile, Cargo manifest and lockfile, and Tauri configuration. Run `node scripts/release.mjs validate v<version>`.
2. Review CI, offline acceptance, and dependency audit results before tagging a trusted commit. Push the version tag when ready to build packages.
3. Download the artifacts or inspect the draft. Verify the platform-specific SHA-256 manifests (for example, `sha256sum -c mardchapar-linux.sha256` from the Linux artifact directory). Smoke-test installers on the target OS, including offline startup and reopen.
4. Review the signing notes attached to the artifacts. Publish the draft manually when the packages have been verified. A successful pipeline is not a substitute for installer or signing verification.

| Platform | Package | Signing |
| --- | --- | --- |
| Linux (runner architecture) | AppImage and Debian package | Unsigned |
| Windows (runner architecture) | NSIS installer | Unsigned |
| macOS (runner architecture) | Zipped application bundle and DMG | Unsigned by default; optional Developer ID signing, without notarization |

To enable macOS signing for tag builds, set `APPLE_CERTIFICATE` (Base64 encoded Developer ID Application PKCS#12 certificate), `APPLE_CERTIFICATE_PASSWORD`, and `APPLE_SIGNING_IDENTITY` in repository Actions secrets. Use all three or none. The workflow verifies the application signature before uploading. No secrets are needed for the default builds. Unsigned installers or non-notarized macOS packages may be restricted by platform policies.

Linux acceptance uses Bubblewrap's network namespace with loopback only. GitHub’s Ubuntu 24.04 hosted image can restrict unprivileged user namespaces; the disposable job adjusts that setting before running the harness and fails if isolation cannot be established. The CI artifact contains a fixture-only test log. Workspace databases, payload files, and screenshots that could display credentials are excluded. Windows and macOS jobs do not perform isolated desktop acceptance.
