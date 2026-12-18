/**
 * PROPOSED. Not implemented by RivetKV v0.2.0.
 * Lab controller API for the Failure Lab. The controller is a separate
 * process that owns the Docker Compose project; nodes cannot restart
 * themselves and the browser never reaches Docker. See API_CONTRACT.md.
 */

export type ContainerState = 'running' | 'stopped' | 'restarting' | 'unknown';

export type FaultKind = 'latency' | 'packet_loss' | 'partition';

export interface LatencyFaultRequest {
  kind: 'latency';
  /** Node ids whose network traffic is delayed. */
  targets: number[];
  delayMs: number;
  jitterMs?: number;
}

export interface PacketLossFaultRequest {
  kind: 'packet_loss';
  targets: number[];
  /** 0 < lossPercent <= 100 */
  lossPercent: number;
}

export interface PartitionFaultRequest {
  kind: 'partition';
  /** Disjoint sides; nodes on different sides cannot reach each other. */
  sides: number[][];
}

export type FaultRequest =
  | LatencyFaultRequest
  | PacketLossFaultRequest
  | PartitionFaultRequest;

export type ActiveFault = FaultRequest & {
  id: string;
  /** RFC 3339 */
  createdAt: string;
};

export interface LabNodeState {
  id: number;
  container: ContainerState;
  /** RFC 3339 of the last container start, when known. */
  startedAt?: string;
}

export interface WriterConfig {
  ratePerSecond: number;
  keyPrefix: string;
  valueBytes: number;
  /** Go duration such as "30s"; omit for no expiry. */
  ttl?: string;
}

export interface WriterState extends WriterConfig {
  id: string;
  running: boolean;
  startedAt: string;
  attempted: number;
  /** Writes acknowledged with 2xx. Only these are checked by verify. */
  acknowledged: number;
  failed: number;
  lastError?: string;
  lastAcknowledgedAt?: string;
}

export interface LabState {
  project: string;
  nodes: LabNodeState[];
  faults: ActiveFault[];
  writers: WriterState[];
}

export interface VerifyResult {
  checked: number;
  missing: number;
  mismatched: number;
  /** At most 20 offending keys, base64url. */
  sample: string[];
  durationMs: number;
}
