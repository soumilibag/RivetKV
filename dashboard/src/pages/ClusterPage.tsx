import { Network } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PageHeader } from '../components/PageHeader';
import { Badge, type Tone } from '../components/ui/Badge';
import { Panel } from '../components/ui/Panel';
import { EmptyState } from '../components/ui/States';
import { nodeLabel } from '../config/nodes';
import { LeadershipMatrix } from '../features/cluster/LeadershipMatrix';
import { NodeInspector } from '../features/cluster/NodeInspector';
import { Topology } from '../features/cluster/Topology';
import { useTelemetry } from '../features/telemetry/TelemetryProvider';
import type { GroupView } from '../types/telemetry';

function groupBanner(g: GroupView): { tone: Tone; text: string } {
  if (g.state === 'unavailable') return { tone: 'bad', text: `No quorum: ${g.reachable} of ${g.voters} voters reachable, ${g.quorum} needed` };
  if (g.state === 'electing') {
    const who = g.campaigning.length > 0 ? `${g.campaigning.map(nodeLabel).join(', ')} campaigning` : 'no candidate observed yet';
    return { tone: 'warn', text: `Election in progress at term ${g.term}: no healthy leader, ${who}` };
  }
  return { tone: 'ok', text: `${nodeLabel(g.leaderNode as number)} leads at term ${g.term}` };
}

export function ClusterPage() {
  const { snapshot, groups } = useTelemetry();
  const [groupId, setGroupId] = useState<number | undefined>(undefined);
  const [nodeId, setNodeId] = useState<number | null>(null);

  const group = groups.find((g) => g.id === groupId) ?? groups[0];
  useEffect(() => {
    if (nodeId !== null) {
      const close = (e: KeyboardEvent) => e.key === 'Escape' && setNodeId(null);
      window.addEventListener('keydown', close);
      return () => window.removeEventListener('keydown', close);
    }
  }, [nodeId]);

  if (!snapshot) {
    return (
      <>
        <PageHeader title="Cluster" />
        <Panel title="Topology"><EmptyState icon={Network} title="Waiting for the first poll" /></Panel>
      </>
    );
  }

  const selected = snapshot.nodes.find((n) => n.node.id === nodeId);
  const banner = group ? groupBanner(group) : null;

  return (
    <>
      <PageHeader title="Cluster" description="Each Raft group elects its own leader. Select a node to inspect its state." />
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <Panel
            title={group ? `Group ${group.id} of ${groups.length}` : 'Topology'}
            description={groups.length > 1 ? `Keys route to a group by CRC32 modulo ${groups.length}` : undefined}
            actions={banner && group ? <Badge tone={banner.tone}>{group.state === 'available' ? 'Led' : group.state === 'electing' ? 'Electing' : 'No quorum'}</Badge> : undefined}
          >
            {banner ? <p role="status" className={`mb-2 text-xs ${banner.tone === 'ok' ? 'text-fg-muted' : banner.tone === 'warn' ? 'text-warn' : 'text-bad'}`}>{banner.text}</p> : <p className="mb-2 text-xs text-fg-muted">No Raft status from any node, so roles and replication cannot be drawn.</p>}
            <Topology snapshot={snapshot} group={group} selectedNode={nodeId} onSelect={setNodeId} />
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted" aria-label="Legend">
              <li className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-full border-2 border-rivet" />Leader</li>
              <li className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-full border-2 border-line-strong" />Follower</li>
              <li className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-full border-2 border-dashed border-warn" />Candidate</li>
              <li className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-full border-2 border-dashed border-bad" />Unreachable</li>
              <li className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-ok" />Follower caught up</li>
              <li className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-warn" />Follower behind leader</li>
            </ul>
          </Panel>
          {groups.length > 1 ? (
            <Panel title="Leadership by group" description="Select a column to draw that group" flush>
              <LeadershipMatrix snapshot={snapshot} groups={groups} selectedGroup={group?.id} onSelectGroup={setGroupId} />
            </Panel>
          ) : null}
        </div>

        <div className="min-w-0">
          {selected ? (
            <NodeInspector node={selected} groups={groups} selectedGroup={group} shardCount={groups.length || 1} onClose={() => setNodeId(null)} />
          ) : (
            <Panel title="Node details"><EmptyState icon={Network} title="No node selected">Click a node in the topology, or focus it and press Enter, to see its Raft indexes, replication lag and storage state.</EmptyState></Panel>
          )}
        </div>
      </div>
    </>
  );
}
