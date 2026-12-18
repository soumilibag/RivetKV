import type { NodeMetrics } from '../types/telemetry';

/**
 * Minimal parser for the Prometheus text exposition format. RivetKV emits
 * unlabeled `name value` samples; labels, if ever added, are ignored and
 * later samples of the same name win.
 */
export function parsePrometheus(text: string): Map<string, number> {
  const samples = new Map<string, number>();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const match = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{[^}]*\})?\s+(\S+)/.exec(line);
    if (!match) continue;
    const value = Number(match[2]);
    if (Number.isFinite(value)) samples.set(match[1] as string, value);
  }
  return samples;
}

export function toNodeMetrics(samples: Map<string, number>): NodeMetrics {
  const get = (name: string): number | null => samples.get(`rivetkv_${name}`) ?? null;
  return {
    requestsTotal: get('requests_total'),
    errorsTotal: get('errors_total'),
    requestSecondsTotal: get('request_duration_seconds_total'),
    memtableBytes: get('memtable_bytes'),
    cacheBytes: get('cache_bytes'),
    tables: get('tables'),
    activeWalBytes: get('active_wal_bytes'),
    flushesTotal: get('flushes_total'),
    compactionsTotal: get('compactions_total'),
    cacheHitsTotal: get('cache_hits_total'),
    cacheMissesTotal: get('cache_misses_total'),
    bloomNegativeTotal: get('bloom_negative_total'),
    bloomPositiveTotal: get('bloom_positive_total'),
    bloomFalsePositiveTotal: get('bloom_false_positive_total'),
    raftGroups: get('raft_groups'),
    raftLeaders: get('raft_leaders'),
  };
}
