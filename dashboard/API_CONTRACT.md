# RivetKV dashboard API contract

Status legend: **EXISTING** is implemented in RivetKV v0.2.0 and was read from
`internal/api/api.go` and `internal/cluster/router.go`. **PROPOSED** is not
implemented; the backend agent builds it to this document, and the dashboard
already has typed adapters in `src/api/proposed.ts` that treat `404` as
"not implemented" and disable the matching controls.

The dashboard calls everything same-origin under `/rivet`:
`/rivet/node/{id}/...` maps to that voter's HTTP port, `/rivet/lab/...` maps to
the lab controller. RivetKV sends no CORS headers; do not add any.

---

## 1. Existing endpoints (EXISTING)

All keys are unpadded URL-safe Base64 (`Y2l0eQ` is `city`), 1 to 4096 decoded
bytes. Query parameters may appear at most once. Mutations and reads carry
`X-Request-ID` (`<random-hex>-<counter>`) and `Cache-Control: no-store`.

| Method and path | Success | Notes |
|---|---|---|
| `GET /health` | `200 ok` | `503` when local storage or a Raft group is faulted. |
| `GET /metrics` | `200` Prometheus text | Unlabeled `rivetkv_<name> <number>` lines. |
| `GET /v1/cluster` | `200` JSON | Cluster mode only; standalone returns `404`. |
| `PUT /v1/kv/{key}?ttl=` | `204` | Raw bytes body, max 4 MiB. `ttl` is a Go duration (`30s`, `1h30m`); `0` or omitted means no expiry; negative is `400`. Optional `Idempotency-Key` (max 128 bytes). |
| `GET /v1/kv/{key}` | `200` raw bytes | `Content-Type: application/octet-stream`. `404` if absent or expired. |
| `DELETE /v1/kv/{key}` | `204` | Idempotent. |
| `GET /v1/scan?start=&end=&limit=` | `200` JSON | `start` inclusive, `end` exclusive, both Base64, both optional. `limit` 1 to 1000, default 100. |

### Status codes

| Code | Meaning | Body |
|---|---|---|
| 400 | Bad key, TTL, range, limit, duplicate query parameter or Idempotency-Key | plain text |
| 404 | Key not found (GET only) | plain text |
| 409 | `Idempotency-Key` reused for a different mutation | plain text |
| 413 | Value over 4 MiB | plain text |
| 500 | Internal failure | plain text |
| 503 | `ErrUnavailable`: no leader or no quorum within the 2.4 s routing deadline; also `/health` fault | plain text |

Error bodies are `http.Error` text, not JSON. The dashboard maps by status code
(`src/api/http.ts`) and surfaces `X-Request-ID` for log correlation.

### `GET /v1/cluster`

Values are the **answering node's local view**, not cluster truth.

```ts
interface ClusterStatus {
  cluster: string;            // -cluster name, e.g. "lab"
  node: number;               // answering node id
  quorum: number;             // floor(peers/2)+1
  groups: GroupStatus[];      // one per Raft group
}
interface GroupStatus {
  id: number; role: 'leader' | 'follower' | 'candidate';
  leader: number;             // last known leader id, 0 if unknown
  term: number; commit: number; applied: number;
  last: number;               // last log index held locally
  snapshot: number;           // snapshot base index
  healthy: boolean;           // false once the group has a fault
  match?: Record<string, number>; // leader only: replicated index per node id
}
```

Dashboard interpretation (`features/telemetry/derive.ts`): per group, the leader
is the healthy node with the **highest term** that reports `leader`. Lower-term
claimants are reported as stale. A group is unavailable when fewer than `quorum`
voters answered, electing when quorum answered but there is no leader.

### `GET /metrics`

Names the dashboard reads (counters reset on restart; in cluster mode storage
figures are summed across that node's groups): `requests_total`,
`errors_total`, `request_duration_seconds_total`, `memtable_bytes`,
`cache_bytes`, `tables`, `active_wal_bytes`, `flushes_total`,
`compactions_total`, `cache_hits_total`, `cache_misses_total`,
`bloom_negative_total`, `bloom_positive_total`, `bloom_false_positive_total`,
`raft_groups`, `raft_leaders`.

Throughput is `delta(requests_total) / delta(seconds)`. Mean latency is
`delta(request_duration_seconds_total) / delta(requests_total)`. Percentiles are
**not** available from this endpoint and the dashboard does not show them.
Only KV and scan requests are counted; `/health`, `/metrics` and `/v1/cluster`
are not.

### `GET /v1/scan` response

```json
[{"key":"Y2l0eQ","value":"S29sa2F0YQ"}]
```

Both fields are unpadded URL-safe Base64. A page may be **shorter than `limit`
while more keys exist** (8 MiB decoded cap; cluster scans merge groups). To
continue, append a zero byte to the last decoded key, re-encode, and pass it as
`start` (valid for keys shorter than 4096 bytes). Stop on an empty page.

### Behaviour the UI must respect

- In cluster mode `GET` and `SCAN` are routed through the Raft log, so reads
  cost a consensus round and fail with `503` without quorum.
- Keys route to groups by CRC32 IEEE modulo group count.
- Any node accepts any request and forwards to the group leader.

---

## 2. Proposed backend additions (PROPOSED)

Error body for every proposed endpoint:

```json
{ "error": { "code": "lab_disabled", "message": "Human readable text" } }
```

Codes: `400 invalid_request`, `403 lab_disabled`, `404 not_found`,
`409 conflict`, `422 unsupported`, `500 internal`, `503 unavailable`.

### 2.1 Capabilities

`GET /v1/admin/capabilities` on each node. Dashboard enables a feature only if
its flag is `true`.

```ts
interface NodeCapabilities {
  schema: 'rivetkv.capabilities/v1';
  events: boolean; eventStream: boolean; traces: boolean;
}
```

### 2.2 Cluster events

Node-emitted, ring-buffered (at least 1000 events), `seq` monotonic per node.

`GET /v1/events?since=<seq>&limit=<1-1000>` returns `ClusterEventPage`.
`GET /v1/events/stream` is Server-Sent Events, resumable with `Last-Event-ID`.

```
id: 1042
event: cluster_event
data: {"seq":1042,"at":"2026-01-02T10:11:12.123456789Z","node":2,"group":0,"type":"raft.leader_elected","severity":"info","message":"Node 2 elected leader at term 4","fields":{"term":4}}

event: heartbeat
data: {}
```

Heartbeat every 15 s. Types and TypeScript shapes: `src/types/events.ts`.
`raft.*` events must come from real state transitions in the consensus code, not
from polling.

### 2.3 Request traces

Instrumentation, not sampling theatre: every event is emitted by the code path
that performed it. Ring buffer of at least 500 traces per node.

- `GET /v1/traces?limit=&key=&method=&outcome=&before=` returns `TracePage`
- `GET /v1/traces/{requestId}` returns `Trace`

`requestId` equals the `X-Request-ID` header, so the Key Browser links straight
to a trace. Shapes: `src/types/trace.ts`.

Planes keep the two logs apart: `consensus` events describe the **Raft log**
(`raft_append`, `raft_replicate`, `raft_majority_ack`, `raft_commit`); `storage`
events describe the **engine WAL** (`wal_append`, `wal_sync`) and memtable or
SSTable work; `state_machine` is `apply`. `startNs` is placed by the coordinating
node relative to trace start; remote events carry the remote node's measured
duration. The dashboard never recomputes timings.

### 2.4 Lab controller (Failure Lab)

A separate loopback-only process, default `127.0.0.1:8090`, enabled by
`RIVETKV_LAB=1`. It exists because a stopped node cannot restart itself.

Safety requirements (the dashboard assumes all of them):

1. Bound to loopback and to one named Compose project (`rivetkv-cluster`).
2. Only the fixed operations below. No shell, no arbitrary command, no image or
   volume operations. Node ids are validated against the project's services.
3. Fault injection through a fixed allowlist of mechanisms (for example `tc` or
   `iptables` inside the project's containers), never user-supplied strings.
4. The Docker socket is held by the controller only, never exposed or proxied.
5. Every response reflects observed state, not the requested state.

| Method and path | Body | Success |
|---|---|---|
| `GET /v1/lab/capabilities` | none | `LabCapabilities` |
| `GET /v1/lab/state` | none | `LabState` |
| `POST /v1/lab/nodes/{id}/stop` | none | `LabState` |
| `POST /v1/lab/nodes/{id}/start` | none | `LabState` |
| `POST /v1/lab/faults` | `FaultRequest` | `201 ActiveFault` |
| `DELETE /v1/lab/faults/{id}` | none | `LabState` |
| `DELETE /v1/lab/faults` | none | `LabState` (restore connectivity) |
| `POST /v1/lab/writers` | `WriterConfig` | `201 WriterState` |
| `DELETE /v1/lab/writers/{id}` | none | `WriterState` |
| `POST /v1/lab/verify` | `{ "writerId"?: string }` | `VerifyResult` |
| `POST /v1/lab/restore` | none | `LabState` (start all, clear faults, stop writers) |

Specifics: `409 conflict` if a node is already in the requested state or a fault
overlaps; `422 unsupported` if the environment cannot apply a fault kind (the
capability flag must then be `false`). Continuous writers run **inside the
controller** so `acknowledged` and `failed` are real counts; `verify` reads
back every acknowledged key through a node and reports `missing` and
`mismatched`. Container state is read from Docker, and node role or term are
read from the nodes, never assumed. All types: `src/types/lab.ts`.

The dashboard never shows recovery as complete from a timer: recovery progress
is derived from live `/v1/cluster` polls (leader present, quorum, applied
catching up to commit) and from `LabState`.

### 2.5 Benchmark results

No endpoint is required. The harness writes JSON files conforming to
`rivetkv.benchmark/v1` (`src/types/benchmark.ts`). The dashboard imports them by
file picker or from `public/benchmarks/index.json`
(`rivetkv.benchmark.index/v1`). Rules: durations are integer nanoseconds,
memory is bytes, throughput is operations per second, percentiles
`p50Ns p95Ns p99Ns p999Ns maxNs` are measured from raw samples, `config` records
every flag that affects results, and `environment.gitDirty` must be honest.
Absent optional sections (`memory`, `cache`, `bloom`, `recovery`, `election`)
render as unavailable, never as zero.
