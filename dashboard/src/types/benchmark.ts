/**
 * Import schema for benchmark results (rivetkv.benchmark/v1).
 *
 * The dashboard never ships numbers of its own. A result file is produced by
 * the backend benchmark harness and loaded by file picker or from
 * public/benchmarks/index.json. Durations are integers in nanoseconds so no
 * precision is lost; memory is in bytes; rates are per second.
 */

export const BENCHMARK_SCHEMA = 'rivetkv.benchmark/v1';
export const BENCHMARK_INDEX_SCHEMA = 'rivetkv.benchmark.index/v1';

export type BenchmarkMode = 'single-node' | 'replicated';
export type BenchmarkOperation = 'write' | 'read' | 'mixed' | 'scan';

export interface LatencyPercentiles {
  p50Ns: number;
  p95Ns: number;
  p99Ns: number;
  p999Ns: number;
  maxNs: number;
  meanNs?: number;
}

export interface BenchmarkEnvironment {
  os: string;
  arch: string;
  cpuModel?: string;
  logicalCores: number;
  memoryBytes: number;
  goVersion: string;
  /** True when the nodes ran in containers. */
  containerized: boolean;
  gitCommit: string;
  gitDirty: boolean;
}

export interface BenchmarkConfig {
  mode: BenchmarkMode;
  /** Voters; 1 for single-node. */
  nodes: number;
  /** Independent Raft groups; 1 for single-node. */
  groups: number;
  durationSeconds: number;
  warmupSeconds: number;
  clientConcurrency: number;
  keyBytes: number;
  valueBytes: number;
  /** Fraction of operations that are reads, 0 to 1. */
  readFraction: number;
  keyspaceSize: number;
  distribution: 'uniform' | 'zipfian' | 'sequential';
  /** False when the server ran with -async. */
  syncWrites: boolean;
  memtableBytes: number;
  cacheBytes: number;
  bloomEnabled: boolean;
  compactAfter: number;
  /** Free-form extra flags for the Configuration panel. */
  extra?: Record<string, string | number | boolean>;
}

export interface BenchmarkWorkload {
  name: string;
  operation: BenchmarkOperation;
  operations: number;
  errors: number;
  durationSeconds: number;
  throughputOpsPerSecond: number;
  latency: LatencyPercentiles;
}

export interface BenchmarkRun {
  schema: typeof BENCHMARK_SCHEMA;
  /** Stable unique id, safe in a URL. */
  id: string;
  name: string;
  /** RFC 3339 */
  createdAt: string;
  environment: BenchmarkEnvironment;
  config: BenchmarkConfig;
  workloads: BenchmarkWorkload[];
  memory?: { peakResidentBytes: number; heapInUseBytes?: number };
  cache?: { hits: number; misses: number };
  bloom?: { negatives: number; positives: number; falsePositives: number };
  recovery?: { runs: Array<{ durationNs: number; walBytes: number }> };
  election?: { runs: Array<{ durationNs: number }> };
}

export interface BenchmarkIndex {
  schema: typeof BENCHMARK_INDEX_SCHEMA;
  results: Array<{ id: string; name: string; file: string; createdAt: string }>;
}
