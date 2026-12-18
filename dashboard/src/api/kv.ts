import type { KvPair, NodeEndpoint, ScanPage, ValueResult } from '../types/api';
import { base64UrlToBytes, bytesToBase64Url } from '../utils/base64';
import { ApiError, expectOk, send } from './http';

/** Limits from internal/storage/log.go and the scan handler. */
export const MAX_KEY_BYTES = 4096;
export const MAX_VALUE_BYTES = 4 * 1024 * 1024;
export const MAX_SCAN_LIMIT = 1000;
export const DEFAULT_SCAN_LIMIT = 100;

const encodeKey = (key: Uint8Array): string => {
  if (key.length === 0 || key.length > MAX_KEY_BYTES) {
    throw new RangeError(`Keys must be 1 to ${MAX_KEY_BYTES} bytes`);
  }
  return bytesToBase64Url(key);
};

export interface PutOptions {
  /** Go duration string such as "30s" or "1h30m". Omit for no expiry. */
  ttl?: string;
  /** Reuse only for the exact same mutation; see docs/DISTRIBUTED_SYSTEMS.md. */
  idempotencyKey?: string;
  signal?: AbortSignal;
}

export async function putValue(node: NodeEndpoint, key: Uint8Array, value: Uint8Array<ArrayBuffer>, options: PutOptions = {}): Promise<string | null> {
  if (value.length > MAX_VALUE_BYTES) throw new RangeError('Value exceeds 4 MiB');
  const query = options.ttl ? `?ttl=${encodeURIComponent(options.ttl)}` : '';
  const headers: Record<string, string> = { 'Content-Type': 'application/octet-stream' };
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  const response = await expectOk(
    await send(node.basePath, `/v1/kv/${encodeKey(key)}${query}`, { method: 'PUT', headers, body: value, signal: options.signal, timeoutMs: 8000 }),
  );
  return response.headers.get('x-request-id');
}

export async function getValue(node: NodeEndpoint, key: Uint8Array, signal?: AbortSignal): Promise<ValueResult> {
  const response = await send(node.basePath, `/v1/kv/${encodeKey(key)}`, { signal, timeoutMs: 8000 });
  const requestId = response.headers.get('x-request-id');
  if (response.status === 404) return { found: false, value: new Uint8Array(), requestId };
  await expectOk(response);
  return { found: true, value: new Uint8Array(await response.arrayBuffer()), requestId };
}

export async function deleteValue(node: NodeEndpoint, key: Uint8Array, signal?: AbortSignal): Promise<string | null> {
  const response = await expectOk(await send(node.basePath, `/v1/kv/${encodeKey(key)}`, { method: 'DELETE', signal, timeoutMs: 8000 }));
  return response.headers.get('x-request-id');
}

export interface ScanOptions {
  /** Inclusive lower bound; omit for the beginning. */
  start?: Uint8Array;
  /** Exclusive upper bound; omit for the end. */
  end?: Uint8Array;
  limit?: number;
  signal?: AbortSignal;
}

interface RawItem {
  key: string;
  value: string;
}

const isRawItem = (v: unknown): v is RawItem =>
  typeof v === 'object' && v !== null && typeof (v as RawItem).key === 'string' && typeof (v as RawItem).value === 'string';

/**
 * A page can be shorter than `limit` even when more keys exist: pages stop at
 * 8 MiB of decoded data and cluster scans merge groups. Continue with
 * nextScanStart() until a page comes back empty.
 */
export async function scan(node: NodeEndpoint, options: ScanOptions = {}): Promise<ScanPage> {
  const limit = options.limit ?? DEFAULT_SCAN_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SCAN_LIMIT) {
    throw new RangeError(`limit must be an integer from 1 to ${MAX_SCAN_LIMIT}`);
  }
  const params = new URLSearchParams();
  if (options.start && options.start.length > 0) params.set('start', encodeKey(options.start));
  if (options.end && options.end.length > 0) params.set('end', encodeKey(options.end));
  params.set('limit', String(limit));
  const response = await expectOk(await send(node.basePath, `/v1/scan?${params}`, { signal: options.signal, timeoutMs: 10000 }));
  const body: unknown = await response.json();
  if (!Array.isArray(body) || !body.every(isRawItem)) throw new ApiError('http', 'Unexpected /v1/scan response shape');
  const items: KvPair[] = body.map((item) => ({ key: base64UrlToBytes(item.key), value: base64UrlToBytes(item.value) }));
  return { items, requestId: response.headers.get('x-request-id') };
}

/**
 * Smallest key greater than `last`: the key with a zero byte appended.
 * Returns null when `last` is too long to extend, per the README contract.
 */
export function nextScanStart(last: Uint8Array): Uint8Array | null {
  if (last.length >= MAX_KEY_BYTES) return null;
  const next = new Uint8Array(last.length + 1);
  next.set(last);
  return next;
}
