# Single-node baseline · 2026-12-16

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
