import { nodeLabel } from '../../config/nodes';
import type { GroupView, Snapshot } from '../../types/telemetry';
import { cn } from '../../utils/cn';
import { followerProgress } from './replication';

const W = 640;
const H = 400;
const NODE_R = 34;

type Visual = 'leader' | 'follower' | 'candidate' | 'offline' | 'unknown';

const RING: Record<Visual, string> = {
  leader: 'stroke-rivet',
  follower: 'stroke-line-strong',
  candidate: 'stroke-warn',
  offline: 'stroke-bad',
  unknown: 'stroke-line-strong',
};
const ROLE_TEXT: Record<Visual, string> = {
  leader: 'fill-rivet-strong',
  follower: 'fill-fg-muted',
  candidate: 'fill-warn',
  offline: 'fill-bad',
  unknown: 'fill-fg-dim',
};

function positions(count: number): Array<{ x: number; y: number }> {
  if (count === 1) return [{ x: W / 2, y: H / 2 }];
  const radius = Math.min(150, 40 + count * 38);
  const start = count === 2 ? Math.PI : -Math.PI / 2;
  return Array.from({ length: count }, (_, i) => {
    const angle = start + (i * 2 * Math.PI) / count;
    return { x: W / 2 + radius * 1.35 * Math.cos(angle), y: H / 2 + radius * Math.sin(angle) };
  });
}

/**
 * One Raft group at a time: leadership and replication are per-group, so the
 * view never implies a single global leader. Everything drawn comes from the
 * latest poll; transitions animate only because the underlying value changed.
 */
export function Topology({ snapshot, group, selectedNode, onSelect }: {
  snapshot: Snapshot;
  group: GroupView | undefined;
  selectedNode: number | null;
  onSelect: (id: number) => void;
}) {
  const points = positions(snapshot.nodes.length);
  const progress = group ? followerProgress(group) : new Map();
  const leaderIndex = group?.leaderNode == null ? -1 : snapshot.nodes.findIndex((n) => n.node.id === group.leaderNode);
  const leaderPoint = leaderIndex >= 0 ? points[leaderIndex] : undefined;

  const visualOf = (nodeId: number, reachable: boolean): Visual => {
    if (!reachable) return 'offline';
    const member = group?.members.find((m) => m.nodeId === nodeId);
    if (!member) return 'unknown';
    if (group?.leaderNode === nodeId) return 'leader';
    return member.role === 'candidate' ? 'candidate' : 'follower';
  };

  return (
    <svg viewBox={points.length===3?'48 -20 544 418':'0 -24 640 464'} className="topology h-auto w-full" role="group" aria-label="Cluster topology">
      {/* Replication links, drawn first so nodes sit on top */}
      {leaderPoint && group
        ? snapshot.nodes.map((n, i) => {
            const to = points[i];
            if (!to || i === leaderIndex) return null;
            const dx = to.x - leaderPoint.x;
            const dy = to.y - leaderPoint.y;
            const len = Math.hypot(dx, dy);
            const ux = dx / len;
            const uy = dy / len;
            const x1 = leaderPoint.x + ux * (NODE_R + 4);
            const y1 = leaderPoint.y + uy * (NODE_R + 4);
            const x2 = to.x - ux * (NODE_R + 4);
            const y2 = to.y - uy * (NODE_R + 4);
            const p = progress.get(n.node.id);
            const down = !n.reachable;
            const ratio = down ? 0 : (p?.ratio ?? 0);
            const mx = (x1 + x2) / 2 - uy * 16;
            const my = (y1 + y2) / 2 + ux * 16;
            const label = down ? 'unreachable' : p ? (p.lag === 0 ? 'in sync' : `${p.lag} behind`) : 'no progress report';
            return (
              <g key={n.node.id}>
                <line x1={x1} y1={y1} x2={x2} y2={y2} className={cn('transition-[stroke] duration-300', down ? 'stroke-bad' : 'stroke-line-strong')} strokeWidth={down ? 1.5 : 3} strokeDasharray={down ? '4 4' : undefined} />
                {!down && p ? (
                  <line x1={x1} y1={y1} x2={x1 + (x2 - x1) * ratio} y2={y1 + (y2 - y1) * ratio} className={cn('transition-[stroke] duration-300', p.lag === 0 ? 'stroke-ok' : 'stroke-warn')} strokeWidth={3} />
                ) : null}
                <text x={mx} y={my} textAnchor="middle" dominantBaseline="middle" stroke="var(--color-surface)" strokeWidth={4} paintOrder="stroke" className={cn('font-mono text-[11px]', down ? 'fill-bad' : p && p.lag > 0 ? 'fill-warn' : 'fill-fg-dim')}>{label}</text>
              </g>
            );
          })
        : null}

      {snapshot.nodes.map((n, i) => {
        const p = points[i];
        if (!p) return null;
        const visual = visualOf(n.node.id, n.reachable);
        const member = group?.members.find((m) => m.nodeId === n.node.id);
        const selected = selectedNode === n.node.id;
        const stale = group?.staleLeaders.includes(n.node.id) ?? false;
        return (
          <g
            key={n.node.id}
            transform={`translate(${p.x} ${p.y})`}
            role="button"
            tabIndex={0}
            aria-pressed={selected}
            aria-label={`${nodeLabel(n.node.id)}, ${visual === 'offline' ? 'unreachable' : `${visual}${member ? `, term ${member.term}` : ''}`}. Open details.`}
            onClick={() => onSelect(n.node.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelect(n.node.id);
              }
            }}
            className="group cursor-pointer outline-none"
          >
            <circle r={NODE_R + 7} fill="none" className={cn('stroke-fg-dim transition-opacity', selected ? 'opacity-100' : 'opacity-0 group-focus-visible:stroke-rivet-strong group-focus-visible:opacity-100')} strokeWidth={1.25} />
            <circle r={NODE_R} className={cn('transition-[stroke] duration-300', n.reachable ? 'fill-surface' : 'fill-canvas', RING[visual])} strokeWidth={visual === 'leader' ? 3 : 2} strokeDasharray={visual === 'offline' || visual === 'candidate' ? '5 4' : undefined} />
            <circle r={NODE_R - 9} fill="none" className="stroke-line" strokeWidth={1} />
            <text textAnchor="middle" dominantBaseline="central" className={cn('font-mono text-[15px] font-medium', n.reachable ? 'fill-fg' : 'fill-fg-dim')}>N{n.node.id}</text>
            <text y={NODE_R + 24} textAnchor="middle" className={cn('text-xs font-medium transition-[fill] duration-300', ROLE_TEXT[visual])}>
              {visual === 'offline' ? 'unreachable' : visual === 'unknown' ? 'no raft status' : visual}
            </text>
            {member ? <text y={NODE_R + 45} textAnchor="middle" className="fill-fg-dim font-mono text-[11px]">term {member.term}</text> : null}
            {stale ? <text y={-NODE_R - 12} textAnchor="middle" className="fill-warn font-mono text-[11px]">stale leader</text> : null}
          </g>
        );
      })}
    </svg>
  );
}
