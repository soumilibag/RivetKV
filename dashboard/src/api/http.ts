/**
 * The only module that calls fetch. Everything the dashboard sends goes
 * through here so timeouts, cancellation and error mapping stay uniform.
 */

import { recorded, replayResponse } from './recording';
export type ApiErrorKind =
  | 'network' // connection failed before any HTTP response
  | 'proxy' // dev proxy could not reach the backend
  | 'timeout'
  | 'aborted' // cancelled by the caller
  | 'http'; // backend answered with a non-success status

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | null;
  readonly requestId: string | null;

  constructor(
    kind: ApiErrorKind,
    message: string,
    status: number | null = null,
    requestId: string | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.requestId = requestId;
  }
}

export interface RequestOptions {
  method?: 'GET' | 'PUT' | 'DELETE' | 'POST';
  headers?: Record<string, string>;
  body?: BodyInit;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export const DEFAULT_TIMEOUT_MS = 4000;

/** What each status means for RivetKV v0.2.0 (see internal/api/api.go). */
const STATUS_TEXT: Record<number, string> = {
  400: 'Invalid request: key, TTL, range or Idempotency-Key was rejected',
  404: 'Not found',
  409: 'Idempotency-Key was already used for a different mutation',
  413: 'Value exceeds the 4 MiB limit',
  500: 'The server failed to complete the operation',
  503: 'Replication unavailable: no leader or no quorum reachable',
};

export async function send(basePath: string, path: string, options: RequestOptions = {}): Promise<Response> {
  if (recorded) return replayResponse(basePath, path, options.method ?? 'GET');
  const timeoutMs = options.timeoutMs ?? (basePath.includes('/lab') ? 18000 : DEFAULT_TIMEOUT_MS);
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

  let response: Response;
  try {
    response = await fetch(basePath + path, {
      method: options.method ?? 'GET',
      headers: options.headers,
      body: options.body,
      signal,
      cache: 'no-store',
    });
  } catch (error) {
    if (options.signal?.aborted) throw new ApiError('aborted', 'Request cancelled');
    if (timeout.aborted) throw new ApiError('timeout', `No response within ${timeoutMs} ms`);
    throw new ApiError('network', error instanceof Error ? error.message : 'Network error');
  }

  const proxyCode = response.headers.get('x-rivet-proxy-error');
  if (proxyCode !== null || response.status === 502 || response.status === 504) {
    throw new ApiError('proxy', `Backend unreachable${proxyCode ? ` (${proxyCode})` : ''}`, response.status);
  }
  return response;
}

/** Converts a non-2xx response into an ApiError carrying the request id. */
export async function expectOk(response: Response): Promise<Response> {
  if (response.ok) return response;
  const requestId = response.headers.get('x-request-id');
  const body = (await response.text().catch(() => '')).trim();
  const known = STATUS_TEXT[response.status];
  let detail = '';
  if (response.headers.get('content-type')?.includes('application/json')) {
    try {
      detail = JSON.parse(body).error?.message;
    } catch {
      /* keep status */
    }
  }
  const message = detail || known || body || `HTTP ${response.status}`;
  throw new ApiError('http', message, response.status, requestId);
}

export function isAbort(error: unknown): boolean {
  return error instanceof ApiError && error.kind === 'aborted';
}

export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    return error.requestId ? `${error.message} (request ${error.requestId})` : error.message;
  }
  return error instanceof Error ? error.message : 'Unknown error';
}
