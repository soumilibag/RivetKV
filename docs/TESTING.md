# Verification

Run from Linux or Ubuntu WSL2 with Go, GCC, Make and curl.

    make vet test test-race smoke
    go test -race -count=3 ./internal/storage
    go test -run '^$' -fuzz FuzzFrame -fuzztime 5s -parallel 2 ./internal/storage
    TMPDIR=/var/tmp make benchmark
    make build && TMPDIR=/var/tmp python3 scripts/crash_stress.py
    bash scripts/docker-smoke.sh

Docker requires the Compose v2 plugin and daemon access. The Docker test
creates a separate project, writes a value, restarts the service and reads
it back. The EXIT trap removes that test volume. Override RIVETKV_TEST_PORT if
the default test port is occupied. Native smoke starts a child on 18081,
uses a scratch directory and verifies a bounded scan after SIGTERM.

The Python 3 stress check starts a private loopback server on a temporary
port. Eight clients overwrite disjoint binary keys, delete a rotating fifth
of them and verify point reads. After each batch the harness sends SIGKILL
to its own server, reopens the same directory and checks the full ordered
scan against the expected state. Twelve cycles exercise 1,920 PUTs,
384 DELETEs and 1,920 point reads. The kill follows client acknowledgements.
This does not test a power cut or guarantee a kill at a particular I/O step.

| Test | Failure it targets |
|---|---|
| TestSkipList | Lost overwrites or out-of-order traversal |
| TestTornTail / TestCorruption | Every cut in the final frame and one bit flipped in each byte |
| TestTable | Incorrect sparse seeks, Bloom false negatives, cache overflow and deleted values returning after merge |
| TestModelAcrossCompaction | Divergence from a seeded map across reopen cycles with Bloom and cache on and off |
| TestExpiryShadowsOlderValue | Old value returning after expiry or compaction |
| TestConcurrent | Concurrent writers and scans, second writer opening a directory |
| TestProcessExit | Child exits without calling Close during normal WAL rotation |
| TestDiskCorruption / TestMissingActiveLogFailsClosed | Invalid metadata, damaged runs and logs, missing active WAL |
| TestHTTP | Binary transport, request IDs, errors, TTL syntax and metrics |
| TestDamagedFrozenLog | Reject a truncated sealed file without modifying it |
| TestInvalidQuery | Reject malformed escapes or duplicate parameters before mutation or scan |
| TestLimitsAcrossRestart | Maximum binary key and value, empty value, scan byte budget and continuation |
| TestCloseWithWriters | Wake blocked writers on shutdown and preserve completed writes |

## Repeated leader loss and consistency checking

The [saved 15-cycle run](measurements/failover.jsonl) used the journal
with restart sync and same-term vote validation (`c0e06f5`) and the harness
in `c457b45`. The run completed 1,440 acknowledged unique-key writes and
15 ten-operation shared-key histories with 475 extra attempts across both
types of traffic. Median and maximum observed leader replacement intervals
were 679.24 ms and 1,336.78 ms. All scan comparisons and the final offline
agreement check passed. To replay the history checks from the repository root,
run `python3 -B scripts/raft_stress.py --verify docs/measurements/failover.jsonl`.

Build in Linux using Go 1.26 and Python 3.10 or later. The harness launches
three private voters with a new directory, one Raft group and a snapshot
threshold of eight. Use a fresh output filename for each run.

```sh
TMPDIR=/var/tmp make raft-stress STRESS_FLAGS="--cycles 15 --batch 32 --seed 421 --out bin/history.jsonl"
python3 -B scripts/raft_stress.py --verify bin/history.jsonl
```

Three writers issue disjoint PUTs while three other clients race on one
fresh key. After a seeded 0–40 ms delay the harness sends SIGKILL to the
elected leader. It alternates restarting that voter immediately after observing
a replacement and leaving it down through the write batch. Ambiguous
transport errors and HTTP 503 responses retry across voters with the same
mutation ID. A failure to obtain a definitive result aborts the test.

1. **Client histories.** For each fresh key the checker considers every
   legal ordering of nine concurrent client operations and one final GET.
   An operation that finishes before another starts must precede it. A GET
   must match the latest PUT or return missing after DELETE. Memoization
   merges identical search states. A retried operation spans the first
   invocation through the successful response. Samples use a single
   monotonic client clock. This is a bounded, single-key check. It excludes
   TTL, scans, individual ambiguous attempts and cross-key transactions.
2. **Acknowledged keys.** After every cycle a paginated scan checks all
   expected keys, values, order and absence of extras. After killing all three
   processes and restarting them, the harness repeats the scan.
   Finally an offline reshard verifies matching committed snapshots and
   receipts from the three locked source directories before copying.
3. **Evidence.** Each JSONL row records client intervals in nanoseconds,
   method and base64url value (null for missing or deletion), plus election
   observations and cumulative counts. The last row records completion.
   `--verify` reruns the model and checks counters. Reproducing the disk
   checks requires a new run. The reported interval includes process
   shutdown and polling up to the first leader self-report. It does not
   measure how long a client waited for a successful mutation.

## Journal recovery

Run `go test -run 'Journal|Legacy' -v ./internal/cluster` for truncation,
corruption, vote retention, log suffix replacement, migration, snapshot
installation and the bounded append regression. Fuzz the parser separately.

```sh
go test -run '^$' -fuzz FuzzJournalRecovery -fuzztime 15s -parallel 2 ./internal/cluster
```

## Remaining limits

- Process-exit tests cannot establish power-loss safety. Durability assumes
  a persistent local filesystem honoring file and directory sync, atomic
  rename and locking. No disk failure tolerance, backups or repair tooling.
  A physically truncated WAL cannot always be distinguished from a torn tail.
- Memory targets cover estimated memtable sizes and cached payloads only.
  One insertion can overshoot. Metadata, request buffers, Go overhead and
  background work consume additional memory. No global RSS ceiling.
- TTL depends on the system clock. Disk space from expired values and
  deletions is not reclaimed yet. Startup scans all live tables. Crash
  leftovers may require offline inspection. No automated orphan cleanup.
- Plain HTTP and peer RPCs without authentication are intended for local
  development. Do not expose them to untrusted networks. See the separate
  [cluster tests and limitations](DISTRIBUTED_SYSTEMS.md).
