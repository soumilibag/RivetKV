import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Activity, Database, Layers, HardDrive, FileClock } from 'lucide-react';
import { recorded } from '../api/recording';
import { fetchEvents, eventStreamUrl, fetchTrace, fetchTraces } from '../api/proposed';
import { PageHeader } from '../components/PageHeader';
import { Panel } from '../components/ui/Panel';
import { Button } from '../components/ui/Button';
import { StatTile } from '../components/ui/StatTile';
import { NODES } from '../config/nodes';
import { useTelemetry } from '../features/telemetry/TelemetryProvider';
import { sumMetric } from '../features/telemetry/derive';
import { useSettings, REFRESH_OPTIONS } from '../hooks/useSettings';
import type { MetricKey } from '../types/telemetry';
import type { Trace, TraceSummary } from '../types/trace';
import type { ClusterEvent } from '../types/events';
import { base64UrlToBytes } from '../utils/base64';
import { previewBytes } from '../utils/bytes';
import { formatBytes } from '../utils/format';

export const duration = (ns: number) =>
  ns >= 1e9
    ? (ns / 1e9).toFixed(2) + ' s'
    : ns >= 1e6
      ? (ns / 1e6).toFixed(2) + ' ms'
      : ns >= 1000
        ? (ns / 1000).toFixed(1) + ' µs'
        : ns + ' ns';
const clock = (s: string) => new Date(s).toISOString().slice(11, 23);
const label = (t: TraceSummary) => (t.key ? previewBytes(base64UrlToBytes(t.key)) : 'All keys');

function useFeed(kind: 'events' | 'traces') {
  const { scope, refreshMs } = useSettings();
  const { updatedAt } = useTelemetry();
  const q = useQuery({
    queryKey: ['feed', kind, scope],
    retry: false,
    staleTime: recorded ? Infinity : 0,
    queryFn: async ({ signal }) => {
      const results = await Promise.allSettled(
        NODES.filter((n) => scope === 'all' || scope === n.id).map(async (n) => {
          if (kind === 'events') {
            const page = await fetchEvents(n, 0, 1000, signal);
            if (!page.available) throw Error(page.reason);
            const events=page.value.events;
            if (events.length===1000){
              const tail=await fetchEvents(n,page.value.next,1000,signal);
              if(!tail.available)throw Error(tail.reason);
              events.push(...tail.value.events);
            }
            return { events, traces: [] };
          }
          const page = await fetchTraces(n, new URLSearchParams({ limit: '512' }), signal);
          if (!page.available) throw Error(page.reason);
          return { traces: page.value.traces, events: [] };
        }),
      );
      const events: ClusterEvent[] = [],
        traces: TraceSummary[] = [];
      let failed = 0;
      for (const r of results) {
        if (r.status === 'fulfilled') {
          events.push(...r.value.events);
          traces.push(...r.value.traces);
        } else failed++;
      }
      return {
        events: events.sort((a, b) => b.at.localeCompare(a.at)),
        traces: traces.sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
        failed,
      };
    },
  });
  const refetch = q.refetch;
  useEffect(() => {
    if (!recorded && updatedAt) void refetch({cancelRefetch:false});
  }, [refetch, updatedAt]);
  useEffect(() => {
    if (recorded || kind !== 'events' || !refreshMs) return;
    let timer: number | undefined;
    const streams = NODES.filter((n) => scope === 'all' || scope === n.id).map((n) => {
      const source = new EventSource(eventStreamUrl(n));
      source.addEventListener('cluster_event', () => {
        if (timer === undefined)
          timer = window.setTimeout(() => {
            timer = undefined;
            void refetch({cancelRefetch:false});
          }, 300);
      });
      return source;
    });
    return () => {
      streams.forEach((s) => s.close());
      clearTimeout(timer);
    };
  }, [scope, kind, refreshMs, refetch]);
  return q;
}

export function EventsPage() {
  const { data, isPending } = useFeed('events');
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState('');
  const rows =
    data?.events.filter(
      (e) =>
        e.type.startsWith(kind) && (e.type + ' ' + e.message).toLowerCase().includes(filter.toLowerCase()),
    ) ?? [];
  return (
    <>
      <PageHeader
        title="Event logs"
        description={
          recorded
            ? 'Recorded transitions from all active processes, in UTC.'
            : 'Server events streamed from each selected voter, in UTC.'
        }
      />
      <Panel
        title={rows.length + ' events'}
        actions={
          <Button
            onClick={() => {
              setKind('');
              setFilter('');
            }}
          >
            Reset
          </Button>
        }
      >
        <div className="toolbar">
          <input
            className="field grow"
            placeholder="Filter by event or message"
            aria-label="Find events"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <select
            className="field"
            aria-label="Subsystem"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
          >
            {['', 'raft', 'storage', 'node'].map((k) => (
              <option key={k} value={k}>
                {k || 'All subsystems'}
              </option>
            ))}
          </select>
        </div>
        {!!data?.failed && <p className="note">Missing event history from {data.failed} voter(s).</p>}
        {!rows.length ? (
          <p className="note">{isPending ? 'Loading events…' : 'No matching events.'}</p>
        ) : (
          <div className="scroller">
            <table className="gridtable">
              <thead>
                <tr>
                  <th>UTC</th>
                  <th>Voter</th>
                  <th>Group</th>
                  <th>Event</th>
                  <th>Message</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.node + '-' + e.seq}>
                    <td title={e.at}>{clock(e.at)}</td>
                    <td>Node {e.node}</td>
                    <td>{e.group ?? '—'}</td>
                    <td className={e.type.startsWith('raft') ? 'text-rivet-strong' : 'text-ok'}>{e.type}</td>
                    <td className="font-sans">{e.message}</td>
                    <td>
                      {Object.entries(e.fields ?? {})
                        .map(([k, v]) => k + ' ' + v)
                        .join(' · ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}

const colors = {
  client: '#a2a9bb',
  routing: '#a49cea',
  consensus: '#fb873f',
  state_machine: '#48c8af',
  storage: '#69ade9',
};
function Waterfall({ trace: t }: { trace: Trace }) {
  return (
    <Panel
      title={t.method + ' · ' + label(t)}
      description={t.requestId}
      actions={<span className="font-mono text-rivet-strong">{duration(t.durationNs)}</span>}
    >
      <div className="toolbar text-fg-muted">
        <span>HTTP {t.httpStatus}</span>
        <span>Node {t.node}</span>
        <span>{clock(t.startedAt)} UTC</span>
        <span>{t.events.length} stages</span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 py-3 text-xs">
        {Object.entries(colors).map(([k, v]) => (
          <span key={k} style={{ color: v }}>
            ● {k.replace('_', ' ')}
          </span>
        ))}
      </div>
      {t.events.map((e) => (
        <details key={e.seq} className="border-t border-line">
          <summary className="trace-row">
            <span className="font-mono" style={{ color: colors[e.plane] }}>
              {e.stage}
            </span>
            <span className="text-fg-muted">N{e.node}</span>
            <span className="track">
              <i
                style={{
                  background: colors[e.plane],
                  left: Math.min(99, (100 * e.startNs) / Math.max(1, t.durationNs)) + '%',
                  width: (100 * (e.durationNs ?? 0)) / Math.max(1, t.durationNs) + '%',
                }}
              />
            </span>
            <span className="text-right font-mono">{e.durationNs ? duration(e.durationNs) : '•'}</span>
          </summary>
          <div className="bg-canvas p-3 font-mono text-xs break-all">
            {e.outcome} · start +{duration(e.startNs)} · {e.group == null ? 'HTTP' : 'group ' + e.group}{' '}
            {Object.entries(e.attrs ?? {})
              .map(([k, v]) => ' · ' + k + ' ' + v)
              .join('')}
          </div>
        </details>
      ))}
      <p className="note">
        Select a stage for timing and metadata. Remote offsets are approximate. Nested durations overlap.
      </p>
    </Panel>
  );
}

export function RequestsPage() {
  const { data, isPending } = useFeed('traces');
  const [params, setParams] = useSearchParams();
  const [method, setMethod] = useState('');
  const [search, setSearch] = useState('');
  const [errors, setErrors] = useState(false);
  const rows = (data?.traces ?? []).filter(
    (t) =>
      (!method || method === t.method) &&
      (!errors || t.outcome === 'error') &&
      (t.requestId + ' ' + label(t)).toLowerCase().includes(search.toLowerCase()),
  );
  const id = params.get('id');
  const active = id
    ? { requestId: id, node: Number(params.get('node')) }
    : (rows.find((t) => t.method === 'PUT') ?? rows[0]);
  const q = useQuery({
    queryKey: ['trace', active?.node, active?.requestId],
    enabled: !!active,
    staleTime: Infinity,
    retry: false,
    queryFn: async ({ signal }) => {
      const node = NODES.find((n) => n.id === active?.node);
      if (!node || !active) throw Error('Unknown voter');
      const result = await fetchTrace(node, active.requestId, signal);
      if (!result.available) throw Error(result.reason);
      return result.value;
    },
  });
  return (
    <>
      <PageHeader
        title="Request explorer"
        description="Follow a request through the coordinator, quorum and storage engine."
        actions={
          <Link className="action" to="/keys">
            Browse keys
          </Link>
        }
      />
      <div className="toolbar">
        <input
          aria-label="Filter traces"
          className="field grow"
          placeholder="Find a key or request ID"
          value={search}
          onChange={(e) => {
            setParams({});
            setSearch(e.target.value);
          }}
        />
        <select
          className="field"
          aria-label="Method"
          value={method}
          onChange={(e) => {
            setParams({});
            setMethod(e.target.value);
          }}
        >
          {['', 'PUT', 'GET', 'DELETE', 'SCAN'].map((m) => (
            <option value={m} key={m}>
              {m || 'All methods'}
            </option>
          ))}
        </select>
        <label>
          <input
            type="checkbox"
            checked={errors}
            onChange={(e) => {
              setParams({});
              setErrors(e.target.checked);
            }}
          />{' '}
          Errors only
        </label>
      </div>
      {!!data?.failed && <p className="note">Trace history unavailable on {data.failed} voter(s).</p>}
      <div className="grid gap-3 xl:grid-cols-[minmax(19rem,34%)_1fr]">
        <Panel title={rows.length + ' requests'} flush>
          <div className="max-h-72 overflow-auto xl:max-h-[68vh]">
            {!rows.length && (
              <p className="note p-4">
                {isPending ? 'Loading…' : 'No matches. Read or write a key to create a trace.'}
              </p>
            )}
            {rows.map((t) => (
              <button
                key={t.requestId}
                onClick={() => setParams({ id: t.requestId, node: String(t.node) })}
                className={
                  'block w-full border-b border-line px-3 py-2 text-left hover:bg-raised ' +
                  (active?.requestId === t.requestId ? 'bg-raised border-l-2 border-l-rivet' : '')
                }
              >
                <span className="flex items-center gap-2 font-mono">
                  <b className={t.outcome === 'error' ? 'text-bad' : 'text-rivet-strong'}>{t.method}</b>
                  <span className="truncate">{label(t)}</span>
                  <span className="ml-auto shrink-0">{duration(t.durationNs)}</span>
                </span>
                <span className="text-xs text-fg-muted">
                  {clock(t.startedAt)} UTC · Node {t.node} · HTTP {t.httpStatus}
                </span>
              </button>
            ))}
          </div>
        </Panel>
        {q.data ? (
          <Waterfall trace={q.data} />
        ) : (
          <Panel title="Request timeline">
            <p className="note">
              {q.isError
                ? 'Trace unavailable or evicted. Select another request.'
                : active
                  ? 'Loading stages…'
                  : 'Choose a request to inspect its execution.'}
            </p>
          </Panel>
        )}
      </div>
    </>
  );
}

export function StoragePage() {
  const { snapshot } = useTelemetry();
  const { scope } = useSettings();
  const metric = (key: MetricKey) => (snapshot ? sumMetric(snapshot, scope, key) : null);
  const bytes = (k: MetricKey) => {
    const n = metric(k);
    return n == null ? null : formatBytes(n);
  };
  const ratio = (a: MetricKey, b: MetricKey) => {
    const x = metric(a),
      y = metric(b);
    return x == null || y == null || x + y === 0 ? null : ((100 * x) / (x + y)).toFixed(2) + '%';
  };
  const fp = metric('bloomFalsePositiveTotal'),
    negative = metric('bloomNegativeTotal');
  const rows = [
    [
      FileClock,
      'Storage WAL',
      'Append mutations before publishing them to memory. In cluster mode the Raft state provides durability.',
    ],
    [
      Activity,
      'Skip list',
      'Mutable and frozen memtables serve recent writes while a background worker flushes sorted data.',
    ],
    [
      Layers,
      'Sorted runs',
      'Sparse indexes select candidate blocks. Bloom filters skip runs that cannot contain the key.',
    ],
    [
      Database,
      'Compaction',
      'Merge runs and keep the newest version per key. Tombstones prevent stale values from returning.',
    ],
  ] as const;
  return (
    <>
      <PageHeader
        title="Storage engine"
        description="The local LSM projection on the selected voters. Replicated bytes count once per copy."
        actions={
          <Link to="/events" className="action">
            Inspect events
          </Link>
        }
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Active storage WAL" value={bytes('activeWalBytes')} />
        <StatTile label="Memtables" value={bytes('memtableBytes')} detail="Mutable and frozen" />
        <StatTile label="Sorted runs" value={metric('tables')} />
        <StatTile label="Block cache" value={bytes('cacheBytes')} />
        <StatTile label="Flushes" value={metric('flushesTotal')} />
        <StatTile label="Compactions" value={metric('compactionsTotal')} />
        <StatTile
          label="Cache hit rate"
          value={ratio('cacheHitsTotal', 'cacheMissesTotal')}
          detail="Hits / block lookups"
        />
        <StatTile
          label="Bloom false positives"
          value={ratio('bloomFalsePositiveTotal', 'bloomNegativeTotal')}
          detail={
            fp == null || negative == null
              ? 'No counters'
              : fp + ' false positives · ' + negative + ' negatives'
          }
        />
      </div>
      <div className="my-3">
        <Panel title="Write path" description="How the engine stores data">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {rows.map(([Icon, name, detail]) => (
              <article key={name} className="border-l-2 border-line-strong px-3">
                <Icon size={21} className="mb-3 text-rivet-strong" />
                <h3 className="font-semibold">{name}</h3>
                <p className="mt-2 text-fg-muted">{detail}</p>
              </article>
            ))}
          </div>
        </Panel>
      </div>
      <Panel title="Local counters" description="Reported by each voter since startup or projection rebuild">
        <div className="scroller">
          <table className="gridtable">
            <thead>
              <tr>
                {[
                  'Voter',
                  'WAL',
                  'Memtables',
                  'SSTables',
                  'Cache hits',
                  'Misses',
                  'Bloom +',
                  'Bloom −',
                  'False +',
                ].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {snapshot?.nodes.map(({ node, metrics: m }) => (
                <tr key={node.id}>
                  <td>{node.name}</td>
                  {m ? (
                    [
                      m.activeWalBytes,
                      m.memtableBytes,
                      m.tables,
                      m.cacheHitsTotal,
                      m.cacheMissesTotal,
                      m.bloomPositiveTotal,
                      m.bloomNegativeTotal,
                      m.bloomFalsePositiveTotal,
                    ].map((x, i) => <td key={i}>{x == null ? '—' : i < 2 ? formatBytes(x) : x}</td>)
                  ) : (
                    <td colSpan={8}>Unavailable</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

export function SettingsPage() {
  const s = useSettings();
  const { snapshot } = useTelemetry();
  return (
    <>
      <PageHeader title="Settings" description="Preferences are stored only in this browser." />
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Workspace">
          <div className="space-y-4">
            {!recorded && (
              <label className="setting">
                Refresh interval
                <select
                  className="field"
                  value={s.refreshMs}
                  onChange={(e) => s.setRefreshMs(Number(e.target.value))}
                >
                  {REFRESH_OPTIONS.map((o) => (
                    <option key={o.ms} value={o.ms}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="setting">
              Default scope
              <select
                className="field"
                value={s.scope}
                onChange={(e) => s.setScope(e.target.value === 'all' ? 'all' : Number(e.target.value))}
              >
                <option value="all">All voters</option>
                {NODES.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="setting">
              Collapse sidebar
              <input
                type="checkbox"
                checked={s.sidebarCollapsed}
                onChange={(e) => s.setSidebarCollapsed(e.target.checked)}
              />
            </label>
            <Button
              onClick={() => {
                s.setScope('all');
                s.setSidebarCollapsed(false);
                s.setRefreshMs(3000);
              }}
            >
              Reset preferences
            </Button>
          </div>
        </Panel>
        <Panel
          title={recorded ? 'Recorded voters' : 'Voter connections'}
          description={
            recorded
              ? 'Read-only recording from a disposable three-node run.'
              : 'Vite proxy routes. Set RIVETKV_NODES in .env.local and restart to change endpoints.'
          }
        >
          {snapshot?.nodes.map((n) => (
            <div className="setting border-b border-line py-3" key={n.node.id}>
              <HardDrive size={16} />
              {n.node.name} <code>{recorded ? 'Group ' + n.status?.groups[0]?.id : n.node.basePath}</code>
              <span className="text-fg-muted">
                {recorded ? 'Recorded' : n.reachable ? 'Reachable' : 'Offline'}
              </span>
            </div>
          ))}
        </Panel>
      </div>
    </>
  );
}
