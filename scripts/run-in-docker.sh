#!/usr/bin/env sh
set -eu

case "$0" in
  */*) SCRIPT_PATH="$0" ;;
  *) SCRIPT_PATH=$(command -v -- "$0" || printf '%s' "$0") ;;
esac
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$SCRIPT_PATH")" && pwd -P)
SCRIPT_ABS="$SCRIPT_DIR/$(basename -- "$SCRIPT_PATH")"
REPO_ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd -P)

if [ "${1:-}" = "--inner" ]; then
  [ "$(id -u)" -eq 0 ] || {
    echo "Error: --inner requires root" >&2
    exit 1
  }

  command -v docker >/dev/null 2>&1 || {
    echo "Error: docker CLI not found" >&2
    exit 1
  }

  [ -n "$REPO_ROOT" ] && [ "$REPO_ROOT" != "/" ] || {
    echo "Error: invalid REPO_ROOT: $REPO_ROOT" >&2
    exit 1
  }

  CALLER_UID="${PKEXEC_UID:-1000}"
  CALLER_GID="$(id -g "$CALLER_UID")"
  IMAGE="mcr.microsoft.com/playwright:v1.66.0-noble"
  WORK_VOL="pw-gate0-work-$$"
  PHASE_B_NAME="pw-gate0-test-$$"

  cleanup() {
    docker rm -f "$PHASE_B_NAME" >/dev/null 2>&1 || true
    docker volume rm -f "$WORK_VOL" >/dev/null 2>&1 || true
  }
  on_int() {
    trap - EXIT INT TERM
    cleanup
    exit 130
  }
  on_term() {
    trap - EXIT INT TERM
    cleanup
    exit 143
  }
  trap cleanup EXIT
  trap on_int INT
  trap on_term TERM

  echo "==> Checking container image $IMAGE"
  if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "==> Pulling $IMAGE"
    docker pull "$IMAGE"
  fi

  echo "==> Creating isolated Docker volume $WORK_VOL"
  docker volume create "$WORK_VOL" >/dev/null

  echo "==> Phase A: Installing dependencies cleanly (--ignore-scripts, source :ro)"
  docker run --rm \
    --cap-drop=ALL \
    --security-opt=no-new-privileges:true \
    -v "$REPO_ROOT:/src:ro" \
    -v "$WORK_VOL:/work" \
    -w /work \
    "$IMAGE" \
    sh -eu -c 'cp /src/package.json /src/package-lock.json /work/ && npm ci --ignore-scripts --no-audit --no-fund'

  echo "==> Phase B: Running Playwright tests offline (--network=none)"
  docker run \
    --name "$PHASE_B_NAME" \
    --network=none \
    --init \
    --shm-size=1g \
    --cap-drop=ALL \
    --security-opt=no-new-privileges:true \
    -e CI=1 \
    -v "$REPO_ROOT:/src:ro" \
    -v "$WORK_VOL:/work" \
    -w /work \
    "$IMAGE" \
    sh -eu -c 'cp -R /src/app /src/tests /src/playwright.config.js /work/ && npx playwright test --workers=2 --trace=on'

  echo "==> Extracting Playwright artifacts and setting owner $CALLER_UID:$CALLER_GID"
  rm -rf "$REPO_ROOT/test-results" "$REPO_ROOT/playwright-report"
  docker cp "$PHASE_B_NAME:/work/test-results" "$REPO_ROOT/"
  docker cp "$PHASE_B_NAME:/work/playwright-report" "$REPO_ROOT/"
  chown -R "$CALLER_UID:$CALLER_GID" "$REPO_ROOT/test-results" "$REPO_ROOT/playwright-report"

  if [ ! -s "$REPO_ROOT/playwright-report/index.html" ]; then
    echo "Error: missing or empty $REPO_ROOT/playwright-report/index.html" >&2
    exit 1
  fi

  trace_list=$(find "$REPO_ROOT/test-results" -type f -name 'trace.zip' | sort)
  if [ -z "$trace_list" ]; then
    echo "Error: no trace.zip files found under $REPO_ROOT/test-results" >&2
    exit 1
  fi

  printf '%s\n' "$trace_list" | while IFS= read -r trace_path; do
    if [ ! -s "$trace_path" ]; then
      echo "Error: empty trace.zip file: $trace_path" >&2
      exit 1
    fi
    trace_size=$(wc -c < "$trace_path" | tr -d '[:space:]')
    printf 'Verified trace: %s (%s bytes)\n' "$trace_path" "$trace_size"
  done

  exit 0
fi

if [ "$#" -gt 0 ]; then
  echo "Usage: $0" >&2
  exit 1
fi

if [ "$(id -u)" -ne 0 ]; then
  command -v pkexec >/dev/null 2>&1 || {
    echo "Error: pkexec not found" >&2
    exit 1
  }
  if command -v omarchy-shell >/dev/null 2>&1; then
    omarchy-shell -q omarchy.polkit expect "$SCRIPT_ABS --inner" "Run Playwright Gate 0.1 in isolated Docker" || true
  fi
  exec pkexec "$SCRIPT_ABS" --inner
fi

echo "Error: root invocation requires --inner (or run as non-root user)" >&2
exit 1
