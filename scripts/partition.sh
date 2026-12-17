#!/usr/bin/env bash
# Only manipulate this throwaway stack. Existing user clusters are untouched.
set -euo pipefail
project="rivetkv_partition_${RANDOM}_$$"
export RIVETKV_PORT_1=19881 RIVETKV_PORT_2=19882 RIVETKV_PORT_3=19883 RIVETKV_GROUPS=1
stack() { docker compose -p "$project" -f compose.cluster.yaml "$@"; }
cli() { local node=$1; shift; stack exec -T "node$node" /rivetctl "$@"; }
cleanup() { stack down -v --timeout 5; }
trap cleanup EXIT
stack build node1
stack up --no-build -d --wait --wait-timeout 60
cli 1 PUT before partition
old=$(cli 1 STATUS | python3 -c 'import json,sys; print(json.load(sys.stdin)["groups"][0]["leader"])')
[[ "$old" =~ ^[123]$ ]]
other=$((old % 3 + 1))
victim=$(stack ps -q "node$old")
network="${project}_default"
echo "Isolating voter $old from both peers"
docker network disconnect "$network" "$victim"
# Allow established connections to time out and the majority to elect.
sleep 3
cli "$other" PUT after election
if output=$(cli "$old" GET before 2>&1); then echo "minority read succeeded"; exit 1; fi
grep -q '503' <<<"$output"
if output=$(cli "$old" PUT rejected minority 2>&1); then echo "minority write succeeded"; exit 1; fi
grep -q '503' <<<"$output"
docker network connect --alias "node$old" "$network" "$victim"
for i in {1..25}; do
  if [[ $(cli "$old" GET after) == election ]]; then break; fi
  sleep 1
done
[[ $(cli "$old" GET before) == partition ]]
[[ $(cli "$old" GET after) == election ]]
if output=$(cli "$old" GET rejected 2>&1); then echo "minority write survived"; exit 1; fi
grep -q '404' <<<"$output"
echo 'Docker majority election, minority rejection and partition healing passed'
