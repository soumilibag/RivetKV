#!/usr/bin/env bash
set -euo pipefail
dir=$(mktemp -d)
port=${RC_TEST_PORT:-18081}
url=http://127.0.0.1:$port
pid=""
cleanup() {
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" || true; fi
  rm -rf -- "$dir"
}
trap cleanup EXIT
start() {
  bin/rangecairn -listen "127.0.0.1:$port" -data "$dir" -mem-bytes 128 -compact-after 2 &
  pid=$!
  for _ in {1..100}; do
    kill -0 "$pid" || return 1
    if curl -fs "$url/health" >/dev/null; then return; fi
    sleep .05
  done
  return 1
}
rc() { bin/rc -url "$url" "$@"; }
start
rc PUT alpha "hello world"
rc PUT beta 2
rc DELETE beta
rc PUT gamma 3 1h
rc PUT omega 4
kill -TERM "$pid"
wait "$pid"
pid=""
start
[[ $(rc GET alpha) == "hello world" ]]
[[ $(rc SCAN alpha omega) == $'"alpha"\t"hello world"\n"gamma"\t"3"' ]]
printf 'GET gamma\nQUIT\n' | rc | grep -q 'rc> 3'
curl -fsS "$url/metrics" | grep 'rangecairn_requests_total'
echo "HTTP restart smoke passed"
