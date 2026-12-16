# mardChapar

**Your APIs. Your Workspace. No Internet Required.**

mardChapar is an offline-first API development platform built incrementally. Phase 1 provides a Tauri desktop shell, local workspace creation, selection, rename and removal, local SQLite persistence, and an offline guide. HTTP request execution is Phase 2.

Switch between **Black Crimson** and **White Crimson** with the toolbar toggle or the previews under **Settings → Liquid Glass**. mardChapar saves your choice locally.

## Build and run

Install a current stable Rust toolchain, Node.js 22+, and the [Tauri 2 system prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS. On Debian family systems, development typically requires `build-essential`, `pkg-config`, `libwebkit2gtk-4.1-dev` and `libayatana-appindicator3-dev`. Fetching build dependencies requires access to package registries or a populated local cache.

```sh
npm ci
npm run desktop -- dev
```

To build a standalone executable with embedded UI assets:

```sh
npm run desktop -- build --no-bundle --debug
./src-tauri/target/debug/mardchapar
```

The standalone app starts without a development server or internet access. In a running app, open **Settings → Storage** to find the local SQLite database.

On Linux, if GTK finds incomplete GNOME font settings that can crash Wayland startup, mardChapar selects X11 for that launch when an X11 or XWayland display is available. An explicit `GDK_BACKEND` setting takes precedence. To use X11 with an older build, run `GDK_BACKEND=x11 ./src-tauri/target/debug/mardchapar`.

The native Linux executable also filters Snap paths inherited from terminals such as VS Code's. It uses host GTK and GIO modules so a Snap runtime cannot conflict with the host C library.

## Verification

```sh
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run desktop -- build --no-bundle --debug
bash scripts/offline-linux.sh
```

The Linux smoke test needs a built standalone binary, Bubblewrap with user namespaces enabled, Xvfb, xauth, D-Bus, `tauri-driver`, `WebKitWebDriver` compatible with the local WebKitGTK, and Python 3 with its SQLite module. It starts with fresh application data and a network namespace containing only loopback. Pass a binary path to test a different build, or set `MARDCHAPAR_TEST_PYTHON` to select a Python installation.

See [architecture and risks](ARCHITECTURE.md), [planned capability and verification status](FEATURE_MATRIX.md), [roadmap](ROADMAP.md), [security](SECURITY.md), and [contributing](CONTRIBUTING.md).
