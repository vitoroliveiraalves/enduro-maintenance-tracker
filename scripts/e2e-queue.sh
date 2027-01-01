#!/bin/bash
# One test run at a time on this machine: e2e always uses port 3210 and the enduro_e2e
# database (playwright.config.ts), unit tests always rebuild enduro_test, whichever
# worktree they run from.
#
#   scripts/e2e-queue.sh [--no-build] [playwright args…]   waits its turn, builds, runs the suite
#   scripts/e2e-queue.sh --open [--no-build]               opens the app at http://localhost:3210 until stopped
#   scripts/e2e-queue.sh --unit [vitest args…]             waits its turn, runs the unit tests
set -uo pipefail
cd "$(dirname "$0")/.."

mode=e2e; build=1
while :; do
  case "${1:-}" in
    --open) mode=open; shift ;;
    --unit) mode=unit; shift ;;
    --no-build) build=0; shift ;;
    *) break ;;
  esac
done

QUEUE="${TMPDIR:-/tmp}/enduro-e2e.lock"
told=0
until mkdir "$QUEUE" 2>/dev/null; do
  pid=$(cat "$QUEUE/pid" 2>/dev/null || true)
  # Left behind by a run that was killed.
  if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then rm -f "$QUEUE/pid"; rmdir "$QUEUE" 2>/dev/null; continue; fi
  [ $told = 0 ] && { echo "Waiting for another run (pid ${pid:-?})…"; told=1; }
  sleep 3
done
echo $$ > "$QUEUE/pid"
trap 'rm -f "$QUEUE/pid"; rmdir "$QUEUE" 2>/dev/null' EXIT
trap 'exit 130' INT TERM

if [ $mode = unit ]; then
  set -- pnpm test "$@"
else
  if [ $build = 1 ]; then pnpm e2e:build || exit 1; fi
  if [ $mode = open ]; then set -- --config playwright.open.config.ts; fi
  set -- pnpm e2e:run "$@"
fi

# In its own process group, so a stop reaches Playwright, which then closes its
# server. The queue is only freed once that is gone: the next run needs the port.
set -m
"$@" &
child=$!
stop() {
  trap '' INT TERM
  kill -INT -- "-$child" 2>/dev/null
  while kill -0 -- "-$child" 2>/dev/null; do sleep 0.2; done
  for _ in $(seq 1 50); do
    lsof -nP -iTCP:3210 -sTCP:LISTEN >/dev/null 2>&1 || break
    sleep 0.2
  done
  exit 130
}
trap stop INT TERM
wait "$child"
