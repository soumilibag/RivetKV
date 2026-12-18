# Dashboard backend

From Ubuntu WSL2 with Go, Python 3.10+, Make and local Docker Compose v2.
The endpoints implement [the dashboard contract](../dashboard/API_CONTRACT.md).
No browser gets Docker credentials. Use only in a trusted local environment.

## Node endpoints

Rebuild the server to use the new endpoints. A normal cluster includes
telemetry without any fault-control privileges. Standalone uses node ID 1.
A request's X-Request-ID belongs to the HTTP voter contacted by the client.

```sh
base=http://127.0.0.1:8081
curl -s "$base/v1/admin/capabilities"
curl -s "$base/v1/events?since=0&limit=10"
curl -N "$base/v1/events/stream"
curl -i -X PUT --data-binary example "$base/v1/kv/Y2l0eQ"
curl -s "$base/v1/traces?method=PUT&key=Y2l0eQ"
```

Append the returned request ID to /v1/traces/ for details. Use next as
the opaque before cursor for older trace summaries. The last 512 traces
and 1,024 events are process-local. Events use sequence numbers seeded
from the node clock at startup. Compare oldest against the last processed
sequence and handle restarts. SSE takes Last-Event-ID and emits 15-second
heartbeats. Traces can expose keys and idempotency tokens. No values are
stored in the trace history.

Remote execution spans use the coordinator's RPC send time as their
origin and the leader's measured durations. They are approximate placements,
not synchronized clocks. The leader_forward span includes the network trip
and remote work. Nested durations must not be added together. A majority
acknowledgement records reaching quorum. A replication span measures a
successful peer round trip. Local WAL sync appears only when performed.
SSTable and memtable scan spans cover cursor initialization. Background
flush and compaction are node events independent of the request lifetime.

## Optional isolated lab

Use a dedicated disposable project. The lab shares the default Compose
project name and ports with normal cluster mode. Stop the normal project
first and avoid reusing valuable volumes for experiments. Do not run
against someone else's working cluster. The override adds NET_ADMIN and
traffic tools to the test containers only. Use sudo for these three Make
targets when the WSL account lacks local Docker access.

```sh
make lab-up
make lab-controller
```

Keep the controller in the foreground. In a second terminal run the
dashboard on 127.0.0.1:5173. The lab controller listens only on
127.0.0.1:8090. The Make target explicitly sets RIVETKV_LAB=1. The
controller declines requests without the flag and validates local Host,
Origin, project, service, image, network and opt-in container labels.
It uses the fixed local Docker socket via the Docker CLI. Never publish
its port or proxy it to a public network.

```sh
lab=http://127.0.0.1:8090/v1/lab
curl -s "$lab/capabilities"
curl -s "$lab/state"
curl -s -X POST "$lab/restore"
```

Restore before closing, then Ctrl+C the controller and run make lab-down.
Controller history is in memory. If killed abruptly with faults active,
tear down the lab containers with make lab-down and recreate them.
Named data volumes survive. This also clears container network rules.
A successful restore reports observed process state. Inspect /v1/cluster
to confirm election and catch-up, then verify acknowledged writes.

- Latency uses Linux netem on container eth0, 1–3000 ms, jitter up to the
  configured delay. Loss is a percentage above zero through 100. These
  affect client replies as well as replication. Unsupported kernels may
  disable controls. A partition blocks outgoing TCP traffic to port 9090
  across all specified sides, preserving HTTP observability.
- Use all three IDs once in partition sides. Clear overlapping faults before
  stopping a voter. Repeated start and stop requests return 409.
- One active writer, 1–100 requested writes per second, prefix up to 48
  UTF-8 bytes, values up to 64 KiB. The writer is serial and stops at
  5,000 attempts or its 4 MiB estimated workload budget. Rate is a ceiling.
  Verification snapshots acknowledged keys. Expired keys count as missing.
  Large verifications can exceed the deadline and return 503. Never infer
  data loss solely from a timeout.

## Benchmark files

```sh
TMPDIR=/var/tmp make benchmark-json
TMPDIR=/var/tmp make benchmark-json BENCH_FLAGS="--replicated --groups 2 --clients 4 --seconds 5"
python3 -B scripts/benchmark.py --help
```

Import a run from bin/benchmarks with the dashboard file picker. An index
is generated alongside results. Each run starts fresh native processes on
loopback, preloads the keyspace, warms up, and measures read, write, mixed
and scan workloads in that order. Clients use persistent HTTP connections.
Percentiles use nearest rank on successful requests. Throughput counts
successes per elapsed second. Errors count separately. Use identical settings
and repeated runs for comparisons. The environment describes the WSL guest.
Set TMPDIR to disk-backed storage when measuring synchronous persistence.
No estimated election, memory or recovery series are inserted.
