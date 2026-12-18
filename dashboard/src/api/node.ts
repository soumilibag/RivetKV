import type { ClusterStatus, GroupStatus, NodeEndpoint, RaftRole } from '../types/api';
import type { NodeMetrics, NodeSnapshot, Snapshot } from '../types/telemetry';
import { parsePrometheus, toNodeMetrics } from '../utils/prometheus';
import { ApiError, expectOk, send } from './http';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isRole = (v: unknown): v is RaftRole => v === 'leader' || v === 'follower' || v === 'candidate';

function parseGroup(raw: unknown): GroupStatus | null {
  if (!isRecord(raw)) return null;
  const { id, role, leader, term, commit, applied, last, snapshot, healthy, match } = raw;
  if (
    typeof id !== 'number' || !isRole(role) || typeof leader !== 'number' || typeof term !== 'number' ||
    typeof commit !== 'number' || typeof applied !== 'number' || typeof last !== 'number' ||
    typeof snapshot !== 'number' || typeof healthy !== 'boolean'
  ) {
    return null;
  }
  const group: GroupStatus = { id, role, leader, term, commit, applied, last, snapshot, healthy };
  if (isRecord(match)) {
    group.match = Object.fromEntries(Object.entries(match).filter((e): e is [string, number] => typeof e[1] === 'number'));
  }
  return group;
}

export function parseClusterStatus(raw: unknown): ClusterStatus {
  if (!isRecord(raw) || typeof raw.cluster !== 'string' || typeof raw.node !== 'number' || typeof raw.quorum !== 'number') {
    throw new ApiError('http', 'Unexpected /v1/cluster response shape');
  }
  const groups = (Array.isArray(raw.groups) ? raw.groups : []).map(parseGroup);
  if (groups.some((g) => g === null)) throw new ApiError('http', 'Unexpected group shape in /v1/cluster');
  return { cluster: raw.cluster, node: raw.node, quorum: raw.quorum, groups: groups as GroupStatus[] };
}

/** True for 200, false for 503. Other statuses are errors. */
export async function fetchHealth(node: NodeEndpoint, signal?: AbortSignal): Promise<boolean> {
  const response = await send(node.basePath, '/health', { signal });
  if (response.status === 503) return false;
  await expectOk(response);
  return true;
}

/** Resolves null on 404, which is how a standalone server answers. */
export async function fetchClusterStatus(node: NodeEndpoint, signal?: AbortSignal): Promise<ClusterStatus | null> {
  const response = await send(node.basePath, '/v1/cluster', { signal });
  if (response.status === 404) return null;
  await expectOk(response);
  return parseClusterStatus(await response.json());
}

export async function fetchMetrics(node: NodeEndpoint, signal?: AbortSignal): Promise<NodeMetrics> {
  const response = await expectOk(await send(node.basePath, '/metrics', { signal }));
  return toNodeMetrics(parsePrometheus(await response.text()));
}

export async function probeNode(node: NodeEndpoint, signal?: AbortSignal): Promise<NodeSnapshot> {
  const [health, status, metrics] = await Promise.allSettled([
    fetchHealth(node, signal),
    fetchClusterStatus(node, signal),
    fetchMetrics(node, signal),
  ]);
  const transport = [health, status, metrics].filter(
    (r): r is PromiseRejectedResult => r.status === 'rejected' && r.reason instanceof ApiError &&
      (r.reason.kind === 'network' || r.reason.kind === 'proxy' || r.reason.kind === 'timeout'),
  );
  const answered = [health, status, metrics].some(
    (r) => r.status === 'fulfilled' || (r.reason instanceof ApiError && r.reason.kind === 'http'),
  );
  const first = transport[0]?.reason as ApiError | undefined;
  return {
    node,
    reachable: answered,
    healthOk: health.status === 'fulfilled' ? health.value : null,
    status: status.status === 'fulfilled' ? status.value : null,
    metrics: metrics.status === 'fulfilled' ? metrics.value : null,
    error: answered ? null : (first?.message ?? 'No response'),
  };
}

export async function collectSnapshot(nodes: readonly NodeEndpoint[], signal?: AbortSignal): Promise<Snapshot> {
  const results = await Promise.all(nodes.map((n) => probeNode(n, signal)));
  return { at: Date.now(), nodes: results };
}
