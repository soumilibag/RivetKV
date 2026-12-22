# Design record · December 16

## Identity

RivetKV is the selected name. KV identifies the key-value interface. The original RC01 file format stays compatible with existing data.
Use graphite text, a single teal accent and fixed-width keys and offsets.

Preliminary grouped public searches covered SiltreeDB, StrataWick, LogFen,
KeyMoraine, QuorumVale, SlateRaft, PebbleSpan, RangeCairn, LogTarn, KeyTor,
ShardRill, QuorumRill, SiltIndex, RaftCairn and RunLedge. QuorumVale and
RunLedge surfaced unrelated uses. A separate exact search for RangeCairn
with database, company or GitHub returned no results. Other candidates remain
unverified. This is an initial screen, not a trademark or namespace guarantee.
[Shardforge](https://www.shardforge.com/) already has a public identity.

## Design influences

- [Bigtable](https://research.google/pubs/bigtable-a-distributed-storage-system-for-structured-data/)
  and [LevelDB](https://github.com/google/leveldb/blob/main/doc/impl.md) suggest
  sorted, immutable files with an in-memory write buffer. Use a skip list
  for ordered scans and a single frozen buffer to bound write backlog.
- [Redis persistence](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/)
  illustrates the latency cost of syncing each append. Default to sync and
  make weaker durability explicit.
- [RocksDB block cache](https://github.com/facebook/rocksdb/wiki/Block-Cache)
  motivates budgeting cache bytes separately from mutable data.
- [Dynamo](https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf)
  explores availability and reconciliation. [DynamoDB partitioning](https://docs.aws.amazon.com/us_en/amazondynamodb/latest/developerguide/HowItWorks.Partitions.html)
  distributes partition keys by hash. For ordered scans, investigate ranges
  with one replicated log per range as in [CockroachDB](https://www.cockroachlabs.com/pdf/cockroachdb-the-resilient-geo-distributed-sql-database-sigmod-2020.pdf).
- [Raft](https://raft.github.io/raft.pdf) provides a single command order
  per group. [Scheduled delivery tests](../internal/cluster/simulation_test.go)
  exercise loss, duplication and reordering. The cluster rebuilds its
  disposable LSM view from the committed log and snapshot. Absolute
  expirations keep restarts from extending TTLs.

## Why the Raft journal uses suffix edits

An ordinary append used to rewrite the group's entire state. Persisting the
new commit index repeated that work. The [journal](../internal/cluster/journal.go)
keeps hard state and log edits together in one synced record, including
a retained index so a follower can discard and replace an uncommitted suffix
in the same operation. Separate vote and log files would require coordinating
their crash boundaries. Keeping a single generation also lets the existing
offline migration tool check identities without a second manifest.

This design still rewrites checkpoints, keeps receipts indefinitely and
syncs read barriers. See [measured costs](BENCHMARKS.md) and the
[recovery model](CONSENSUS.md#storage-and-replay).
