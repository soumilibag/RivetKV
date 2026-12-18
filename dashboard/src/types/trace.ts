/**
 * PROPOSED. Not implemented by RivetKV v0.2.0.
 * Request trace schema for GET /v1/traces and GET /v1/traces/{requestId}.
 * The consensus log (Raft) and the storage WAL are separate planes.
 */

export type TraceMethod = 'PUT' | 'GET' | 'DELETE' | 'SCAN';

/** Where an event happened. Drives the Raft-log versus WAL distinction. */
export type TracePlane =
  | 'client'
  | 'routing'
  | 'consensus' // Raft log
  | 'state_machine'
  | 'storage'; // WAL, memtable, SSTables

export type TraceStage =
  | 'client_request'
  | 'route'
  | 'shard_select'
  | 'leader_forward'
  | 'raft_append'
  | 'raft_replicate'
  | 'raft_majority_ack'
  | 'raft_commit'
  | 'apply'
  | 'wal_append'
  | 'wal_sync'
  | 'memtable_insert'
  | 'memtable_lookup'
  | 'sstable_lookup'
  | 'client_response';

export type TraceOutcome = 'ok' | 'error' | 'retry';

export interface TraceEvent {
  seq: number;
  stage: TraceStage;
  plane: TracePlane;
  node: number;
  group?: number;
  /** Nanoseconds from trace start, placed by the coordinating node. */
  startNs: number;
  /** Absent for instantaneous events. */
  durationNs?: number;
  outcome: TraceOutcome;
  attrs?: Record<string, string | number | boolean>;
}

export interface TraceSummary {
  /** Equals the X-Request-ID response header. */
  requestId: string;
  idempotencyKey?: string;
  method: TraceMethod;
  /** base64url; absent for scans without a start bound. */
  key?: string;
  /** RFC 3339 with nanoseconds. */
  startedAt: string;
  durationNs: number;
  httpStatus: number;
  outcome: 'ok' | 'error';
  node: number;
  group?: number;
}

export interface Trace extends TraceSummary {
  events: TraceEvent[];
}

export interface TracePage {
  traces: TraceSummary[];
  next?: string;
}
