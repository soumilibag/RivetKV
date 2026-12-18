import { nodeLabel } from '../../config/nodes';
import type { GroupView, Snapshot } from '../../types/telemetry';
import { cn } from '../../utils/cn';

/** Nodes by groups. L leader, F follower, C candidate, a dash means no report. */
export function LeadershipMatrix({ snapshot, groups, selectedGroup, onSelectGroup }: {
  snapshot: Snapshot;
  groups: GroupView[];
  selectedGroup: number | undefined;
  onSelectGroup: (id: number) => void;
}) {
  return (
    <div className="max-h-64 overflow-auto">
      <table className="border-collapse text-xs">
        <caption className="sr-only">Role of each node in each Raft group</caption>
        <thead className="sticky top-0 bg-surface">
          <tr>
            <td className="px-2 py-1" />
            {groups.map((g) => (
              <th key={g.id} scope="col" className="p-0">
                <button type="button" onClick={() => onSelectGroup(g.id)} aria-pressed={g.id === selectedGroup} className={cn('h-7 w-8 font-mono text-xs hover:bg-raised', g.id === selectedGroup ? 'bg-raised text-rivet-strong' : 'text-fg-muted')}>
                  {g.id}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {snapshot.nodes.map((n) => (
            <tr key={n.node.id}>
              <th scope="row" className="whitespace-nowrap px-2 py-1 text-left font-mono font-medium">{nodeLabel(n.node.id)}</th>
              {groups.map((g) => {
                const member = g.members.find((m) => m.nodeId === n.node.id);
                const role = !n.reachable ? 'down' : !member ? 'none' : g.leaderNode === n.node.id ? 'leader' : member.role;
                const glyph = { down: 'x', none: '\u2013', leader: 'L', follower: 'F', candidate: 'C' }[role];
                const tone = { down: 'text-bad', none: 'text-fg-dim', leader: 'text-rivet-strong', follower: 'text-fg-muted', candidate: 'text-warn' }[role];
                return (
                  <td key={g.id} title={`${nodeLabel(n.node.id)}, group ${g.id}: ${role}`} className={cn('h-7 w-8 text-center font-mono', tone, g.id === selectedGroup && 'bg-raised/60')}>
                    {glyph}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
