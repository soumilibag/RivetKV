/**
 * Types for endpoints that exist in RivetKV v0.2.0. Field names mirror
 * internal/cluster/router.go (Node.Status) and internal/api/api.go.
 */

export interface NodeEndpoint {
  /** Voter id; equals the node's -node flag and the Raft node id. */
  readonly id: number;
  readonly name: string;
  /** Same-origin path prefix that the dev proxy forwards to this node. */
  readonly basePath: string;
}

export type RaftRole = 'leader' | 'follower' | 'candidate';

/** One element of GET /v1/cluster `groups`. Values are this node's local view. */
export interface GroupStatus {
  id: number;
  role: RaftRole;
  /** Last leader id this node knows about; 0 when unknown. */
  leader: number;
  term: number;
  commit: number;
  applied: number;
  /** Last log index held by this node. */
  last: number;
  /** Index covered by the latest snapshot (log is truncated up to it). */
  snapshot: number;
  /** False once the group has recorded a fault. */
  healthy: boolean;
  /** Present only when role is leader: replicated index per node id. */
  match?: Record<string, number>;
}

/** GET /v1/cluster. Absent (404) when the server runs standalone. */
export interface ClusterStatus {
  cluster: string;
  /** The answering node's id. */
  node: number;
  groups: GroupStatus[];
  quorum: number;
}

/** One decoded element of GET /v1/scan. */
export interface KvPair {
  key: Uint8Array;
  value: Uint8Array;
}

export interface ScanPage {
  items: KvPair[];
  /** X-Request-ID of the HTTP attempt; matches the server's JSON log. */
  requestId: string | null;
}

export interface ValueResult {
  found: boolean;
  value: Uint8Array;
  requestId: string | null;
}
