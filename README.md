# RivetKV

[![Verify](https://github.com/soumilibag/RivetKV/actions/workflows/ci.yml/badge.svg)](https://github.com/soumilibag/RivetKV/actions/workflows/ci.yml)
![Go 1.26](https://img.shields.io/badge/Go-1.26-007d9c)
![Raft](https://img.shields.io/badge/Raft-3_voters-d35416)

RivetKV is a Go key-value database with a custom LSM storage engine and
Raft replication. Run it on one machine to explore disk recovery, or
start three voters to see what happens to reads and writes when a leader
disappears.

[Try the replay](#inspect-a-failure-locally) · [Start a cluster](#run-a-three-node-cluster) · [Benchmarks](docs/BENCHMARKS.md) · [Failure tests](docs/TESTING.md) · [Design limits](docs/CONSENSUS.md#guarantees-and-limits)

![Recorded failover with leader replacement, loss of quorum, a rejected read and recovery](docs/media/failover.gif)

*Recorded on three local processes. The clock shows elapsed time in the
original run. Playback pauses at ten selected observations. A surviving
voter can still report itself as leader while a read fails without quorum.*

## Local measurements

**15 leader crashes under concurrent traffic.** Six clients exercised a
three-voter group. All **1,440 unique acknowledged writes** matched after
a full restart. The harness also checked 15 single-key histories and
compared the stopped replicas. It retried 475 times. The median interval
from initiating SIGKILL to observing another leader was **679 ms**.
[Inspect the test and its limits](docs/TESTING.md#repeated-leader-loss-and-consistency-checking)
· [Recorded histories](docs/measurements/failover.jsonl)

The [HTTP benchmark](docs/BENCHMARKS.md) recorded 186,476 timed requests
across 120 workload windows with no HTTP errors. These are medians of
three short runs at 1,024 keys, 128-byte values and 90% GETs on one WSL2 host.

| Clients | Standalone ops/s | Three voters ops/s | Three voters p99 |
|---:|---:|---:|---:|
| 1 | 1,207.8 | 63.4 | 28.66 ms |
| 8 | 1,726.5 | 76.0 | 129.68 ms |
| 32 | 2,015.2 | 68.6 | 541.08 ms |

The replicated path serializes proposals within a shard, including read
barriers. More concurrent clients mostly increased queueing in this test.
[Full matrix](docs/measurements/results.md) · [Raw timings](docs/measurements/samples.csv)

## How a request reaches disk

```mermaid
flowchart LR
  C["CLI or dashboard"] -->|HTTP| R["Any voter"]
  R -->|"CRC32 of key"| L["Shard leader"]
  L --> J["Local Raft journal"]
  L -->|gRPC| F1["Follower journal"]
  L -->|gRPC| F2["Follower journal"]
  J --> Q{"Majority durable?"}
  F1 --> Q
  F2 --> Q
  Q -->|Yes| A["Persist commit and apply"]
  A --> M["LSM memtable"]
  M -->|Flush| S["SSTables and compaction"]
  Q -->|Timeout| T["Retry with same request ID"]
```

- **Replication.** Each shard elects a leader on the same fixed voter set.
  Votes, log edits and commit advances append to a checksummed journal.
  Periodic checkpoints retain committed rows, retry receipts and the pending suffix.
- **Storage.** Binary keys support range scans, expiration and deletion.
  Skip lists buffer writes. Sparse indexes, Bloom filters and a block cache
  reduce disk reads. Standalone mode recovers from its WAL. Cluster mode
  rebuilds each local LSM view from durable Raft state.
- **Observability.** Inspect request timelines, storage counters, server events
  and group membership in the [dashboard](dashboard/README.md). The optional
  Failure Lab controls a dedicated local Docker project.

**Scope.** This is a local experiment with fixed membership, plaintext peer
RPCs and a 48 MiB logical state limit per voter per group. Reads commit
barriers and require a majority. Cross-shard scans have no global snapshot.
Back up stopped voters before the [one-way journal upgrade](docs/CONSENSUS.md#storage-and-replay).

## Inspect a failure locally

The [dashboard](dashboard/README.md) includes a recording of a real
three-voter run. From `dashboard/`, run `npm ci`, `npm run build` and
`npm run preview`. Open [Failure Lab](http://127.0.0.1:4173/#/failure-lab)
to step through leader failure, a rejected read without quorum and recovery.
The [landing page](http://127.0.0.1:4173/) includes a cluster replay, an
interactive write trace and measured benchmark comparisons. See the
[website guide](dashboard/README.md) for local setup and Vercel settings.
For live data, start the cluster below and run `npm run dev:live` in `dashboard/`.

| [Overview](docs/media/overview.png) | [Failure Lab](docs/media/election.png) |
|---|---|
| ![Recorded cluster throughput and voter health](docs/media/overview.png) | ![Node 2 leads after node 3 stops](docs/media/election.png) |

## Run a three-node cluster

For the dashboard's opt-in Failure Lab, use the [lab setup](docs/OBSERVABILITY.md)
instead of the normal cluster commands. The guide covers the separate
controller, event stream, request traces and measured benchmark JSON.

From Ubuntu WSL2 with Docker Compose v2 and Docker daemon access, run
the following in the repository root. Use sudo for Docker commands and
the Compose make targets if required. The first build downloads Go modules.

```sh
make cluster-up
docker compose -f compose.cluster.yaml exec -T node1 /rivetctl STATUS
docker compose -f compose.cluster.yaml exec -T node2 /rivetctl PUT city Kolkata
docker compose -f compose.cluster.yaml exec -T node3 /rivetctl GET city
curl -sS http://127.0.0.1:8081/v1/cluster
make cluster-down
```

HTTP ports are 8081, 8082 and 8083. STATUS reports local observations.
Allow a few seconds after startup for the first election. The three named
volumes survive shutdown. Use the same group count on every restart.
To try two groups on **fresh** volumes, set RIVETKV_GROUPS=2 before the
first startup. See [cluster operations](docs/DISTRIBUTED_SYSTEMS.md) for
failover, retries, offline redistribution and test commands.

## Run in Ubuntu WSL2

Use Go 1.26, Make and GCC. From the repository root, keep persistent
data on the Linux filesystem so directory sync and locking work.

```sh
make build
bin/rivetkv -data "$HOME/.local/share/rivetkv"
```

In another WSL terminal in the same repository, try a write, an ordered
scan and a deletion. Stop the server with Ctrl+C and repeat the startup
command to check persistence.

```sh
bin/rivetctl PUT city Kolkata
bin/rivetctl PUT city:temp "short lived" 30s
bin/rivetctl GET city
bin/rivetctl SCAN city cj
bin/rivetctl DELETE city:temp
bin/rivetctl HEALTH
```

Run `bin/rivetctl` alone for the interactive shell. It splits input on whitespace.
Use the one-shot command for values with spaces or HTTP for arbitrary bytes.

## Docker

With Docker Compose v2 and access to the daemon, run the following instead
of the native server. Use sudo for Docker commands if required by WSL.

```sh
make up
docker compose exec db /rivetctl PUT city Kolkata
docker compose exec db /rivetctl GET city
make down
```

The named volume persists after shutdown. Set RIVETKV_PORT to override the
loopback port. The image runs as UID 65532. The server has no authentication
or TLS and is intended for trusted local use.

## HTTP contract

Keys are unpadded URL-safe Base64. The example key `city` encodes to
`Y2l0eQ`. PUT accepts a raw body and an optional Go duration such as 5m.
Zero or omitted TTL means no expiry. Successful mutations return 204.
GET returns raw bytes or 404. DELETE is idempotent.

```sh
base=http://127.0.0.1:8080
curl -i -X PUT --data-binary Kolkata "$base/v1/kv/Y2l0eQ?ttl=5m"
curl -i "$base/v1/kv/Y2l0eQ"
curl -sS "$base/v1/scan?start=Y2l0eQ&limit=10"
curl -i -X DELETE "$base/v1/kv/Y2l0eQ"
curl -sS "$base/metrics"
```

Scans include start and exclude end. Both bounds use the key encoding.
Omit bounds for the full range. Results are a JSON array of key/value
objects, both fields Base64 encoded. A page stops at 100 entries by
default, at most 1,000, or 8 MiB of decoded data. To resume, append
a zero byte to the last decoded key and re-encode it as the next start
for keys shorter than 4 KiB. Pages have independent read views.

Match the X-Request-ID header to the JSON log on stderr. GET /health
reports storage availability. GET /metrics exposes Prometheus text
including request counts, cumulative duration, active log bytes, flushes,
compactions, cache and Bloom counters. Counters reset on restart.

## Configuration

Upgrading from RangeCairn? Point `bin/rivetkv -data` at your existing
directory after stopping the old server. The RC01 format is unchanged.
Use `rivetctl` in place of `rc`, update the metrics prefix to `rivetkv_`
and use `RIVETKV_PORT` for the Compose host port.

| Server flag | Default | Effect |
|---|---|---|
| -listen | 127.0.0.1:8080 | HTTP bind address |
| -data | data | Dedicated directory, one writer |
| -mem-bytes | 4194304 | Approximate target for each of up to two lists |
| -cache-bytes | 16777216 | Cached block payload budget, zero disables |
| -compact-after | 4 | Number of runs that triggers a full merge |
| -async | false | Skip sync before each acknowledgement, risking lost writes |
| -no-bloom | false | Skip Bloom allocation and probes |

## Engineering notes

- [Architecture and concurrency](docs/ARCHITECTURE.md)
- [Raft and snapshots](docs/CONSENSUS.md)
- [Cluster operations](docs/DISTRIBUTED_SYSTEMS.md)
- [Record layout, recovery and complexity](docs/STORAGE_ENGINE.md)
- [Tests and known limitations](docs/TESTING.md)
- [Measured baseline and reproduction](docs/BENCHMARKS.md)
- [Research and decisions](docs/DECISIONS.md)
