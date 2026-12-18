# RivetKV dashboard

Operations dashboard for RivetKV clusters. React, strict TypeScript, Vite,
Tailwind CSS 4, TanStack Query, Recharts and Lucide. It reads real telemetry
only: when the backend does not provide a value, the UI shows a dash.

## Run

Requires Node.js 20 or newer and a running cluster (`make cluster-up` in the
repository root).

```sh
cd dashboard
npm install
npm run dev        # http://127.0.0.1:5173
npm run typecheck
npm run build      # typecheck, then production build into dist/
npm run preview    # serves dist/ on 4173 with the same proxy
```

## Connecting to nodes

The browser only calls same-origin `/rivet/node/{id}/...`; Vite proxies those to
the real servers, so no CORS configuration is needed. Defaults match
`compose.cluster.yaml` (ports 8081 to 8083). Override in `.env.local`
(see `.env.example`):

```sh
RIVETKV_NODES=1=http://127.0.0.1:8081,2=http://127.0.0.1:8082,3=http://127.0.0.1:8083
RIVETKV_LAB_URL=http://127.0.0.1:8090
```

Node ids must equal each voter's `-node` value. The proxy exists only under
`vite` and `vite preview`; to host `dist/` elsewhere, route the same `/rivet`
paths with your reverse proxy.

## Layout

```
src/api/        fetch wrapper, existing-endpoint clients, proposed adapters
src/types/      existing API types, proposed schemas, telemetry types
src/features/   telemetry polling and derivation, overview widgets
src/layouts/    app shell, sidebar, top bar, navigation list
src/pages/      route pages
src/components/ reusable UI primitives
```

Telemetry is one cancellable poll of every node (`/health`, `/v1/cluster`,
`/metrics`). Rates and change events are derived from consecutive snapshots and
kept in memory for this tab only. Default interval 3 s; pausing and manual
refresh are in the top bar. Polling stops while the tab is hidden.

## Status

| Phase | Scope | State |
|---|---|---|
| 1 | Setup, design system, shell, API client, types, API contract, Overview | Done |
| 2 | Cluster topology, node inspector, Key Browser | Done |
| 3 | Failure Lab, Request Explorer | Next |
| 4 | Storage Engine, Benchmarks, Event Logs, Settings | Planned |
| 5 | Tests, validation, polish | Planned |

Pages from later phases are routable but show a "Not built yet" notice with no
controls. Features that need backend work are specified in
[API_CONTRACT.md](API_CONTRACT.md).

## Cluster and Key Browser notes

- The topology draws one Raft group at a time. With several groups, a node by
  group matrix selects which group is drawn. Replication bars use the leader's
  own `match` indexes, so they are absent until a leader reports.
- Shard ownership is derived from the documented routing rule (CRC32 modulo
  group count) and fixed membership; the API exposes nothing richer.
- Key search is by prefix or range, translated to the scan API's `start` and
  `end`. Keys and values are bytes: text, JSON, hex and Base64 views, and hex
  input, are supported. Pages may be shorter than the page size, so an empty
  page marks the end of a range.
- TTL is write-only in the API; the browser can set it but cannot display it.
  Editing a value without a TTL removes any expiry.

## Known limits

- Availability is inferred from what reachable nodes report about themselves. A
  partitioned old leader can still claim leadership; the dashboard prefers the
  highest term and flags older claims as stale.
- Storage tiles sum reachable nodes, so a node going down lowers the sum. Pick a
  single node in the top bar for per-node figures.
- Latency is a mean from counters. Percentiles need the proposed benchmark or
  tracing support.
