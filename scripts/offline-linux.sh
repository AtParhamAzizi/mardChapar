#!/usr/bin/env bash
set -euo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
binary="$(realpath -- "${1:-$root/src-tauri/target/debug/mardchapar}")"
python="$(command -v "${MARDCHAPAR_TEST_PYTHON:-python3}")"
test -x "$binary"

for program in bwrap xvfb-run xauth dbus-run-session tauri-driver WebKitWebDriver curl node openssl; do
  command -v "$program" >/dev/null || { printf 'Missing test dependency: %s\n' "$program" >&2; exit 1; }
done

bwrap --unshare-net --unshare-ipc --unshare-pid --die-with-parent --new-session \
  --ro-bind / / --dev /dev --proc /proc --tmpfs /tmp \
  --unsetenv WAYLAND_DISPLAY --unsetenv DBUS_SESSION_BUS_ADDRESS \
  --setenv GDK_BACKEND x11 --setenv WEBKIT_DISABLE_DMABUF_RENDERER 1 \
  --setenv XDG_DATA_HOME /tmp/data --setenv XDG_CONFIG_HOME /tmp/config \
  --setenv XDG_CACHE_HOME /tmp/cache --setenv XDG_RUNTIME_DIR /tmp/runtime \
  bash -eu -c '
    install -d -m 700 "$XDG_RUNTIME_DIR"
    exec dbus-run-session -- xvfb-run -a -e /dev/stderr -s "-screen 0 1366x900x24 -extension GLX" "$1" "$2" "$3"
  ' bash "$python" "$root/scripts/offline_desktop.py" "$binary"
