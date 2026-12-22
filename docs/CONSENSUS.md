# How replication works

The implementation in [cluster](../internal/cluster) follows the election
and log rules in the [Raft paper](https://raft.github.io/raft.pdf). It uses
generated [protobuf messages](../internal/wire/raft.proto) over gRPC.
Membership is fixed. There is no external consensus dependency.

```mermaid
sequenceDiagram
  participant C as Client
  participant N as Any voter
  participant L as Group leader
  participant F as Another voter
  C->>N: PUT with Idempotency-Key
  N->>L: Execute for hash-selected group
  L->>L: Persist entry
  L->>F: Append with previous index and term
  F->>F: Persist matched prefix
  F-->>L: Acknowledge
  L->>L: Persist majority commit and apply to LSM
  L-->>N: Success
  N-->>C: 204
  L->>F: Advertise commit on next Append
```

## Elections and replication

Each group serializes transitions under its own mutex. A 70 ms ticker
checks a randomized 450–849 ms election deadline. A candidate increments
its term, persists a self-vote and solicits votes. Receivers compare last
log term first and then index. One vote per term and majority intersection
prevent two candidates from winning the same term under the fixed voter
and durable-storage assumptions. Higher terms supersede prior leadership.

Leaders append a current-term no-op, then track the next index to send
and the highest matched index per peer. One in-flight Append per peer
avoids overlapping backtracking. A rejection decreases the next index.
Followers verify the prefix, replace only conflicting uncommitted suffixes,
and advance commit no further than the matched prefix. A leader counts
itself and followers with durable acknowledgements. Only a current-term
entry directly advances its majority commit. Earlier entries commit with it.

## Storage and replay

Each group has one append-only journal generation. The file starts with
`RIVETJ01` and a full protobuf State checkpoint. Each subsequent frame
contains an absolute retained log index followed by a protobuf State
with the new term, vote, commit index and replacement suffix. A commit
alone writes no entries. The retained index cannot precede the previous
commit. Entries are immutable after proposal.

Each frame stores a big-endian uint32 length and its bitwise complement,
the payload and SHA-256 over the previous digest (initially 32 zero bytes),
header and payload. A voter syncs the append before acknowledging it.
Startup syncs the validated file and its directory before accepting RPCs
in case the prior process exited between a write or rename and its sync.
A complete corrupt record or incomplete checkpoint fails startup. Recovery
can ignore an incomplete final append under the crash model of a torn
suffix. It rewrites the recovered state before the next durable change.
This does not detect external truncation at a valid frame boundary or
survive a device losing previously synced data.

Snapshot changes and rotation before exceeding 96 MiB write a new generation
to a sibling file, sync it, rename and sync the directory. Older single-State
files with a trailing SHA-256 digest remain readable. The first update
upgrades them atomically. Back up all stopped voters before upgrading.
Older binaries cannot read the journal. Offline resharding reads both
formats without repairing or migrating source files.
A group stops serving after persistence or application failure. Never erase a voter directory and reintroduce it under its old ID.
All replicas must retain their state across crashes.

At the snapshot threshold, fold committed entries into sorted rows and
deduplication receipts. Retain the uncommitted suffix. If the next index a
follower needs is compacted, send the snapshot in an Append RPC. A matching
local suffix can survive installation. The follower persists the snapshot
and rebuilds its view before acknowledging. Absolute Unix deadlines avoid
extending TTL on restart or replay.

The Raft state is the durable source for the cluster. The custom LSM is
a disposable projection per group, rebuilt from the snapshot and committed
suffix on every start. The engine still appends its own local WAL for
rotation and flushes, with per-write sync off in this mode. Standalone
mode uses that WAL for recovery. Cluster mode never resumes a partial
projection, so it does not need to atomically pair an engine applied-index
record with each mutation. A hard crash can leave unused view directories.

## Guarantees and limits

- In a healthy three-voter group a successful write has reached durable
  storage on at least two voters and been applied on the responding leader.
  One unavailable voter still leaves a possible quorum. This assumes
  independent retained volumes and filesystems that honor sync and rename.
  Local Docker volumes share a host and do not protect against host loss.
- GET and SCAN append a new no-op barrier per group before reading.
  An isolated former leader can still call itself leader but cannot
  complete a new barrier alone. Status and health do not guarantee quorum.
  A 503 or timeout can leave an uncertain write. Retry with the same ID.
- Scans merge per-group sorted pages. They have no common snapshot across
  groups, and separate pages have separate read views. TTL depends on the
  leader's wall clock. No cross-key transactions or formal linearizability
  claim. The tests cover specific failure schedules, not every execution.
- Incremental appends reduce bytes written between checkpoints. Proposals
  still size the state and persistence compares the uncheckpointed log.
  Checkpoints serialize the full live state and receipts. Logical state is
  capped at 48 MiB per voter per group, RPCs at 64 MiB. Receipts and expired
  rows can keep growing. A near-full group can reject proposals or fail
  persistence. Use small datasets. There is no streaming snapshot transfer,
  automatic membership change, pre-vote, TLS or peer authentication.
- All groups share the same voters. Shards distribute leadership and order
  writes independently. They do not increase aggregate disk capacity.
