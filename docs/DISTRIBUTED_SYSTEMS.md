# Cluster operations

Use a trusted Linux or WSL2 environment. The local Compose example publishes
only HTTP on loopback. Voter IDs 1–3 correspond to ports 8081–8083.
The internal gRPC port is 9090. Keep the data volumes and ordered peer list
stable. Never point cluster mode at standalone storage.

## Try failover

```sh
make build
make cluster-up
endpoints=http://127.0.0.1:8081,http://127.0.0.1:8082,http://127.0.0.1:8083
bin/rivetctl -url "$endpoints" PUT demo before
bin/rivetctl -url "$endpoints" STATUS
```

For a one-group cluster, use the reported leader ID in place of 2 below.
The example stops only that Compose service. Wait for a replacement leader
before continuing if necessary.

```sh
docker compose -f compose.cluster.yaml stop node2
bin/rivetctl -url "$endpoints" PUT demo after
bin/rivetctl -url "$endpoints" GET demo
docker compose -f compose.cluster.yaml start node2
curl -sS http://127.0.0.1:8082/v1/cluster
make cluster-down
```

The status response lists local role, last known leader ID (zero when
unknown), term, last log index, commit, applied and snapshot indexes.
The leader also reports match indexes. Check convergence after pausing
writes. Even GET and SCAN advance the log. Health tests local readiness.
Metrics add rivetkv_raft_groups and rivetkv_raft_leaders.

## Routing and retries

All voters use CRC32 IEEE of the binary key modulo group count. This
makes routing deterministic and simple. Changing the divisor moves keys,
so the group count is bound to persisted state. A range scan queries
all groups, merges results in byte order and may return a short page.
There is no automatic failover between different groups.

When the URL list contains multiple replicas, rivetctl tries up to four
times on transport failure or 503 with waits of 50, 100 and 200 ms.
A server also retries routing with bounded backoff. The leader applies
the first committed mutation for an ID. Repeating it returns success,
even after a newer write to that key. A different payload or TTL for the
same ID within a group returns 409. For application retries across calls,
supply a globally unique Idempotency-Key (up to 128 bytes) and reuse it
only for the exact same request. X-Request-ID identifies the HTTP attempt.
Standalone mode does not deduplicate mutations.

```sh
curl -i -X PUT -H 'Idempotency-Key: demo-001' --data-binary first \
  http://127.0.0.1:8081/v1/kv/ZGVtbw
```

## Native configuration and offline redistribution

For a native cluster use a separate terminal per voter, with i set to
1, 2 and 3 respectively. Choose an empty private Linux data root.

```sh
root="$HOME/rivetkv-lab"
peers=127.0.0.1:9091,127.0.0.1:9092,127.0.0.1:9093
i=1
bin/rivetkv -cluster lab -node "$i" -peers "$peers" -groups 1 \
  -listen "127.0.0.1:808$i" -rpc "127.0.0.1:909$i" -data "$root/$i"
```

The peer list sets replication factor (odd, at least three). Groups default
to one, maximum 32. Snapshot frequency defaults to 64 committed entries
in native mode, 32 in Compose. Buffers and cache budgets are per group.
The identity binds cluster name, group count and exact ordered addresses.

Stop clients, wait for identical applied and last indexes across all voters
in each group and cleanly stop all servers. With the same root and peers
variables as above, copy to a new destination.

```sh
bin/reshard -cluster lab -peers "$peers" -groups 1 \
  -sources "$root/1,$root/2,$root/3" -new-cluster expanded \
  -new-groups 4 -out "$root/expanded"
```

Require a successful exit and the COMPLETE marker. Restart each voter
using the same command with -cluster expanded, -groups 4 and
-data "$root/expanded/$i". Validate the new cluster before switching
clients. Keep the old directories offline. Do not run both generations.
Returning to the original files after new writes would discard those
writes. The tool locks all sources and rejects running, divergent or
uncommitted replicas, colliding request IDs and existing destinations.
An interrupted output directory must never be used. This is offline
logical redistribution with the original voter set.

## Reproducible checks

- `make vet test test-race smoke` checks standalone behavior, the protocol
  core, 10 seeded delivery schedules and live in-process gRPC voters.
- `make cluster-test` needs Python 3. It kills actual child processes,
  verifies 60 concurrent writes, snapshot transfer, majority loss, stale
  suffix replacement, TTL and retries across restarts, then migrates
  two groups to four. Set RIVETKV_GROUPS=1 to start with one.
- `bash scripts/partition.sh` uses an isolated temporary Compose project
  on ports 19881–19883. It disconnects the elected leader from the test
  network, checks majority writes and minority 503s, reconnects it, verifies
  the data and removes that temporary stack and its volumes.
- Generated Go bindings are checked in. To regenerate use protoc with
  protoc-gen-go v1.36.11 and protoc-gen-go-grpc v1.6.1 on PATH.

```sh
protoc --go_out=. --go_opt=paths=source_relative \
  --go-grpc_out=. --go-grpc_opt=paths=source_relative internal/wire/raft.proto
```
