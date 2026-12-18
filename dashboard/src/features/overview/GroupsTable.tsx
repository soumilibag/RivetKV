import { Badge, type Tone } from '../../components/ui/Badge';
import { nodeLabel } from '../../config/nodes';
import type { GroupState, GroupView } from '../../types/telemetry';
import { cn } from '../../utils/cn';
import { formatInt } from '../../utils/format';

const STATE: Record<GroupState, { label: string; tone: Tone }> = {
  available: { label: 'Led', tone: 'ok' },
  electing: { label: 'Electing', tone: 'warn' },
  unavailable: { label: 'No quorum', tone: 'bad' },
};

const th = 'px-3 py-1.5 text-left text-xs font-normal text-fg-muted whitespace-nowrap';
const num = 'px-3 py-1.5 text-right font-mono tabular-nums whitespace-nowrap';

/** Indexes come from the leader's own report; blank while a group has none. */
export function GroupsTable({ groups }: { groups: GroupView[] }) {
  return (
    <div className="max-h-80 overflow-auto">
      <table className="w-full min-w-[720px] border-collapse text-[13px]">
        <caption className="sr-only">Raft groups as reported by reachable nodes</caption>
        <thead className="sticky top-0 bg-surface">
          <tr className="border-b border-line">
            <th scope="col" className={th}>Group</th>
            <th scope="col" className={th}>State</th>
            <th scope="col" className={th}>Leader</th>
            <th scope="col" className={cn(th, 'text-right')}>Term</th>
            <th scope="col" className={cn(th, 'text-right')}>Last</th>
            <th scope="col" className={cn(th, 'text-right')}>Commit</th>
            <th scope="col" className={cn(th, 'text-right')}>Applied</th>
            <th scope="col" className={cn(th, 'text-right')}>Snapshot</th>
            <th scope="col" className={cn(th, 'text-right')}>Voters up</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {groups.map((g) => {
            const leader = g.members.find((m) => m.nodeId === g.leaderNode);
            const state = STATE[g.state];
            const dash = <span className="text-fg-dim">&mdash;</span>;
            return (
              <tr key={g.id}>
                <th scope="row" className="px-3 py-1.5 text-left font-mono font-medium">{g.id}</th>
                <td className="px-3 py-1.5">
                  <Badge tone={state.tone}>{state.label}</Badge>
                  {g.staleLeaders.length > 0 ? <span className="ml-1.5 text-xs text-warn" title="Older-term leader claims are ignored">stale leader on {g.staleLeaders.map(nodeLabel).join(', ')}</span> : null}
                </td>
                <td className="px-3 py-1.5 font-mono">{g.leaderNode === null ? dash : nodeLabel(g.leaderNode)}</td>
                <td className={num}>{formatInt(g.term)}</td>
                <td className={num}>{leader ? formatInt(leader.last) : dash}</td>
                <td className={num}>{leader ? formatInt(leader.commit) : dash}</td>
                <td className={num}>{leader ? formatInt(leader.applied) : dash}</td>
                <td className={num}>{leader ? formatInt(leader.snapshot) : dash}</td>
                <td className={num}>{g.reachable}/{g.voters}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
