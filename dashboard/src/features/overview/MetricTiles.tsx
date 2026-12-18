import { StatTile } from '../../components/ui/StatTile';
import type { Tone } from '../../components/ui/Badge';
import { nodeLabel } from '../../config/nodes';
import type { Availability, GroupView, RatePoint, Scope, Snapshot } from '../../types/telemetry';
import { formatBytes, formatInt, formatMs, formatRate } from '../../utils/format';
import { pointThroughput, sumMetric, windowLatencyMs, type AvailabilitySummary } from '../telemetry/derive';

const AVAILABILITY: Record<Availability, { label: string; tone: Tone }> = {
  available: { label: 'Available', tone: 'ok' },
  degraded: { label: 'Degraded', tone: 'warn' },
  electing: { label: 'Electing', tone: 'warn' },
  unavailable: { label: 'Unavailable', tone: 'bad' },
};

function leaderTile(groups: GroupView[]) {
  if (groups.length === 0) return { value: null, detail: 'No Raft groups reported' };
  const led = groups.filter((g) => g.leaderNode !== null);
  if (groups.length === 1) {
    const g = groups[0] as GroupView;
    return g.leaderNode === null
      ? { value: 'none', detail: `Group ${g.id} has no leader at term ${g.term}` }
      : { value: nodeLabel(g.leaderNode), detail: `Group ${g.id}, term ${g.term}` };
  }
  const perNode = new Map<number, number>();
  for (const g of led) perNode.set(g.leaderNode as number, (perNode.get(g.leaderNode as number) ?? 0) + 1);
  const spread = [...perNode.entries()].sort(([a], [b]) => a - b).map(([id, n]) => `n${id}\u00d7${n}`).join(' ');
  return { value: `${led.length}/${groups.length}`, detail: spread ? `Groups led: ${spread}` : 'No group has a leader' };
}

export function MetricTiles({ snapshot, groups, availability, history, scope }: {
  snapshot: Snapshot | null;
  groups: GroupView[];
  availability: AvailabilitySummary | null;
  history: RatePoint[];
  scope: Scope;
}) {
  const scopeNote = scope === 'all' ? 'all reachable nodes' : nodeLabel(scope);
  const latest = history.at(-1);
  const rps = latest ? pointThroughput(latest, scope) : null;
  const latency = windowLatencyMs(history, scope);

  const total = snapshot?.nodes.length ?? 0;
  const reachable = snapshot?.nodes.filter((n) => n.reachable) ?? [];
  const down = snapshot?.nodes.filter((n) => !n.reachable) ?? [];
  const avail = availability ? AVAILABILITY[availability.level] : null;
  const leaders = leaderTile(groups);

  const bytes = (key: 'cacheBytes' | 'activeWalBytes' | 'memtableBytes') => {
    const v = snapshot ? sumMetric(snapshot, scope, key) : null;
    return v === null ? null : formatBytes(v);
  };
  const tables = snapshot ? sumMetric(snapshot, scope, 'tables') : null;
  const compactions = snapshot ? sumMetric(snapshot, scope, 'compactionsTotal') : null;
  const flushes = snapshot ? sumMetric(snapshot, scope, 'flushesTotal') : null;

  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
      <StatTile label="Cluster availability" value={avail?.label ?? null} tone={avail?.tone} detail={availability?.detail ?? 'Waiting for first poll'} />
      <StatTile
        label="Active nodes"
        value={snapshot ? `${reachable.length}/${total}` : null}
        tone={snapshot ? (down.length === 0 ? 'ok' : reachable.length === 0 ? 'bad' : 'warn') : 'neutral'}
        detail={snapshot ? (down.length === 0 ? 'All answered the last poll' : `Unreachable: ${down.map((n) => nodeLabel(n.node.id)).join(', ')}`) : undefined}
      />
      <StatTile label="Current leaders" value={leaders.value} detail={leaders.detail} />
      <StatTile label="Request throughput" value={rps === null ? null : formatRate(rps)} unit="req/s" detail={rps === null ? 'Needs two polls with counters' : `Client HTTP requests, ${scopeNote}`} />
      <StatTile label="Average latency" value={latency === null ? null : formatMs(latency)} detail={latency === null ? 'No requests in the last 10 polls' : `Mean over last 10 polls, ${scopeNote}`} />

      <StatTile label="Cached data" value={bytes('cacheBytes')} detail={`Block cache, ${scopeNote}`} />
      <StatTile label="Active WAL" value={bytes('activeWalBytes')} detail={`Storage log, ${scopeNote}`} />
      <StatTile label="Memtable usage" value={bytes('memtableBytes')} detail={`Active plus immutable, ${scopeNote}`} />
      <StatTile label="SSTables" value={tables === null ? null : formatInt(tables)} detail={`On-disk tables, ${scopeNote}`} />
      <StatTile
        label="Compactions"
        value={compactions === null ? null : formatInt(compactions)}
        detail={flushes === null ? 'Since node start' : `${formatInt(flushes)} flushes, since node start`}
      />
    </div>
  );
}
