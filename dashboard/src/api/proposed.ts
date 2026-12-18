/**
 * Adapters for endpoints that RivetKV v0.2.0 does NOT implement yet.
 * Shapes are defined in API_CONTRACT.md. Every call first needs the matching
 * capability flag; a 404 from a v0.2.0 node means "not implemented" and is
 * surfaced as `unavailable`, never as a fake success.
 */
import { LAB_BASE_PATH } from '../config/nodes';
import type { NodeEndpoint } from '../types/api';
import type { LabCapabilities, NodeCapabilities } from '../types/capabilities';
import type { ClusterEventPage } from '../types/events';
import type { ActiveFault, FaultRequest, LabState, VerifyResult, WriterConfig, WriterState } from '../types/lab';
import type { Trace, TracePage } from '../types/trace';
import { ApiError, expectOk, send } from './http';

export type Probed<T> = { available: true; value: T } | { available: false; reason: string };

async function probe<T>(base: string, path: string, signal?: AbortSignal): Promise<Probed<T>> {
  try {
    const response = await send(base, path, { signal });
    if (response.status === 404) return { available: false, reason: 'Not implemented by this backend' };
    await expectOk(response);
    return { available: true, value: (await response.json()) as T };
  } catch (error) {
    if (error instanceof ApiError && error.kind === 'aborted') throw error;
    return { available: false, reason: error instanceof Error ? error.message : 'Unavailable' };
  }
}

async function json<T>(base: string, path: string, init: Parameters<typeof send>[2] = {}): Promise<T> {
  const response = await expectOk(await send(base, path, init));
  return (await response.json()) as T;
}

const body = (value: unknown) => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(value),
});

/* Node-level (instrumented by the backend) */

export const fetchNodeCapabilities = (node: NodeEndpoint, signal?: AbortSignal) =>
  probe<NodeCapabilities>(node.basePath, '/v1/admin/capabilities', signal);

export const fetchEvents = (node: NodeEndpoint, since: number, limit = 200, signal?: AbortSignal) =>
  probe<ClusterEventPage>(node.basePath, `/v1/events?since=${since}&limit=${limit}`, signal);

export const eventStreamUrl = (node: NodeEndpoint): string => `${node.basePath}/v1/events/stream`;

export const fetchTraces = (node: NodeEndpoint, query: URLSearchParams, signal?: AbortSignal) =>
  probe<TracePage>(node.basePath, `/v1/traces?${query}`, signal);

export const fetchTrace = (node: NodeEndpoint, requestId: string, signal?: AbortSignal) =>
  probe<Trace>(node.basePath, `/v1/traces/${encodeURIComponent(requestId)}`, signal);

/* Lab controller (owns Docker; separate process) */

export const fetchLabCapabilities = (signal?: AbortSignal) =>
  probe<LabCapabilities>(LAB_BASE_PATH, '/v1/lab/capabilities', signal);

export const fetchLabState = (signal?: AbortSignal) => probe<LabState>(LAB_BASE_PATH, '/v1/lab/state', signal);

export const stopNode = (id: number) => json<LabState>(LAB_BASE_PATH, `/v1/lab/nodes/${id}/stop`, { method: 'POST' });
export const startNode = (id: number) => json<LabState>(LAB_BASE_PATH, `/v1/lab/nodes/${id}/start`, { method: 'POST' });

export const injectFault = (request: FaultRequest) =>
  json<ActiveFault>(LAB_BASE_PATH, '/v1/lab/faults', { method: 'POST', ...body(request) });
export const clearFault = (id: string) => json<LabState>(LAB_BASE_PATH, `/v1/lab/faults/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const clearAllFaults = () => json<LabState>(LAB_BASE_PATH, '/v1/lab/faults', { method: 'DELETE' });

export const startWriter = (config: WriterConfig) =>
  json<WriterState>(LAB_BASE_PATH, '/v1/lab/writers', { method: 'POST', ...body(config) });
export const stopWriter = (id: string) => json<WriterState>(LAB_BASE_PATH, `/v1/lab/writers/${encodeURIComponent(id)}`, { method: 'DELETE' });

export const verifyWrites = (writerId?: string) =>
  json<VerifyResult>(LAB_BASE_PATH, '/v1/lab/verify', { method: 'POST', timeoutMs: 60000, ...body({ writerId }) });

export const restoreHealthyCluster = () => json<LabState>(LAB_BASE_PATH, '/v1/lab/restore', { method: 'POST', timeoutMs: 120000 });
