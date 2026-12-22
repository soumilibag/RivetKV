# RivetKV website and operations dashboard

Operations dashboard for RivetKV clusters. React, strict TypeScript, Vite,
Tailwind CSS 4, TanStack Query, Recharts and Lucide. It reads real telemetry
only: when the backend does not provide a value, the UI shows a dash.

## Website

Use Node.js 22.12+ and npm. From the repository root run

```sh
cd dashboard
npm ci
npm run dev
```

Visit http://127.0.0.1:5173/ for the site. The default development server
and production build use the recording. The interactive console starts at
`/#/overview` and the experiment opens at `/#/failure-lab`. Select the
RivetKV logo in the console to return to the landing page.

The homepage uses the same capture as the demo. Its chart reads a copy
of the [benchmark samples](../docs/measurements/samples.csv) in
`src/site/samples.csv`. The copy keeps the site build self-contained.
Run `npm test` from a full checkout to check it against the source data.

## Vercel settings

When ready to publish, import the GitHub repository as a new project
and select the **dashboard** directory as its root. Use the Vite preset,
`npm ci` to install, `npm run build` to build and `dist` for output.
No environment variables, external database, Go runtime or SPA rewrites
are needed. Leave the live proxy URLs unset. The published recording is
public, including its sample keys, trace identifiers and metrics.

After deployment check the landing page, launch the demo and reload
`/#/failure-lab` directly in a signed-out browser. The demo should say
**Read only** and should offer playback controls.

## Live dashboard

Use Node.js 22.12+ and npm. Start the normal three-voter cluster with
`make cluster-up` at the repository root. For fault injection, use
`make lab-up` **instead** and run `make lab-controller` in another terminal.
See [local lab setup](../docs/OBSERVABILITY.md) for Docker requirements,
restoration and limits. Only point the lab at a disposable test cluster.

```sh
cd dashboard
npm ci
npm run dev:live
```

Open http://127.0.0.1:5173. In Key Browser, add a key and follow its
request ID to inspect forwarding, replication and storage timings. Use
Event Logs for server events and Overview for changes between polls.
Storage Engine shows cumulative counters per voter.

The guided experiment requires one group and three voters. It starts a
writer, stops the leader, waits for a replacement and more acknowledged
writes, restarts the old leader, then isolates all voters. Once it sees
a failed write it restores the cluster and checks the original writer's
acknowledged keys. Keep the tab open. If interrupted, use Restore before
shutting down. Restore leaves test keys in the database.

## Read-only replay

No Docker or running database is needed after installing dependencies.

```sh
npm test
npm run build
npm run preview
```

For browser regression tests, stop the preview or leave it on 4173.
The test runner starts its own preview on port 4299. Run these after building.

```sh
npx playwright install chromium --only-shell
npm run test:browser
```

These tests inspect the recorded election, failed read, key pagination,
mobile layout and live API isolation. The overview and election screenshots
are written under `test-results/`. Run `python scripts/replay_gif.py` at
the repository root with Pillow and DejaVu Sans installed to regenerate
the README animation from the same captured milestones.

Open http://127.0.0.1:4173/#/failure-lab. The production build uses a
three-voter recording and hash routes. Preview has no API proxies.
Failure Lab lets you scrub between samples at presentation speed. The
other pages show the final snapshot, retained events and selected traces.
To replace the recording, run `make build` then
`python3 -B scripts/capture_demo.py` from the repository root in Linux.
The script launches fresh local processes and writes synthetic inventory
keys to a temporary cluster. Review public files before sharing any build.
The production build includes only `favicon.svg` and `replay.json` from
`public/`, alongside the compiled site assets.

## Benchmarks

The bundled results came from two short local runs at commit f679462,
with the working tree marked dirty. Reproduce the settings on Linux
from the repository root after `make build`.

```sh
python3 -B scripts/benchmark.py --seconds 4 --warmup 1 --keys 64 --clients 2 --mem-bytes 8192 --out bin/bench
python3 -B scripts/benchmark.py --replicated --seconds 4 --warmup 1 --keys 64 --clients 2 --mem-bytes 8192 --out bin/bench
```

Import the result JSON files individually or together. The live dashboard
also reads an optional `public/benchmarks/index.json` produced by the same
harness. Compare hardware, flags and sample counts before drawing conclusions.

## Connecting to nodes

The browser only calls same-origin `/rivet/node/{id}/...`; Vite proxies those to
the real servers, so no CORS configuration is needed. Defaults match
`compose.cluster.yaml` (ports 8081 to 8083). Override in `.env.local`
(see `.env.example`):

```sh
RIVETKV_NODES=1=http://127.0.0.1:8081,2=http://127.0.0.1:8082,3=http://127.0.0.1:8083
RIVETKV_LAB_URL=http://127.0.0.1:8090
```

Node IDs must equal each voter's `-node` value. Keep Vite and the
controller on loopback. The [API contract](API_CONTRACT.md) describes
the node and controller endpoints.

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
- Overview latency is a mean from counters. Benchmark percentiles describe
  only the selected workload. Trace stages can overlap.
