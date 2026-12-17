# Single-node architecture

```mermaid
flowchart TD
    C[rivetctl CLI or HTTP client] --> H[Go HTTP server]
    H --> D[Storage engine]
    H --> M[Prometheus endpoint]
    D -->|append, then sync by default| W[Active WAL]
    W -->|on successful write| A[Mutable skip list]
    A -->|rotate| F[Frozen skip list]
    F --> B[Background flush]
    B --> T[Sorted runs]
    T -->|threshold| X[Full merge]
    X --> P[Publish manifest]
    B --> P
    D -->|read newest first| A
    D --> F
    D --> I[Bloom filter and sparse index]
    I --> L[Block LRU]
    L -->|miss| T
```

The command in `cmd/rivetkv` opens a private data directory, installs
HTTP timeouts and waits for SIGINT or SIGTERM. Shutdown allows 10 seconds
to drain HTTP, waits for a pending flush, syncs the WAL and closes files.
The command in `cmd/rivetctl` talks to the same HTTP interface as external clients.

## Concurrency

A directory flock excludes another cooperating writer on Linux.
One RWMutex serializes WAL append and publication to memory. It also protects
the read view for each GET or SCAN. Concurrent reads share this lock and use
positional file reads. The cache has its own mutex. Reads can delay writes
during disk access. A single writer can hold the lock through fsync.

One background task at a time reads an immutable skip list and immutable
files. During this work the new mutable list accepts writes. If it also fills,
writers wait on a condition variable. Once the new manifest is durable,
an exclusive lock swaps the table slice, so no prior reader can still be
using a superseded file when it closes. A flush or WAL write failure
makes data operations fail until restart. Health checks report this state.

## Boundaries

The diagram above covers standalone mode. In cluster mode each voter
hosts an independent engine per group. The [Raft log](CONSENSUS.md) and
snapshot provide the recovery source for each engine. HTTP request IDs
correlate access logs. A separate Idempotency-Key identifies a retried
cluster mutation. See [cluster operations](DISTRIBUTED_SYSTEMS.md).
