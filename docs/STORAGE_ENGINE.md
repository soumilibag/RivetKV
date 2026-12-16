# Storage and recovery · format RC01

Keys are nonempty byte strings up to 4 KiB. Values can be empty and are
limited to 4 MiB. Go strings preserve arbitrary bytes. Ordering is unsigned
lexicographic byte order. A delete writes a marker even for an absent key.

## Record layout

WALs and SSTables both contain concatenated frames. All integers are
little-endian. See [log.go](../internal/storage/log.go).

| Offset | Bytes | Field |
|---:|---:|---|
| 0 | 4 | ASCII RC01 |
| 4 | 4 | payload length, starting at offset 16 |
| 8 | 4 | CRC32C of bytes 0 through 7 |
| 12 | 4 | CRC32C of payload |
| 16 | 1 | 0 for PUT, 1 for DELETE |
| 17 | 8 | signed Unix nanoseconds for expiry, zero for no TTL |
| 25 | 4 | key length |
| 29 | variable | key followed by remaining value bytes |

CRC32C uses the Castagnoli polynomial. The decoder bounds lengths before
allocating. Under the default policy, mutation order is append, sync file,
update skip list, return. A failed sync has an uncertain outcome. A write
can replay even if a client did not receive success. Async mode omits the
per-operation sync. Both modes sync on rotation and clean shutdown.

## Checkpoints

1. Before the next write, rotate when estimated mutable size reaches its
   target or the log reaches twice that target. Sync the old log, create
   the next numbered WAL and sync the directory before using it.
2. Freeze the old list, then emit one record per key in ascending order to
   a uniquely named run. Sync and validate the run. At the configured
   threshold, merge all runs into a new file. Equal keys prefer newer runs.
3. Sync the directory. Write and sync MANIFEST.tmp, rename it to MANIFEST,
   then sync the directory again. The manifest contains JSON with Through
   (last flushed WAL number) and Tables (oldest to newest, each with Name,
   Count and Size), followed by four bytes of CRC32C over the JSON.
4. Install the new view and retire obsolete files. Only manifest-listed
   runs participate in recovery. Earlier WALs are ignored. Interrupted
   publication can leave unreferenced files.
5. On restart validate the manifest, file sizes, record counts, ordering and
   checksums. Rebuild indexes and replay Through+1, then Through+2 if present.
   In the latter case the earlier list resumes flushing. Only the active WAL
   can have an incomplete suffix truncated to the last complete frame. A
   partial frame in a sealed WAL, a complete frame with an invalid checksum
   or a missing required file prevents startup.

## Reads and costs

- Skip-list heights follow a geometric distribution capped at 20.
  Expected search and insertion take O(log n) comparisons at intended sizes,
  worst case O(n), with O(n) links. Comparisons can examine long key prefixes.
- Point reads check active and frozen memory, then runs newest first.
  A matching deletion or expired value ends the search. Expiry uses wall
  time at read, persisted as an absolute deadline. Compaction preserves
  tombstones and expired entries to avoid resurrection.
- Each run has a roughly ten-bit-per-key Bloom filter with seven probes
  and one sparse key and file offset per logical 16 KiB block. Large records
  occupy a block alone. Binary search costs O(log blocks) per candidate run.
  A seek may advance into the next block. The LRU holds raw block bytes,
  keyed by run name and offset. Indexes and filters rebuild in O(file bytes).
- SCAN merges sorted cursors under one read lock and one timestamp. For R
  runs and K distinct keys visited, selection takes O(K × (R+2)) after seeks,
  plus decoding and output. Full compaction uses the same linear selection
  across R table cursors, holding roughly one block per input plus indexes.
- More runs increase read amplification through extra probes and disk reads.
  Full merges increase write amplification by rewriting older live data.
  Old and new files coexist during publication, increasing temporary space
  amplification. Retained tombstones and expired data add lasting space cost.
