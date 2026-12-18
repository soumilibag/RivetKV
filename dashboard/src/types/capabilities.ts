/**
 * PROPOSED. Not implemented by RivetKV v0.2.0.
 * GET /v1/admin/capabilities on a node and GET /v1/lab/capabilities on the
 * lab controller. The dashboard enables a control only when its flag is true.
 */

export interface NodeCapabilities {
  schema: 'rivetkv.capabilities/v1';
  events: boolean;
  eventStream: boolean;
  traces: boolean;
}

export interface LabCapabilities {
  schema: 'rivetkv.lab.capabilities/v1';
  /** Compose project the controller is bound to. */
  project: string;
  stopNode: boolean;
  startNode: boolean;
  latency: boolean;
  packetLoss: boolean;
  partition: boolean;
  writers: boolean;
  verify: boolean;
  restore: boolean;
}
