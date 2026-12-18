import { BENCHMARK_SCHEMA, type BenchmarkRun } from '../types/benchmark';
export function parseRun(input: unknown): BenchmarkRun {
  const r = input as BenchmarkRun;
  const valid = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (
    r?.schema !== BENCHMARK_SCHEMA ||
    typeof r.id !== 'string' ||
    !/^[\w.-]+$/.test(r.id) ||
    typeof r.name !== 'string' ||
    typeof r.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(r.createdAt)) ||
    !['single-node', 'replicated'].includes(r.config?.mode) ||
    !r.environment ||
    typeof r.environment.os !== 'string' ||
    typeof r.environment.arch !== 'string' ||
    ![r.environment.logicalCores, r.environment.memoryBytes].every(valid) ||
    typeof r.config.syncWrites !== 'boolean' ||
    typeof r.config.bloomEnabled !== 'boolean' ||
    ![
      r.config.groups,
      r.config.warmupSeconds,
      r.config.keyBytes,
      r.config.readFraction,
      r.config.keyspaceSize,
      r.config.memtableBytes,
      r.config.cacheBytes,
      r.config.compactAfter,
    ].every(valid) ||
    r.config.readFraction > 1 ||
    !['uniform', 'zipfian', 'sequential'].includes(r.config.distribution) ||
    ![r.config.nodes, r.config.clientConcurrency, r.config.durationSeconds, r.config.valueBytes].every(
      valid,
    ) ||
    !Array.isArray(r.workloads) ||
    !r.workloads.length ||
    !r.workloads.every(
      (w) =>
        typeof w?.name === 'string' &&
        w.name.length > 0 &&
        w.latency?.p50Ns <= w.latency?.p95Ns &&
        w.latency?.p95Ns <= w.latency?.p99Ns &&
        w.latency?.p99Ns <= w.latency?.p999Ns &&
        w.latency?.p999Ns <= w.latency?.maxNs &&
        ['read', 'write', 'mixed', 'scan'].includes(w.operation) &&
        [
          w.errors,
          w.operations,
          w.durationSeconds,
          w.throughputOpsPerSecond,
          w.latency?.p50Ns,
          w.latency?.p95Ns,
          w.latency?.p99Ns,
          w.latency?.p999Ns,
          w.latency?.maxNs,
        ].every(valid),
    )
  )
    throw Error('Expected a RivetKV v1 benchmark with workloads and latency percentiles.');
  return r;
}
