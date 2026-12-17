package cluster

import (
	"rivetkv/internal/storage"
	"rivetkv/internal/wire"
	"testing"
	"time"
)

func fixture(t *testing.T, id uint32) *group {
	t.Helper()
	dir := t.TempDir()
	g := &group{s: &wire.State{Node: id, Cluster: "test", Base: &wire.Snapshot{}}, role: follower, voters: 3, threshold: 3, path: dir + "/state", viewConfig: storage.DefaultConfig(dir), wake: make(chan struct{}, 1), changed: make(chan struct{}), gate: make(chan struct{}, 1)}
	if err := g.rebuild(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { g.releaseView() })
	return g
}
func elect(t *testing.T, a, b *group) {
	t.Helper()
	req, err := a.campaign(time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	r, err := b.vote(req, time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	a.tally(b.s.Node, req.From.Term, r)
	if a.role != leader {
		t.Fatal("failed to elect", a.s, b.s)
	}
}
func replicate(t *testing.T, a, b *group) {
	t.Helper()
	req, idx := a.outbound(b.s.Node)
	r, err := b.appendRPC(req, time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	a.accept(b.s.Node, req.From.Term, idx, r)
}
func propose(g *group, k string) {
	g.s.Entries = append(g.s.Entries, &wire.Entry{Term: g.s.Term, Change: &wire.Mutation{Key: []byte(k), Value: []byte("v"), Id: k}})
}

// Explicit delivery order models a partition, stale replies and healing.
func TestPartitionAndSnapshot(t *testing.T) {
	a, b, c := fixture(t, 1), fixture(t, 2), fixture(t, 3)
	elect(t, a, b)
	propose(a, "saved")
	replicate(t, a, b)
	replicate(t, a, b)
	if a.applied != 2 || b.applied != 2 {
		t.Fatal(a.s, b.s)
	}
	propose(a, "isolated")
	if a.applied != 2 {
		t.Fatal("minority committed")
	}
	elect(t, b, c)
	for range 3 {
		replicate(t, b, c)
	}
	propose(b, "replacement")
	replicate(t, b, c)
	replicate(t, b, c)
	if b.s.Base.Index == 0 {
		t.Fatal("snapshot missing")
	}
	for range 5 {
		replicate(t, b, a)
	}
	if a.role != follower || a.applied != b.applied {
		t.Fatal(a.s, b.s)
	}
	for _, g := range []*group{a, b, c} {
		for _, k := range []string{"saved", "replacement", "isolated"} {
			_, ok, err := g.db.Get(k)
			if err != nil || ok != (k != "isolated") {
				t.Fatal(g.s.Node, k, err)
			}
		}
	}
	a.accept(2, 1, 3, &wire.Reply{Term: 1, Ok: true})
	if a.role != follower || a.s.Term != 2 {
		t.Fatal("stale reply")
	}
}
func TestVotingAndConflict(t *testing.T) {
	a, b, c := fixture(t, 1), fixture(t, 2), fixture(t, 3)
	elect(t, a, b)
	q := &wire.VoteRequest{From: &wire.Envelope{Term: 1, Sender: 3}}
	r, err := b.vote(q, time.Time{})
	if err != nil || r.Ok {
		t.Fatal("double vote")
	}
	disk, err := load(b.path, "test", 2, 0)
	if err != nil || disk.Vote != 1 || disk.Term != 1 {
		t.Fatal(disk, err)
	}
	replicate(t, a, b)
	q.From.Term = 2
	r, err = b.vote(q, time.Time{})
	if err != nil || r.Ok {
		t.Fatal("stale candidate")
	}
	propose(a, "old")
	elect(t, b, c)
	replicate(t, b, a)
	if a.s.Entries[1].Change != nil || a.s.Commit > 1 {
		t.Fatal("divergent suffix", a.s)
	}
}
func TestOldTermCannotCommitAlone(t *testing.T) {
	a, b := fixture(t, 1), fixture(t, 2)
	elect(t, a, b)
	propose(a, "uncommitted")
	elect(t, a, b)
	a.accept(2, 2, 2, &wire.Reply{Term: 2, Ok: true})
	if a.s.Commit != 0 {
		t.Fatal("committed previous term directly")
	}
	a.accept(2, 2, 3, &wire.Reply{Term: 2, Ok: true})
	if a.s.Commit != 3 {
		t.Fatal("current term quorum did not commit prefix")
	}
}
