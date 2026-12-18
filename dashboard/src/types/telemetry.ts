import type { ClusterStatus, GroupStatus, NodeEndpoint } from './api';

/**
 * Parsed from GET /metrics. Names drop the `rivetkv_` prefix. A field is null
 * when the server did not expose it. All counters reset when the node restarts.
 */
export interface NodeMetrics {
  requestsTotal: number | null;
  errorsTotal: number | null;
  requestSecondsTotal: number | null;
  /** Active plus immutable memtable bytes. */
  memtableBytes: number | null;
  cacheBytes: number | null;
  /** Number of SSTables ("tables"). */
  tables: number | null;
  activeWalBytes: number | null;
  flushesTotal: number | null;
  compactionsTotal: number | null;
  cacheHitsTotal: number | null;
  cacheMissesTotal: number | null;
  bloomNegativeTotal: number | null;
  bloomPositiveTotal: number | null;
  bloomFalsePositiveTotal: number | null;
  raftGroups: number | null;
  raftLeaders: number | null;
}

export type MetricKey = keyof NodeMetrics;

export interface NodeSnapshot {
  node: NodeEndpoint;
  /** True when the node answered any request at the HTTP level. */
  reachable: boolean;
  /** /health result: true for 200, false for 503, null if unanswered. */
  healthOk: boolean | null;
  /** Null when standalone (404) or when the request failed. */
  status: ClusterStatus | null;
  metrics: NodeMetrics | null;
  /** First transport error, set only when the node is unreachable. */
  error: string | null;
}

export interface Snapshot {
  /** Epoch milliseconds when every node probe had settled. */
  at: number;
  nodes: NodeSnapshot[];
}

/** Counter deltas between two consecutive snapshots for one node. */
export interface NodeRate {
  /** Requests per second; null if a counter reset or data was missing. */
  rps: number | null;
  requests: number;
  /** Increase of rivetkv_request_duration_seconds_total. */
  seconds: number;
}

export interface RatePoint {
  at: number;
  byNode: Record<number, NodeRate>;
}

/** Scope selected in the top bar: whole cluster or one node id. */
export type Scope = 'all' | number;

export interface GroupNodeView extends GroupStatus {
  nodeId: number;
}

export type GroupState = 'available' | 'electing' | 'unavailable';

/** Cluster-wide interpretation of one Raft group from reachable nodes only. */
export interface GroupView {
  id: number;
  quorum: number;
  voters: number;
  /** Voters that answered /v1/cluster with this group. */
  reachable: number;
  members: GroupNodeView[];
  /** Highest-term healthy self-reported leader, or null. */
  leaderNode: number | null;
  term: number;
  /** Nodes still claiming leadership with an older term. */
  staleLeaders: number[];
  campaigning: number[];
  state: GroupState;
}

export type Availability = 'available' | 'degraded' | 'electing' | 'unavailable';

export type EventSeverity = 'info' | 'ok' | 'warn' | 'error';

/** A change this dashboard observed between two polls. Not a server event. */
export interface ObservedEvent {
  id: string;
  at: number;
  severity: EventSeverity;
  title: string;
  detail?: string;
  nodeId?: number;
  groupId?: number;
}
