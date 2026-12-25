#!/usr/bin/env bash
# Copyright (c) Microsoft Corporation.
# Licensed under the MIT License.

set -euo pipefail
umask 077

if [[ ${1:-} != --session ]]; then
    if ! unshare --user --map-root-user /usr/bin/true; then
        echo "Orca requires an unprivileged Chromium namespace sandbox; this runtime does not allow it." >&2
        exit 1
    fi
    export XDG_RUNTIME_DIR
    XDG_RUNTIME_DIR=$(mktemp -d /tmp/orca-runtime.XXXXXX)
    exec dbus-run-session -- "$0" --session
fi

export DISPLAY=:99 XAUTHORITY="$XDG_RUNTIME_DIR/Xauthority"
touch "$XAUTHORITY"
xauth add "$DISPLAY" MIT-MAGIC-COOKIE-1 "$(mcookie)"

pids=()
trap '
    if ((${#pids[@]})); then
        kill "${pids[@]}" 2>/dev/null || true
        wait "${pids[@]}" 2>/dev/null || true
    fi
    rm -f -- "$XAUTHORITY"
    rmdir -- "$XDG_RUNTIME_DIR" 2>/dev/null || true
' EXIT
trap 'exit 0' TERM INT

await() {
    local label=$1 pid=$2
    shift 2
    for ((attempt = 0; attempt < 120; attempt++)); do
        if ! kill -0 "$pid" 2>/dev/null; then
            echo "$label exited before becoming ready" >&2
            return 1
        fi
        if "$@"; then return 0; fi
        sleep 0.25
    done
    echo "$label did not become ready" >&2
    return 1
}

Xtigervnc "$DISPLAY" -geometry 1440x900 -depth 24 -nolisten tcp -auth "$XAUTHORITY" \
    -interface 127.0.0.1 -rfbport 5900 -SecurityTypes None -AlwaysShared &
display=$!
pids+=("$display")
await Xtigervnc "$display" bash -c 'xdpyinfo >/dev/null 2>&1'

openbox --config-file /opt/cetirun-orca/openbox.xml &
window_manager=$!
pids+=("$window_manager")
await Openbox "$window_manager" bash -c 'xprop -root _NET_SUPPORTING_WM_CHECK 2>/dev/null | grep -q "window id #"'

# Use the Chromium user-namespace sandbox, not the setuid helper.
/opt/Orca/orca-ide --disable-setuid-sandbox &
orca=$!
pids+=("$orca")
await Orca "$orca" bash -c 'xwininfo -root -tree 2>/dev/null | grep "\"orca-ide\"" >/dev/null'

node /opt/cetirun-orca/server.mjs &
pids+=("$!")
if wait -n "${pids[@]}"; then status=0; else status=$?; fi
echo "An Orca desktop component stopped (exit $status)." >&2
exit 1
