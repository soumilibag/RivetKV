import type { Snapshot } from '../types/telemetry';
import type { Trace } from '../types/trace';
import type { ClusterEvent } from '../types/events';
import type { ClusterStatus } from '../types/api';
import { NODES } from '../config/nodes';
import { parsePrometheus, toNodeMetrics } from '../utils/prometheus';
import { base64UrlToBytes } from '../utils/base64';

export const recorded = import.meta.env.PROD || import.meta.env.MODE !== 'live';
interface Capture {
  frames: {
    at: number;
    title: string;
    nodes: { id: number; status: ClusterStatus; healthOk: boolean; metrics: string }[];
  }[];
  traces: Trace[];
  events: ClusterEvent[];
  rows: { key: string; value: string }[];
}
let loaded: Promise<Capture> | undefined;
export function capture() {
  return (loaded ??= fetch('/replay.json')
    .then(async (r) => {
      if (!r.ok) throw Error('Recording not found');
      return (await r.json()) as Capture;
    })
    .catch((error) => {
      loaded = undefined;
      throw error;
    }));
}
export function snapshots(data: Capture): Snapshot[] {
  return data.frames.map((frame) => ({
    at: frame.at,
    nodes: NODES.map((node) => {
      const n = frame.nodes.find((v) => v.id === node.id);
      return {
        node,
        reachable: !!n,
        healthOk: n?.healthOk ?? null,
        status: n?.status ?? null,
        metrics: n ? toNodeMetrics(parsePrometheus(n.metrics)) : null,
        error: n ? null : 'Voter stopped during this recording',
      };
    }),
  }));
}

export async function replayResponse(base: string, path: string, method: string) {
  if (method !== 'GET' || base.includes('/lab')) return new Response(null, { status: 404 });
  const data = await capture();
  const id = Number(base.split('/').pop());
  const url = new URL(path, 'http://replay.invalid');
  const q = url.searchParams;
  const resource = url.pathname;
  if (resource.startsWith('/v1/kv/')) {
    const row = data.rows.find((r) => r.key === resource.slice('/v1/kv/'.length));
    return row
      ? new Response(new Uint8Array(base64UrlToBytes(row.value)))
      : new Response(null, { status: 404 });
  }
  if (resource === '/v1/scan') {
    const raw = (key: string) => Array.from(base64UrlToBytes(key), (x) => String.fromCharCode(x)).join('');
    const lo = raw(q.get('start') || ''),
      hi = raw(q.get('end') || '');
    return Response.json(
      data.rows
        .filter((row) => raw(row.key) >= lo && (!hi || raw(row.key) < hi))
        .slice(0, Number(q.get('limit') ?? 100)),
    );
  }
  if (resource === '/v1/events') {
    const events = data.events
      .filter((e) => e.node === id && e.seq > Number(q.get('since')))
      .slice(0, Number(q.get('limit') ?? 200));
    return Response.json({ events, next: events.at(-1)?.seq ?? 0, oldest: events[0]?.seq ?? 0 });
  }
  if (resource === '/v1/traces') {
    const traces = data.traces
      .filter((t) => t.node === id)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    return Response.json({ traces });
  }
  if (resource.startsWith('/v1/traces/')) {
    const trace = data.traces.find((t) => t.node === id && t.requestId === resource.split('/').pop());
    if (trace) return Response.json(trace);
  }
  return new Response(null, { status: 404 });
}
