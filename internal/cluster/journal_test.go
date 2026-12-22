package cluster

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"os"
	"testing"

	"google.golang.org/protobuf/proto"
	"rivetkv/internal/wire"
)

func journalSeed() *wire.State {
	return &wire.State{Cluster: "lab", Node: 2, Term: 1, Vote: 2, Base: &wire.Snapshot{Index: 5, Term: 1}, Commit: 5}
}
func journalBytes(t *testing.T, path string) []byte {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return b
}
func TestJournalCutAndRestart(t *testing.T) {
	path := t.TempDir() + "/raft"
	s := journalSeed()
	var j journal
	if err := j.persist(path, s); err != nil {
		t.Fatal(err)
	}
	prior := journalBytes(t, path)
	s.Term = 2
	s.Vote = 1
	s.Entries = []*wire.Entry{{Term: 2, Change: &wire.Mutation{Id: "request", Key: []byte("k"), Value: []byte("test")}}}
	s.Commit++
	if err := j.persist(path, s); err != nil {
		t.Fatal(err)
	}
	complete := journalBytes(t, path)
	if !bytes.HasPrefix(complete, prior) || len(complete) == len(prior) {
		t.Fatal("rewrote checkpoint")
	}
	for cut := 0; cut < len(complete); cut++ {
		r, _, err := decodeJournal(complete[:cut])
		if cut < len(prior) {
			if err == nil {
				t.Fatal("accepted partial checkpoint", cut)
			}
		} else if err != nil || !proto.Equal(r, journalSeed()) {
			t.Fatal(cut, r, err)
		}
	}
	for i := range complete {
		bad := bytes.Clone(complete)
		bad[i] ^= 1
		if _, _, err := decodeJournal(bad); err == nil {
			t.Fatal("corrupt byte accepted", i)
		}
	}
	if err := os.Truncate(path, int64(len(complete)-1)); err != nil {
		t.Fatal(err)
	}
	r, j, err := openJournal(path, "lab", 2, 0)
	if err != nil {
		t.Fatal(err)
	}
	r.Term = 3
	r.Vote = 3
	if err = j.persist(path, r); err != nil {
		t.Fatal(err)
	}
	disk, err := load(path, "lab", 2, 0)
	if err != nil || !proto.Equal(disk, r) {
		t.Fatal(disk, err)
	}
}

func TestJournalSuffixAndRotation(t *testing.T) {
	p := t.TempDir() + "/raft"
	s := journalSeed()
	var j journal
	store := func() {
		t.Helper()
		if err := j.persist(p, s); err != nil {
			t.Fatal(err)
		}
		got, next, err := readJournal(p, "lab", 2, 0)
		if err != nil || !proto.Equal(s, got) {
			t.Fatal(got, err)
		}
		j, s = next, got
	}
	s.Entries = []*wire.Entry{{Term: 1}, {Term: 1}, {Term: 1}}
	s.Commit = 6
	store()
	s.Term = 2
	s.Vote = 0
	s.Entries = append(s.Entries[:1], &wire.Entry{Term: 2})
	store()
	s.Commit = 7
	store()
	old := j.size
	store()
	if old != j.size {
		t.Fatal("wrote redundant frame")
	}
	compact(s)
	store()
	if j.size >= old {
		t.Fatal("no rotation")
	}
	s.Entries = append(s.Entries, &wire.Entry{Term: 2})
	store()
	s.Entries[0] = &wire.Entry{Term: 3}
	s.Term = 3
	s.Commit = 8
	store()
	s.Entries[0] = &wire.Entry{Term: 4}
	if !errors.Is(j.persist(p, s), errState) {
		t.Fatal("changed committed prefix")
	}
}
func TestLegacyUpgradeAndChain(t *testing.T) {
	p := t.TempDir() + "/raft"
	initial := journalSeed()
	b, err := proto.Marshal(initial)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(b)
	if err = os.WriteFile(p, append(b, sum[:]...), 0600); err != nil {
		t.Fatal(err)
	}
	s, j, err := readJournal(p, "lab", 2, 0)
	if err != nil || !proto.Equal(s, initial) {
		t.Fatal(err)
	}
	s.Term++
	if err = j.persist(p, s); err != nil {
		t.Fatal(err)
	}
	first := journalBytes(t, p)
	if !bytes.HasPrefix(first, []byte(journalMagic)) {
		t.Fatal("no upgrade")
	}
	s.Term++
	if err = j.persist(p, s); err != nil {
		t.Fatal(err)
	}
	middle := j.size
	s.Term++
	if err = j.persist(p, s); err != nil {
		t.Fatal(err)
	}
	b = journalBytes(t, p)
	if _, _, err = decodeJournal(append(first, b[middle:]...)); err == nil {
		t.Fatal("missing middle delta")
	}
	for _, prefix := range []uint64{4, 6} {
		if applyDelta(s, binary.BigEndian.AppendUint64(nil, prefix)) {
			t.Fatal(prefix)
		}
	}
	if err = os.Truncate(p, j.size-1); err != nil {
		t.Fatal(err)
	}
	s.Term++
	if !errors.Is(j.persist(p, s), errState) {
		t.Fatal("file size change ignored")
	}
}
func TestJournalBoundedWrite(t *testing.T) {
	p := t.TempDir() + "/raft"
	s := journalSeed()
	s.Base.Rows = []*wire.Mutation{{Value: make([]byte, 1<<20)}}
	var j journal
	if err := j.persist(p, s); err != nil {
		t.Fatal(err)
	}
	before := j.size
	s.Entries = append(s.Entries, &wire.Entry{Term: 1})
	if err := j.persist(p, s); err != nil {
		t.Fatal(err)
	}
	s.Commit++
	if err := j.persist(p, s); err != nil {
		t.Fatal(err)
	}
	growth := j.size - before
	t.Logf("checkpoint %d B, append plus commit %d B", before, growth)
	if growth <= 0 || growth > 256 {
		t.Fatal(growth)
	}
}

func TestJournalCheckpointInstallAndVoteSafety(t *testing.T) {
	p := t.TempDir() + "/raft"
	s := journalSeed()
	if err := save(p, s); err != nil {
		t.Fatal(err)
	}
	s, j, err := openJournal(p, "lab", 2, 0)
	if err != nil {
		t.Fatal(err)
	}
	// Even a well-framed delta may not replace a vote in the same term.
	s.Vote = 3
	if !errors.Is(j.persist(p, s), errState) {
		t.Fatal("double vote accepted")
	}
	s.Vote = 2
	bad := &wire.State{Term: s.Term, Vote: 3, Commit: s.Commit}
	payload, err := proto.MarshalOptions{}.MarshalAppend(binary.BigEndian.AppendUint64(nil, s.Commit), bad)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := frame(j.digest, payload)
	if _, _, err = decodeJournal(append(journalBytes(t, p), b...)); !errors.Is(err, errState) {
		t.Fatal("replayed double vote")
	}

	s.Base = &wire.Snapshot{Index: 100, Term: 4, Rows: []*wire.Mutation{{Key: []byte("k"), Value: []byte("v")}}}
	s.Term, s.Commit, s.Vote = 5, 100, 0
	s.Entries = []*wire.Entry{{Term: 5}}
	if err = j.persist(p, s); err != nil {
		t.Fatal(err)
	}
	// An interrupted subsequent rotation leaves a temporary file behind.
	if err = os.WriteFile(p+".tmp", []byte("partial"), 0600); err != nil {
		t.Fatal(err)
	}
	disk, _, err := openJournal(p, "lab", 2, 0)
	if err != nil || !proto.Equal(s, disk) {
		t.Fatal(disk, err)
	}
}

func FuzzJournalRecovery(f *testing.F) {
	b, err := proto.Marshal(journalSeed())
	if err != nil {
		f.Fatal(err)
	}
	initial, prev := frame([32]byte{}, b)
	first := append([]byte(journalMagic), initial...)
	f.Add(first)
	payload, err := proto.MarshalOptions{}.MarshalAppend(binary.BigEndian.AppendUint64(nil, 5), &wire.State{Term: 2, Commit: 5})
	if err != nil {
		f.Fatal(err)
	}
	delta, _ := frame(prev, payload)
	f.Add(append(first, delta...))
	f.Fuzz(func(t *testing.T, data []byte) {
		s, j, err := decodeJournal(data)
		if err != nil {
			return
		}
		if j.size > 0 && (s.Base == nil || s.Base.Index > s.Commit || s.Commit > last(s) || j.size != int64(len(data))) {
			t.Fatal("invalid recovery")
		}
	})
}
