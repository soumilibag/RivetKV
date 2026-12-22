package cluster

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"os"
	"sort"

	"rivetkv/internal/wire"
)

var errState = errors.New("invalid raft state")

const maxState = 48 << 20
const maxRPC = 64 << 20

func syncDir(path string) error {
	d, err := os.Open(path)
	if err != nil {
		return err
	}
	return errors.Join(d.Sync(), d.Close())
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
