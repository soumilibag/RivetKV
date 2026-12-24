package cluster

import (
	"context"
	"errors"
	"fmt"
	"net"
	"sync"
	"testing"
	"time"

	"rivetkv/internal/storage"
)

// Run actual HTTP-independent gRPC traffic in the test process so the
// Go race detector observes replication workers, callers and shutdown.
func TestLiveReplicas(t *testing.T) {
	var listeners []net.Listener
	var peers []string
	for range 3 {
		l, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		// Keep the socket bound until gRPC takes over. Closing and rebinding
		// lets another process claim the port while the nodes initialize.
		t.Cleanup(func() { _ = l.Close() })
		listeners = append(listeners, l)
		peers = append(peers, l.Addr().String())
	}
	nodes := make([]*Node, 3)
	for i, p := range peers {
		cfg := Config{ID: uint32(i + 1), Name: "race", Peers: peers, Listen: p, Groups: 2, SnapshotEvery: 6, Storage: storage.DefaultConfig(t.TempDir())}
		n, err := startWithListener(cfg, listeners[i])
		if err != nil {
			t.Fatal(err)
		}
		nodes[i] = n
		t.Cleanup(func() {
			if err := n.Close(); err != nil {
				t.Error(err)
			}
		})
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	var wg sync.WaitGroup
	for i := range 6 {
		wg.Go(func() {
			for j := range 6 {
				k := fmt.Sprintf("%d/%d", i, j)
				if err := nodes[i%3].Mutate(ctx, k, k, k, 0, false); err != nil {
					t.Error(k, err)
					return
				}
				v, ok, err := nodes[(i+1)%3].Read(ctx, k)
				if err != nil || !ok || v != k {
					t.Error(k, v, err)
					return
				}
				nodes[i%3].Stats()
			}
		})
	}
	wg.Wait()
	for _, n := range nodes {
		pairs, err := n.Range(ctx, "", "", 100)
		if err != nil || len(pairs) != 36 {
			t.Fatal(err, len(pairs))
		}
		if err = n.Mutate(ctx, "0/0", "0/0", "changed", 0, false); !errors.Is(err, ErrConflict) {
			t.Fatal("duplicate", err)
		}
	}
	// Check each local projection directly. A forwarded GET alone would
	// only demonstrate leader reachability.
	for _, n := range nodes {
		for i := range 6 {
			for j := range 6 {
				k := fmt.Sprintf("%d/%d", i, j)
				g := n.groups[shard([]byte(k), 2)]
				g.mu.Lock()
				v, ok, err := g.db.Get(k)
				g.mu.Unlock()
				if err != nil || !ok || v != k {
					t.Fatalf("voter %d key %s: %v", n.cfg.ID, k, err)
				}
			}
		}
	}
}
