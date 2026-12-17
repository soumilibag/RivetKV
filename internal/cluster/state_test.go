package cluster

import (
	"errors"
	"google.golang.org/protobuf/proto"
	"os"
	"rivetkv/internal/wire"
	"testing"
)

func TestCheckpoint(t *testing.T) {
	s := &wire.State{Cluster: "c", Node: 1, Term: 3, Vote: 2, Commit: 3, Base: &wire.Snapshot{}}
	for i, id := range []string{"a", "b", "a", "pending"} {
		s.Entries = append(s.Entries, &wire.Entry{Term: 2, Change: &wire.Mutation{Key: []byte("x"), Value: []byte{byte(i)}, Id: id}})
	}
	compact(s)
	if len(s.Base.Rows) != 1 || s.Base.Rows[0].Value[0] != 1 || len(s.Base.Receipts) != 2 || last(s) != 4 || s.Entries[0].Change.Id != "pending" {
		t.Fatal(s)
	}
	p := t.TempDir() + "/state"
	if err := save(p, s); err != nil {
		t.Fatal(err)
	}
	r, err := load(p, "c", 1, 0)
	if err != nil || !proto.Equal(r, s) {
		t.Fatal(r, err)
	}
	if _, err = load(p, "c", 2, 0); !errors.Is(err, errState) {
		t.Fatal("reused identity")
	}
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	b[0] ^= 1
	if err = os.WriteFile(p, b, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = load(p, "c", 1, 0); !errors.Is(err, errState) {
		t.Fatal("unprotected state")
	}
}
