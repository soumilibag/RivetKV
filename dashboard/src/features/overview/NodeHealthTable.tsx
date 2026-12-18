import { Badge, type Tone } from '../../components/ui/Badge';
import { nodeLabel } from '../../config/nodes';
import type { RatePoint, Snapshot, NodeSnapshot } from '../../types/telemetry';
import { cn } from '../../utils/cn';
import { formatBytes, formatInt, formatMs, formatRate } from '../../utils/format';
import { pointThroughput, windowLatencyMs } from '../telemetry/derive';

function nodeState(n: NodeSnapshot): { label: string; tone: Tone; title?: string } {
  if (!n.reachable) return { label: 'Unreachable', tone: 'bad', title: n.error ?? undefined };
  const faulted = n.status?.groups.some((g) => !g.healthy) ?? false;
  if (n.healthOk === false || faulted) return { label: 'Unhealthy', tone: 'bad', title: faulted ? 'A Raft group reports a fault' : '/health returned 503' };
  if (n.healthOk === null) return { label: 'Partial', tone: 'warn', title: 'Reachable, but /health did not answer' };
  return { label: 'Healthy', tone: 'ok' };
}

function GroupBadges({ node }: { node: NodeSnapshot }) {
  const groups = node.status?.groups;
  if (!groups) return <span className="text-fg-dim">{node.reachable ? 'standalone' : '\u2014'}</span>;
  if (groups.length > 4) {
    const count = (role: string) => groups.filter((g) => g.role === role).length;
    return <span className="font-mono text-xs text-fg-muted">{count('leader')} leader, {count('follower')} follower{count('candidate') ? `, ${count('candidate')} candidate` : ''}</span>;
  }
  return (
    <span className="flex flex-wrap gap-1">
      {groups.map((g) => (
        <Badge key={g.id} tone={g.role === 'leader' ? 'accent' : g.role === 'candidate' ? 'warn' : 'neutral'} title={`Group ${g.id}, term ${g.term}`}>
          g{g.id} {g.role}
        </Badge>
      ))}
    </span>
  );
}

const th = 'px-3 py-1.5 text-left text-xs font-normal text-fg-muted whitespace-nowrap';
const num = 'px-3 py-1.5 text-right font-mono tabular-nums whitespace-nowrap';

export function NodeHealthTable({ snapshot, history }: { snapshot: Snapshot; history: RatePoint[] }) {
  const latest = history.at(-1);
  const dash = <span className="text-fg-dim">&mdash;</span>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] border-collapse text-[13px]">
        <caption className="sr-only">Per-node health and storage telemetry</caption>
        <thead>
          <tr className="border-b border-line">
            <th scope="col" className={th}>Node</th>
            <th scope="col" className={th}>State</th>
            <th scope="col" className={th}>Raft groups</th>
            <th scope="col" className={cn(th, 'text-right')}>Requests/s</th>
            <th scope="col" className={cn(th, 'text-right')}>Avg latency</th>
            <th scope="col" className={cn(th, 'text-right')}>Errors</th>
            <th scope="col" className={cn(th, 'text-right')}>WAL</th>
            <th scope="col" className={cn(th, 'text-right')}>Memtable</th>
            <th scope="col" className={cn(th, 'text-right')}>Cache</th>
            <th scope="col" className={cn(th, 'text-right')}>SSTables</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {snapshot.nodes.map((n) => {
            const state = nodeState(n);
            const m = n.metrics;
            const id = n.node.id;
            const rps = latest && n.reachable ? pointThroughput(latest, id) : null;
            const latency = n.reachable ? windowLatencyMs(history, id) : null;
            return (
              <tr key={id} className={cn(!n.reachable && 'text-fg-dim')}>
                <th scope="row" className="px-3 py-1.5 text-left font-mono font-medium">{nodeLabel(id)}</th>
                <td className="px-3 py-1.5"><Badge tone={state.tone} title={state.title}>{state.label}</Badge></td>
                <td className="px-3 py-1.5"><GroupBadges node={n} /></td>
                <td className={num}>{rps === null ? dash : formatRate(rps)}</td>
                <td className={num}>{latency === null ? dash : formatMs(latency)}</td>
                <td className={num}>{m?.errorsTotal == null ? dash : formatInt(m.errorsTotal)}</td>
                <td className={num}>{m?.activeWalBytes == null ? dash : formatBytes(m.activeWalBytes)}</td>
                <td className={num}>{m?.memtableBytes == null ? dash : formatBytes(m.memtableBytes)}</td>
                <td className={num}>{m?.cacheBytes == null ? dash : formatBytes(m.cacheBytes)}</td>
                <td className={num}>{m?.tables == null ? dash : formatInt(m.tables)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
