package cluster

import (
	"fmt"
	"math/rand/v2"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"
	"rivetkv/internal/wire"
)

// A seeded delivery queue models loss, duplication and reordering without
// sleeps. Every state observed at a commit index must describe the same map.
func TestScheduledDelivery(t *testing.T) {
	for seed := uint64(1); seed <= 10; seed++ {
		t.Run(fmt.Sprint(seed), func(t *testing.T) {
			rng := rand.New(rand.NewPCG(seed, 99))
			nodes := []*group{fixture(t, 1), fixture(t, 2), fixture(t, 3)}
			seen := map[uint64]*wire.Snapshot{}
			leaders := map[uint64]uint32{}
			var queue []func()
			enqueue := func(deliver func()) {
				if rng.IntN(5) != 0 {
					queue = append(queue, deliver)
				}
				if rng.IntN(8) == 0 {
					queue = append(queue, deliver)
				}
			}
			for step := range 400 {
				now := time.Unix(int64(step), 0)
				a := nodes[rng.IntN(3)]
				switch {
				case len(queue) > 0 && rng.IntN(2) == 0:
					i := rng.IntN(len(queue))
					deliver := queue[i]
					queue = append(queue[:i], queue[i+1:]...)
					deliver()
				case a.role == leader:
					if rng.IntN(3) == 0 {
						propose(a, fmt.Sprint(step))
						if err := a.persist(); err != nil {
							t.Fatal(err)
						}
					}
					b := nodes[rng.IntN(3)]
					if a == b {
						continue
					}
					q, idx := a.outbound(b.s.Node)
					enqueue(func() {
						r, err := b.appendRPC(q, now)
						if err != nil {
							t.Fatal(err)
						}
						enqueue(func() { a.accept(b.s.Node, q.From.Term, idx, r) })
					})
				case rng.IntN(6) == 0:
					q, err := a.campaign(now)
					if err != nil {
						t.Fatal(err)
					}
					for _, b := range nodes {
						if a == b {
							continue
						}
						enqueue(func() {
							r, err := b.vote(q, now)
							if err != nil {
								t.Fatal(err)
							}
							enqueue(func() { a.tally(b.s.Node, q.From.Term, r) })
						})
					}
				}
				for _, g := range nodes {
					s := g.s
					if g.fault != nil || g.applied != s.Commit {
						t.Fatal(step, g.fault, s)
					}
					if g.role == leader {
						if prior := leaders[s.Term]; prior != 0 && prior != s.Node {
							t.Fatal("two leaders", step, s.Term)
						}
						leaders[s.Term] = s.Node
					}
					snap := checkpoint(s)
					if prev := seen[s.Commit]; prev != nil && !proto.Equal(prev, snap) {
						t.Fatal("divergent committed states", step, s.Commit)
					}
					seen[s.Commit] = snap
				}
			}
			// Restore reliable delivery and elect the voter with the freshest log.
			best := nodes[0]
			var highest uint64
			for _, g := range nodes {
				highest = max(highest, g.s.Term)
				x, y := g.s, best.s
				if termAt(x, last(x)) > termAt(y, last(y)) || termAt(x, last(x)) == termAt(y, last(y)) && last(x) > last(y) {
					best = g
				}
			}
			best.stepDown(highest)
			for _, b := range nodes {
				if best != b {
					elect(t, best, b)
					break
				}
			}
			for range 100 {
				for _, b := range nodes {
					if best != b {
						replicate(t, best, b)
					}
				}
			}
			for _, g := range nodes {
				if !proto.Equal(checkpoint(g.s), checkpoint(best.s)) || g.s.Commit != last(best.s) {
					t.Fatal("failed to converge", g.s, best.s)
				}
				for _, old := range seen {
					for _, receipt := range old.Receipts {
						if g.seen[receipt.Id] == nil {
							t.Fatal("lost committed key", receipt.Id)
						}
					}
				}
			}
		})
	}
}
