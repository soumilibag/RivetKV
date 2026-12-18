/**
 * PROPOSED. Not implemented by RivetKV v0.2.0.
 * Schema for GET /v1/events and the SSE stream GET /v1/events/stream.
 * See API_CONTRACT.md section "Cluster events".
 */

export type ClusterEventType =
  | 'node.started'
  | 'node.stopping'
  | 'raft.election_started'
  | 'raft.leader_elected'
  | 'raft.role_changed'
  | 'raft.term_changed'
  | 'raft.snapshot_taken'
  | 'raft.snapshot_installed'
  | 'raft.log_truncated'
  | 'storage.memtable_frozen'
  | 'storage.flush_completed'
  | 'storage.compaction_started'
  | 'storage.compaction_completed'
  | 'lab.fault_injected'
  | 'lab.fault_cleared';

export type ClusterEventSeverity = 'info' | 'warn' | 'error';

export interface ClusterEvent {
  /** Per-node monotonically increasing sequence; resume with Last-Event-ID. */
  seq: number;
  /** RFC 3339 with nanoseconds, from the emitting node's wall clock. */
  at: string;
  node: number;
  group?: number;
  type: ClusterEventType;
  severity: ClusterEventSeverity;
  message: string;
  fields?: Record<string, string | number | boolean>;
}

export interface ClusterEventPage {
  events: ClusterEvent[];
  /** Pass as `since` to continue; equals the last returned seq. */
  next: number;
  /** Oldest seq still buffered; a larger `since` gap means events were dropped. */
  oldest: number;
}
