import type { GroupNodeView, GroupView, NodeRate, NodeSnapshot, ObservedEvent, RatePoint, Scope, Snapshot, Availability, MetricKey } from '../../types/telemetry';
import { nodeLabel } from '../../config/nodes';

/* Raft group interpretation */

/**
 * Builds one view per Raft group from the nodes that answered. Leadership is
 * a per-group property: the leader is the healthy node with the highest term
 * that reports role "leader". Older-term claimants are reported as stale
 * instead of being treated as a second leader.
 */
export function buildGroupViews(snapshot: Snapshot): GroupView[] {
  const voters = snapshot.nodes.length;
  const byGroup = new Map<number, GroupNodeView[]>();
  let reportedQuorum: number | null = null;

  for (const n of snapshot.nodes) {
    if (!n.reachable || !n.status) continue;
    reportedQuorum ??= n.status.quorum;
    for (const group of n.status.groups) {
      const list = byGroup.get(group.id) ?? [];
      list.push({ ...group, nodeId: n.node.id });
      byGroup.set(group.id, list);
    }
  }

  const quorum = reportedQuorum ?? Math.floor(voters / 2) + 1;
  return [...byGroup.entries()]
    .sort(([a], [b]) => a - b)
    .map(([id, members]) => {
      const term = Math.max(...members.map((m) => m.term));
      const claimants = members.filter((m) => m.role === 'leader');
      const leader = claimants.find((m) => m.term === term && m.healthy) ?? null;
      const campaigning = members.filter((m) => m.role === 'candidate').map((m) => m.nodeId);
      const state = members.length < quorum ? 'unavailable' : leader ? 'available' : 'electing';
      return {
        id,
        quorum,
        voters,
        reachable: members.length,
        members,
        leaderNode: leader?.nodeId ?? null,
        term,
        staleLeaders: claimants.filter((m) => m !== leader).map((m) => m.nodeId),
        campaigning,
        state,
      };
    });
}

export interface AvailabilitySummary {
  level: Availability;
  detail: string;
}

export function summarizeAvailability(snapshot: Snapshot, groups: GroupView[]): AvailabilitySummary {
  const reachable = snapshot.nodes.filter((n) => n.reachable);
  const total = snapshot.nodes.length;
  if (reachable.length === 0) return { level: 'unavailable', detail: 'No node answered' };

  if (groups.length === 0) {
    // Standalone server: no Raft status to interpret, health is all we have.
    const unhealthy = reachable.filter((n) => n.healthOk === false);
    return unhealthy.length > 0
      ? { level: 'unavailable', detail: 'Storage reports unavailable' }
      : { level: 'available', detail: 'Standalone server, storage healthy' };
  }

  const lost = groups.filter((g) => g.state === 'unavailable');
  if (lost.length > 0) {
    const g = lost[0] as GroupView;
    return { level: 'unavailable', detail: `Group ${g.id}: ${g.reachable} of ${g.voters} voters reachable, quorum is ${g.quorum}` };
  }
  const electing = groups.filter((g) => g.state === 'electing');
  if (electing.length > 0) {
    return { level: 'electing', detail: `${electing.length} of ${groups.length} groups without a leader` };
  }
  if (reachable.length < total) {
    return { level: 'degraded', detail: `Quorum holds with ${reachable.length} of ${total} nodes reachable` };
  }
  return { level: 'available', detail: groups.length === 1 ? 'Leader elected, all nodes reachable' : `All ${groups.length} groups led, all nodes reachable` };
}

/* Counter rates */

export function computeRatePoint(prev: Snapshot, next: Snapshot): RatePoint | null {
  const seconds = (next.at - prev.at) / 1000;
  if (seconds <= 0) return null;
  const byNode: Record<number, NodeRate> = {};
  for (const n of next.nodes) {
    const before = prev.nodes.find((p) => p.node.id === n.node.id)?.metrics;
    const after = n.metrics;
    const empty: NodeRate = { rps: null, requests: 0, seconds: 0 };
    if (!before || !after || before.requestsTotal === null || after.requestsTotal === null ||
        before.requestSecondsTotal === null || after.requestSecondsTotal === null) {
      byNode[n.node.id] = empty;
      continue;
    }
    const requests = after.requestsTotal - before.requestsTotal;
    const duration = after.requestSecondsTotal - before.requestSecondsTotal;
    // A negative delta means the node restarted and its counters reset.
    byNode[n.node.id] = requests < 0 || duration < 0 ? empty : { rps: requests / seconds, requests, seconds: duration };
  }
  return { at: next.at, byNode };
}

const ratesInScope = (point: RatePoint, scope: Scope): NodeRate[] =>
  scope === 'all' ? Object.values(point.byNode) : point.byNode[scope] ? [point.byNode[scope]] : [];

export function pointThroughput(point: RatePoint, scope: Scope): number | null {
  const valid = ratesInScope(point, scope).filter((r) => r.rps !== null);
  return valid.length === 0 ? null : valid.reduce((sum, r) => sum + (r.rps ?? 0), 0);
}

/** Mean request time over the last `window` intervals, null without traffic. */
export function windowLatencyMs(points: RatePoint[], scope: Scope, window = 10): number | null {
  let requests = 0;
  let seconds = 0;
  for (const point of points.slice(-window)) {
    for (const rate of ratesInScope(point, scope)) {
      if (rate.rps === null) continue;
      requests += rate.requests;
      seconds += rate.seconds;
    }
  }
  return requests > 0 ? (seconds / requests) * 1000 : null;
}

/* Scope aggregation of gauges */

export const nodesInScope = (snapshot: Snapshot, scope: Scope): NodeSnapshot[] =>
  snapshot.nodes.filter((n) => n.reachable && (scope === 'all' || n.node.id === scope));

/** Sum of a metric across the scope, or null when no node reports it. */
export function sumMetric(snapshot: Snapshot, scope: Scope, key: MetricKey): number | null {
  let found = false;
  let sum = 0;
  for (const n of nodesInScope(snapshot, scope)) {
    const value = n.metrics?.[key];
    if (value === null || value === undefined) continue;
    found = true;
    sum += value;
  }
  return found ? sum : null;
}

/* Change detection */

let eventCounter = 0;
const makeEvent = (at: number, partial: Omit<ObservedEvent, 'id' | 'at'>): ObservedEvent => ({ id: `${at}-${eventCounter++}`, at, ...partial });

export function detectEvents(prev: Snapshot | null, next: Snapshot): ObservedEvent[] {
  const events: ObservedEvent[] = [];
  const nextGroups = buildGroupViews(next);

  if (!prev) {
    for (const g of nextGroups) {
      if (g.leaderNode !== null) {
        events.push(makeEvent(next.at, {
          severity: 'info', groupId: g.id, nodeId: g.leaderNode,
          title: `${nodeLabel(g.leaderNode)} leads group ${g.id}`,
          detail: `Term ${g.term}. First observation after this page loaded.`,
        }));
      }
    }
    for (const n of next.nodes.filter((x) => !x.reachable)) {
      events.push(makeEvent(next.at, { severity: 'error', nodeId: n.node.id, title: `${nodeLabel(n.node.id)} is unreachable`, detail: n.error ?? undefined }));
    }
    return events;
  }

  const prevGroups = buildGroupViews(prev);
  for (const n of next.nodes) {
    const before = prev.nodes.find((p) => p.node.id === n.node.id);
    if (!before) continue;
    if (before.reachable && !n.reachable) {
      events.push(makeEvent(next.at, { severity: 'error', nodeId: n.node.id, title: `${nodeLabel(n.node.id)} became unreachable`, detail: n.error ?? undefined }));
    } else if (!before.reachable && n.reachable) {
      events.push(makeEvent(next.at, { severity: 'ok', nodeId: n.node.id, title: `${nodeLabel(n.node.id)} is reachable again` }));
    } else if (before.healthOk === true && n.healthOk === false) {
      events.push(makeEvent(next.at, { severity: 'error', nodeId: n.node.id, title: `${nodeLabel(n.node.id)} reports storage unavailable`, detail: '/health returned 503' }));
    } else if (before.healthOk === false && n.healthOk === true) {
      events.push(makeEvent(next.at, { severity: 'ok', nodeId: n.node.id, title: `${nodeLabel(n.node.id)} storage is healthy again` }));
    }
  }

  for (const g of nextGroups) {
    const before = prevGroups.find((p) => p.id === g.id);
    if (!before) continue;
    if (before.state !== 'unavailable' && g.state === 'unavailable') {
      events.push(makeEvent(next.at, { severity: 'error', groupId: g.id, title: `Group ${g.id} lost quorum`, detail: `${g.reachable} of ${g.voters} voters reachable, quorum is ${g.quorum}` }));
    } else if (before.state === 'unavailable' && g.state !== 'unavailable') {
      events.push(makeEvent(next.at, { severity: 'ok', groupId: g.id, title: `Group ${g.id} regained quorum`, detail: `${g.reachable} of ${g.voters} voters reachable` }));
    }
    if (before.leaderNode !== g.leaderNode) {
      if (g.leaderNode === null) {
        events.push(makeEvent(next.at, { severity: 'warn', groupId: g.id, nodeId: before.leaderNode ?? undefined, title: `Group ${g.id} has no observed leader`, detail: before.leaderNode !== null ? `${nodeLabel(before.leaderNode)} led it previously` : undefined }));
      } else {
        events.push(makeEvent(next.at, { severity: 'ok', groupId: g.id, nodeId: g.leaderNode, title: `${nodeLabel(g.leaderNode)} became leader of group ${g.id}`, detail: `Term ${g.term}${before.leaderNode !== null ? `, previously ${nodeLabel(before.leaderNode)}` : ''}` }));
      }
    } else if (before.term !== g.term) {
      events.push(makeEvent(next.at, { severity: 'warn', groupId: g.id, title: `Group ${g.id} advanced to term ${g.term}`, detail: `From term ${before.term}; an election round took place` }));
    }
    for (const id of g.campaigning.filter((c) => !before.campaigning.includes(c))) {
      events.push(makeEvent(next.at, { severity: 'warn', groupId: g.id, nodeId: id, title: `${nodeLabel(id)} is campaigning in group ${g.id}`, detail: `Term ${g.term}` }));
    }
  }
  return events;
}
