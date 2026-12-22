# Performance measurements

## HTTP workload matrix

[Full comparison](measurements/results.md) · [Raw per-run samples](measurements/samples.csv) · [Harness](../scripts/benchmark_matrix.py)

Across 120 timed windows the harness recorded 186,476 attempts and no
HTTP errors. For 1,024 keys at 90% reads, replicated throughput peaked
at 78.8 ops/s with four clients. At 32 clients it was 68.6 ops/s, while
p99 rose from 28.66 ms at one client to 541.08 ms at 32. A shard permits
only one outstanding local proposal and serializes read barriers as well
as writes. The pattern is consistent with queuing. These measurements
do not isolate how much time was spent on replication versus sync.

Each trial starts fresh Linux processes with a temporary database on ext4.
The single-node server syncs its WAL. The three-voter cluster uses one Raft
group, a 64-entry snapshot threshold and durable replicated writes. A client
sticks to one HTTP endpoint, distributing clients round-robin across voters.
All clients run on the same host. GETs in replicated mode also pass through
Raft, so even a read-heavy mix exercises disk sync and consensus.

| Variable | Settings |
|---|---|
| Host | Ryzen 5 7520U, Ubuntu WSL2, 8 logical CPUs, about 3.5 GiB guest memory |
| Runtime | Go 1.26.8 linux/amd64, Python HTTP/1.1 clients |
| Dataset | 128 or 1,024 preloaded 16-byte keys, 128-byte values |
| Requests | Uniform keys, 90% GET or 10% GET by probability, remaining operations overwrite via PUT |
| Clients | 1, 4, 8, 16, 32 closed-loop workers, one outstanding request per client |
| Timing | 1 s warm-up per case, 3 s issuing timed requests, then drain pending requests |
| Repetition | Three fresh starts per mode and dataset, ten cases in seeded shuffled order per start |

Reproduce from the root with a fresh output directory.

```sh
TMPDIR=/var/tmp make benchmark-matrix BENCH_FLAGS="--out bin/reproduction"
python3 -B scripts/benchmark_matrix.py --summarize --out bin/reproduction
```

Each CSV row reports measured elapsed time, attempts, errors, successful
operations per second and nearest-rank latency percentiles for successful
operations. The table uses the median of the three per-run estimates for
each statistic and sums errors. Each workload mix combines GET and PUT
latencies. Cases within a trial share state and caches. Trial order,
background host activity, sync latency, snapshot timing, retries and the
Python load generator can all affect results. Short trials with hundreds
of requests give noisy p99 estimates. Both datasets are small enough to
fit in memory. These are local comparisons, not capacity estimates.

The server executable was built from the journal implementation in
`22baaf9`. The per-run metadata records the checkout at measurement time.
Other work continued in the shared workspace during the experiment.
The harness checks the binary digest before every block. Later startup
sync and vote-validation changes are outside this measurement.

## Journal write regression

`TestJournalBoundedWrite` creates a 1 MiB snapshot payload, then persists
a no-op log entry and a separate commit advance. The initial file was
1,048,653 bytes. The two records added 112 bytes in total. This measures
logical file growth only. Filesystem block allocation, actual device
traffic, LSM projection writes and checkpoint replacements are separate.
There is no before/after throughput claim.

## Single-node baseline · 2026-12-16

Run from Ubuntu WSL2 with Go 1.26.8 on Linux amd64, Ryzen 5 7520U,
8 Go logical processors, approximately 3.5 GiB guest RAM.
The Go temporary directory defaults to tmpfs here, so use ext4 explicitly.

    findmnt -T /var/tmp
    TMPDIR=/var/tmp go test -run '^$' -bench . -benchtime=500ms -benchmem ./internal/storage

| Engine workload | Timed operations | ns/op | B/op | allocs/op |
|---|---:|---:|---:|---:|
| get | 2,820,078 | 298.2 | 0 | 0 |
| sync | 223 | 2,685,857 | 176 | 1 |
| async | 338,701 | 2,872 | 194 | 1 |
| mixed90 | 2,296 | 278,071 | 17 | 0 |

One exploratory run, no dedicated warmup beyond Go calibration and
preloading 1,024 keys. Single caller, cyclic 8-byte keys, 128-byte values,
overwrites only, 90% reads in mixed90. Timing excludes setup and close.
Pure reads hit memory. Async writes can finish before stable storage.
The sync sample is small, the guest shares hardware and the host was
also running other work. These means do not measure HTTP throughput,
tail latencies, power-loss safety or distributed performance.
Use multiple runs under controlled load before drawing comparisons.
