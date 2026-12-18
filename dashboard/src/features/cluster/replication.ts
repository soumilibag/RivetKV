import type { GroupNodeView, GroupView } from '../../types/telemetry';

export interface FollowerProgress {
  nodeId: number;
  /** Highest index the leader believes the node holds. */
  match: number;
  /** Leader's last index minus match; 0 means caught up. */
  lag: number;
  /** match / leader.last in 0..1. */
  ratio: number;
}

export const leaderOf = (group: GroupView): GroupNodeView | undefined =>
  group.members.find((m) => m.nodeId === group.leaderNode);

/** Per-node replication progress as reported by the group's leader. */
export function followerProgress(group: GroupView): Map<number, FollowerProgress> {
  const out = new Map<number, FollowerProgress>();
  const leader = leaderOf(group);
  if (!leader?.match) return out;
  for (const [id, match] of Object.entries(leader.match)) {
    const nodeId = Number(id);
    const lag = Math.max(0, leader.last - match);
    out.set(nodeId, { nodeId, match, lag, ratio: leader.last > 0 ? Math.min(1, match / leader.last) : 1 });
  }
  return out;
}
