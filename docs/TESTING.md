# Verification

Run from Linux or Ubuntu WSL2 with Go, GCC, Make and curl.

    make vet test test-race smoke
    go test -race -count=3 ./internal/storage
    go test -run '^$' -fuzz FuzzFrame -fuzztime 5s -parallel 2 ./internal/storage
    TMPDIR=/var/tmp make benchmark
    bash scripts/docker-smoke.sh

Docker requires the Compose v2 plugin and daemon access. The Docker test
creates a separate project, writes a value, restarts the service and reads
it back. The EXIT trap removes that test volume. Override RC_TEST_PORT if
the default test port is occupied. Native smoke starts a child on 18081,
uses a scratch directory and verifies a bounded scan after SIGTERM.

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
- Plain HTTP without authentication is intended for local development.
  Do not expose the service to untrusted networks. No transactions,
  replication, sharding, distributed consistency or dashboard in this release.
