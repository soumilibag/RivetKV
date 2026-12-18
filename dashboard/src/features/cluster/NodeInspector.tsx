import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Panel } from '../../components/ui/Panel';
import { nodeLabel } from '../../config/nodes';
import type { GroupView, NodeSnapshot } from '../../types/telemetry';
import { formatBytes, formatInt } from '../../utils/format';
import { followerProgress } from './replication';

function Row({ label, children, title }: { label: string; children: ReactNode; title?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1" title={title}>
      <dt className="text-xs text-fg-muted">{label}</dt>
      <dd className="text-right font-mono text-[13px] tabular-nums text-fg">{children}</dd>
    </div>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="border-t border-line px-3 py-2">
    <h3 className="mb-1 text-xs font-medium text-fg-muted">{title}</h3>
    {children}
  </section>
);

const dash = <span className="text-fg-dim">&mdash;</span>;
const num = (v: number | null | undefined) => (v == null ? dash : formatInt(v));
const bytes = (v: number | null | undefined) => (v == null ? dash : formatBytes(v));

export function NodeInspector({ node, groups, selectedGroup, shardCount, onClose }: {
  node: NodeSnapshot;
  groups: GroupView[];
  selectedGroup: GroupView | undefined;
  shardCount: number;
  onClose: () => void;
}) {
  const id = node.node.id;
  const m = node.metrics;
  const status = node.status;
  const progress = selectedGroup && selectedGroup.leaderNode === id ? [...followerProgress(selectedGroup).values()].sort((a, b) => a.nodeId - b.nodeId) : [];
  const hits = m?.cacheHitsTotal ?? null;
  const misses = m?.cacheMissesTotal ?? null;
  const lookups = hits !== null && misses !== null ? hits + misses : 0;
  const positives = m?.bloomPositiveTotal ?? null;

  return (
    <Panel
      title={nodeLabel(id)}
      description={<span className="font-mono">{node.node.basePath}</span>}
      flush
      actions={
        <button type="button" onClick={onClose} aria-label="Close node details" className="inline-flex size-7 items-center justify-center rounded text-fg-muted hover:bg-raised hover:text-fg">
          <X className="size-4" aria-hidden="true" />
        </button>
      }
    >
      <div className="px-3 py-2">
        <div className="flex flex-wrap gap-1.5">
          {node.reachable ? <Badge tone="ok">Reachable</Badge> : <Badge tone="bad">Unreachable</Badge>}
          {node.healthOk === true ? <Badge tone="ok">/health ok</Badge> : node.healthOk === false ? <Badge tone="bad">/health 503</Badge> : null}
        </div>
        {!node.reachable ? <p className="mt-2 text-xs text-fg-muted">{node.error ?? 'No response'}. Values below are blank because nothing was read from this node in the last poll.</p> : null}
        <dl className="mt-1">
          <Row label="Cluster">{status?.cluster ?? dash}</Row>
          <Row label="Quorum size">{status ? status.quorum : dash}</Row>
        </dl>
      </div>

      {status ? (
        <Section title="Raft groups, this node's view">
          <div className="max-h-56 overflow-auto">
            <table className="w-full border-collapse text-xs">
              <caption className="sr-only">Raft state per group on {nodeLabel(id)}</caption>
              <thead className="sticky top-0 bg-surface text-fg-muted">
                <tr>
                  <th scope="col" className="py-1 text-left font-normal">Group</th>
                  <th scope="col" className="py-1 text-left font-normal">Role</th>
                  <th scope="col" className="py-1 text-right font-normal">Term</th>
                  <th scope="col" className="py-1 text-right font-normal">Last</th>
                  <th scope="col" className="py-1 text-right font-normal">Commit</th>
                  <th scope="col" className="py-1 text-right font-normal">Applied</th>
                  <th scope="col" className="py-1 text-right font-normal">Snap</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line font-mono tabular-nums">
                {status.groups.map((g) => (
                  <tr key={g.id} className={g.id === selectedGroup?.id ? 'bg-raised' : undefined} title={g.healthy ? undefined : 'This group reports a fault'}>
                    <th scope="row" className="py-1 text-left font-medium">{g.id}{g.healthy ? '' : ' !'}</th>
                    <td className={g.role === 'leader' ? 'text-rivet-strong' : g.role === 'candidate' ? 'text-warn' : 'text-fg-muted'}>{g.role}</td>
                    <td className="text-right">{formatInt(g.term)}</td>
                    <td className="text-right">{formatInt(g.last)}</td>
                    <td className="text-right">{formatInt(g.commit)}</td>
                    <td className="text-right">{formatInt(g.applied)}</td>
                    <td className="text-right">{formatInt(g.snapshot)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {selectedGroup ? (() => {
            const own = status.groups.find((g) => g.id === selectedGroup.id);
            return own ? (
              <dl className="mt-1 border-t border-line pt-1">
                <Row label={`Group ${own.id}: known leader`}>{own.leader === 0 ? dash : nodeLabel(own.leader)}</Row>
                <Row label="Committed, not applied" title="commit minus applied">{formatInt(Math.max(0, own.commit - own.applied))}</Row>
                <Row label="Appended, not committed" title="last minus commit">{formatInt(Math.max(0, own.last - own.commit))}</Row>
                <Row label="Log entries since snapshot" title="last minus snapshot index">{formatInt(Math.max(0, own.last - own.snapshot))}</Row>
              </dl>
            ) : null;
          })() : null}
        </Section>
      ) : node.reachable ? (
        <Section title="Raft"><p className="text-xs text-fg-muted">GET /v1/cluster returned no status, so this server is running standalone.</p></Section>
      ) : null}

      {progress.length > 0 && selectedGroup ? (
        <Section title={`Replication from this leader, group ${selectedGroup.id}`}>
          <table className="w-full border-collapse text-xs">
            <thead className="text-fg-muted">
              <tr>
                <th scope="col" className="py-1 text-left font-normal">Node</th>
                <th scope="col" className="py-1 text-right font-normal">Match index</th>
                <th scope="col" className="py-1 text-right font-normal">Behind</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line font-mono tabular-nums">
              {progress.map((p) => (
                <tr key={p.nodeId}>
                  <th scope="row" className="py-1 text-left font-medium">{nodeLabel(p.nodeId)}{p.nodeId === id ? ' (self)' : ''}</th>
                  <td className="text-right">{formatInt(p.match)}</td>
                  <td className={`text-right ${p.lag > 0 ? 'text-warn' : 'text-ok'}`}>{formatInt(p.lag)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      ) : null}

      {groups.length > 0 ? (
        <Section title="Shard ownership">
          <p className="text-xs text-fg-muted">
            {shardCount === 1
              ? 'One group holds every key.'
              : `Keys route by CRC32 of the key modulo ${shardCount}. Membership is fixed, so every voter replicates all ${shardCount} groups.`}
          </p>
          {shardCount > 1 ? (
            <p className="mt-1 text-xs text-fg-muted">
              Leads groups:{' '}
              <span className="font-mono text-fg">{groups.filter((g) => g.leaderNode === id).map((g) => g.id).join(', ') || 'none'}</span>
            </p>
          ) : null}
        </Section>
      ) : null}

      <Section title="Storage engine">
        <dl>
          <Row label="Active WAL">{bytes(m?.activeWalBytes)}</Row>
          <Row label="Memtables">{bytes(m?.memtableBytes)}</Row>
          <Row label="Block cache">{bytes(m?.cacheBytes)}</Row>
          <Row label="SSTables">{num(m?.tables)}</Row>
          <Row label="Flushes">{num(m?.flushesTotal)}</Row>
          <Row label="Compactions">{num(m?.compactionsTotal)}</Row>
          <Row label="Cache hit ratio" title="hits / (hits + misses) since node start">{lookups > 0 && hits !== null ? `${((hits / lookups) * 100).toFixed(1)}%` : dash}</Row>
          <Row label="Bloom false positives" title="Probes that said maybe but the key was absent, out of all maybe results">
            {m?.bloomFalsePositiveTotal == null || positives === null ? dash : `${formatInt(m.bloomFalsePositiveTotal)} of ${formatInt(positives)}`}
          </Row>
        </dl>
      </Section>

      <Section title="Requests since node start">
        <dl>
          <Row label="Handled">{num(m?.requestsTotal)}</Row>
          <Row label="Failed">{num(m?.errorsTotal)}</Row>
        </dl>
      </Section>
    </Panel>
  );
}
