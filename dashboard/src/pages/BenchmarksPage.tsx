import {parseRun} from '../api/benchmark';
import { useEffect, useState } from 'react';
import { PageHeader } from '../components/PageHeader';
import { Panel } from '../components/ui/Panel';
import { Button } from '../components/ui/Button';
import {
  BENCHMARK_INDEX_SCHEMA,
  type BenchmarkRun,
  type BenchmarkIndex,
  type BenchmarkWorkload,
} from '../types/benchmark';
import single from '../data/standalone.json';
import replicated from '../data/replicated.json';
import { duration } from './InspectorPages';

const metrics = {
  rate: 'Throughput',
  p50Ns: 'p50',
  p95Ns: 'p95',
  p99Ns: 'p99',
  p999Ns: 'p99.9',
  maxNs: 'Max',
};
type Metric = keyof typeof metrics;
const defaults = [parseRun(single), parseRun(replicated)];
async function indexed() {
  if (import.meta.env.PROD || import.meta.env.MODE !== 'live') return [];
  const res = await fetch('/benchmarks/index.json');
  if (res.status === 404 || res.headers.get('content-type')?.includes('html')) return [];
  const index = (await res.json()) as BenchmarkIndex;
  if (index.schema !== BENCHMARK_INDEX_SCHEMA) throw Error();
  return Promise.all(
    index.results.map(async (item) => {
      if (typeof item.file !== 'string' || !/^[-\w.]+\.json$/.test(item.file)) throw Error();
      return parseRun(await (await fetch('/benchmarks/' + item.file)).json());
    }),
  );
}
function download(r: BenchmarkRun, csv: boolean) {
  const content = csv
    ? [
        'operation,operations,errors,ops_per_s,p50_ns,p95_ns,p99_ns,p999_ns,max_ns',
        ...r.workloads.map((w) =>
          [
            w.operation,
            w.operations,
            w.errors,
            w.throughputOpsPerSecond,
            w.latency.p50Ns,
            w.latency.p95Ns,
            w.latency.p99Ns,
            w.latency.p999Ns,
            w.latency.maxNs,
          ].join(','),
        ),
      ].join('\n')
    : JSON.stringify(r, null, 2);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: csv ? 'text/csv' : 'application/json' }));
  a.download = r.id + (csv ? '.csv' : '.json');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export function BenchmarksPage() {
  const [runs, setRuns] = useState(defaults);
  const [ids, choose] = useState(defaults.map((r) => r.id));
  const [metric, setMetric] = useState<Metric>('rate');
  const [error, warn] = useState('');
  function merge(extra: BenchmarkRun[]) {
    setRuns((prev) => Array.from(new Map([...prev, ...extra].map((r) => [r.id, r])).values()));
  }
  useEffect(() => {
    void indexed()
      .then(merge)
      .catch(() => warn('Could not load local benchmark index.'));
  }, []);
  const pair = ids.map((id) => runs.find((r) => r.id === id)!);
  const measure = (w: BenchmarkWorkload) =>
    metric === 'rate' ? w.throughputOpsPerSecond : w.latency[metric];
  const workloads = pair.flatMap((r) => r.workloads);
  const max = Math.max(1, ...workloads.map(measure));
  const names = [...new Set(workloads.map((w) => w.name))];
  return (
    <>
      <PageHeader
        title="Benchmarks"
        description="Compare measured runs. Imported files stay in this tab."
        actions={
          <label className="action cursor-pointer focus-within:underline">
            Import JSON
            <input
              type="file"
              className="sr-only"
              accept=".json"
              multiple
              onChange={async (e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                try {
                  const added = await Promise.all(
                    files.map(async (f) => parseRun(JSON.parse(await f.text()))),
                  );
                  merge(added);
                  choose((prev) => [added[0]?.id ?? prev[0]!, added[1]?.id ?? prev[1]!]);
                  warn('');
                } catch {
                  warn('Could not import the selection. Choose RivetKV benchmark v1 JSON files.');
                }
              }}
            />
          </label>
        }
      />
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      <div className="mb-3 grid gap-3 md:grid-cols-2">
        {pair.map((r, i) => (
          <Panel
            key={i}
            title={(i ? 'B' : 'A') + ' · ' + r.name}
            actions={
              <div className="flex gap-3">
                {['JSON', 'CSV'].map((t) => (
                  <button key={t} className="action" onClick={() => download(r, t === 'CSV')}>
                    {t}
                  </button>
                ))}
              </div>
            }
          >
            <select
              aria-label={'Run ' + (i ? 'B' : 'A')}
              className="field w-full"
              value={r.id}
              onChange={(e) => choose(ids.map((id, j) => (i === j ? e.target.value : id)))}
            >
              {runs.map((run) => (
                <option key={run.id} value={run.id}>
                  {run.name} · {run.createdAt.slice(0, 10)} · {run.id.slice(0, 8)}
                </option>
              ))}
            </select>
            <p className="note">
              {r.config.nodes} node(s) · {r.config.clientConcurrency} clients · {r.config.valueBytes} B values
              · {r.config.durationSeconds}s per workload
            </p>
            <details className="mt-2">
              <summary className="cursor-pointer text-fg-muted">Configuration and environment</summary>
              <pre className="mt-2 overflow-auto bg-canvas p-3 text-xs">
                {JSON.stringify({ ...r, workloads: undefined }, null, 2)}
              </pre>
            </details>
          </Panel>
        ))}
      </div>
      <Panel
        title={metric === 'rate' ? 'Operations per second' : 'Latency · ' + metrics[metric]}
        actions={
          <div className="flex flex-wrap gap-1">
            {(Object.keys(metrics) as Metric[]).map((k) => (
              <Button key={k} variant={metric === k ? 'primary' : 'neutral'} onClick={() => setMetric(k)}>
                {metrics[k]}
              </Button>
            ))}
          </div>
        }
      >
        <div className="grid gap-5 sm:grid-cols-2">
          {names.map((name) => (
            <div key={name}>
              <h3 className="mb-2 font-semibold capitalize">{name}</h3>
              {pair.map((r, i) => {
                const w = r.workloads.find((w) => w.name === name);
                return (
                  <div key={i} className="my-1 grid grid-cols-[16px_1fr_90px] items-center font-mono text-xs">
                    <span>{i ? 'B' : 'A'}</span>
                    <span className="track">
                      {w && measure(w) > 0 && (
                        <i
                          style={{
                            width: (100 * measure(w)) / max + '%',
                            background: i ? '#68b6d9' : 'var(--color-rivet)',
                          }}
                        />
                      )}
                    </span>
                    <span className="text-right">
                      {!w
                        ? '—'
                        : metric === 'rate'
                          ? measure(w).toLocaleString('en', { maximumFractionDigits: 1 })
                          : duration(measure(w))}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <p className="note">
          The included runs use a small local dataset. Short samples make tail percentiles noisy. Check the
          configuration before comparing results.
        </p>
      </Panel>
      <div className="mt-3">
        <Panel title="Workload results" flush>
          <div className="scroller">
            <table className="gridtable">
              <thead>
                <tr>
                  {[
                    'Run',
                    'Workload',
                    'Operations',
                    'Errors',
                    'Ops/s',
                    'p50',
                    'p95',
                    'p99',
                    'p99.9',
                    'Max',
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pair.map((r, i) =>
                  r.workloads.map((w, j) => (
                    <tr key={i + '-' + j}>
                      <td>{i ? 'B' : 'A'}</td>
                      <td>{w.name}</td>
                      <td>{w.operations}</td>
                      <td className={w.errors ? 'text-bad' : 'text-ok'}>{w.errors}</td>
                      <td>{w.throughputOpsPerSecond.toFixed(1)}</td>
                      {[
                        w.latency.p50Ns,
                        w.latency.p95Ns,
                        w.latency.p99Ns,
                        w.latency.p999Ns,
                        w.latency.maxNs,
                      ].map((v, k) => (
                        <td key={k}>{duration(v)}</td>
                      ))}
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </>
  );
}
