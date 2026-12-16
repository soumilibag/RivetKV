#!/usr/bin/env bash
set -euo pipefail
dir=$(mktemp -d)
port=${RIVETKV_TEST_PORT:-18081}
url=http://127.0.0.1:$port
pid=""
cleanup() {
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" || true; fi
  rm -rf -- "$dir"
}
trap cleanup EXIT
start() {
  bin/rivetkv -listen "127.0.0.1:$port" -data "$dir" -mem-bytes 128 -compact-after 2 &
  pid=$!
  for _ in {1..100}; do
    kill -0 "$pid" || return 1
    if curl -fs "$url/health" >/dev/null; then return; fi
    sleep .05
  done
  return 1
}
rivetctl() { bin/rivetctl -url "$url" "$@"; }
start
rivetctl PUT alpha "hello world"
rivetctl PUT beta 2
rivetctl DELETE beta
rivetctl PUT gamma 3 1h
rivetctl PUT omega 4
kill -TERM "$pid"
wait "$pid"
pid=""
start
[[ $(rivetctl GET alpha) == "hello world" ]]
[[ $(rivetctl SCAN alpha omega) == $'"alpha"\t"hello world"\n"gamma"\t"3"' ]]
printf 'GET gamma\nQUIT\n' | rivetctl | grep -q 'rivetctl> 3'
curl -fsS "$url/metrics" | grep 'rivetkv_requests_total'
echo "HTTP restart smoke passed"
