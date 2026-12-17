package cluster

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"

	"google.golang.org/protobuf/proto"
	"rivetkv/internal/wire"
)

var errState = errors.New("invalid raft state")

const maxState = 48 << 20
const maxRPC = 64 << 20

// The whole small-cluster state is one atomic generation. Never reply to a
// vote or replication RPC until this returns successfully.
func save(path string, s *wire.State) error {
	b, err := proto.Marshal(s)
	if err != nil {
		return err
	}
	if len(b) > maxState {
		return errors.New("raft group exceeds 48 MiB lab limit")
	}
	sum := sha256.Sum256(b)
	f, err := os.OpenFile(path+".tmp", os.O_TRUNC|os.O_CREATE|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	_, err = f.Write(append(b, sum[:]...))
	if err == nil {
		err = f.Sync()
	}
	if err = errors.Join(err, f.Close()); err != nil {
		return err
	}
	if err = os.Rename(path+".tmp", path); err != nil {
		return err
	}
	return syncDir(filepath.Dir(path))
}

func syncDir(path string) error {
	d, err := os.Open(path)
	if err != nil {
		return err
	}
	return errors.Join(d.Sync(), d.Close())
}

func load(path, cluster string, node, group uint32) (*wire.State, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	n := len(b) - sha256.Size
	if n < 0 || n > maxState {
		return nil, errState
	}
	sum := sha256.Sum256(b[:n])
	s := new(wire.State)
	if !bytes.Equal(sum[:], b[n:]) || proto.Unmarshal(b[:n], s) != nil || s.Base == nil || s.Cluster != cluster || s.Node != node || s.Group != group || s.Base.Index > s.Commit || s.Commit > last(s) {
		return nil, fmt.Errorf("%s: %w", path, errState)
	}
	return s, nil
}

func last(s *wire.State) uint64 { return s.Base.Index + uint64(len(s.Entries)) }
func termAt(s *wire.State, index uint64) uint64 {
	if index == s.Base.Index {
		return s.Base.Term
	}
	return s.Entries[index-s.Base.Index-1].Term
}

func digest(m *wire.Mutation) []byte {
	h := sha256.New()
	binary.Write(h, binary.BigEndian, uint32(len(m.Key)))
	h.Write(m.Key)
	binary.Write(h, binary.BigEndian, m.Deleted)
	binary.Write(h, binary.BigEndian, m.TtlNs)
	h.Write(m.Value)
	return h.Sum(nil)
}

// Fold only committed entries. The first command for a request ID wins,
// even when retries straddle elections or include a different TTL deadline.
func checkpoint(s *wire.State) *wire.Snapshot {
	snap := &wire.Snapshot{Index: s.Commit, Term: termAt(s, s.Commit)}
	rows := map[string]*wire.Mutation{}
	seen := map[string]bool{}
	for _, r := range s.Base.Rows {
		rows[string(r.Key)] = r
	}
	for _, r := range s.Base.Receipts {
		seen[r.Id] = true
		snap.Receipts = append(snap.Receipts, r)
	}
	for _, e := range s.Entries[:s.Commit-s.Base.Index] {
		m := e.Change
		if m == nil || seen[m.Id] {
			continue
		}
		seen[m.Id] = true
		snap.Receipts = append(snap.Receipts, &wire.Receipt{Id: m.Id, Digest: digest(m), Key: m.Key})
		if m.Deleted {
			delete(rows, string(m.Key))
		} else {
			rows[string(m.Key)] = m
		}
	}
	for _, r := range rows {
		snap.Rows = append(snap.Rows, r)
	}
	sort.Slice(snap.Rows, func(i, j int) bool { return bytes.Compare(snap.Rows[i].Key, snap.Rows[j].Key) < 0 })
	return snap
}

func compact(s *wire.State) {
	base := checkpoint(s)
	s.Entries = append([]*wire.Entry(nil), s.Entries[s.Commit-s.Base.Index:]...)
	s.Base = base
}
