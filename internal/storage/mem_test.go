package storage

import (
	"fmt"
	"math/rand/v2"
	"slices"
	"testing"
)

func TestSkipList(t *testing.T) {
	var m mem
	model := map[string]entry{}
	rng := rand.New(rand.NewPCG(1, 2))
	for i := range 5000 {
		k := fmt.Sprintf("%03d", rng.IntN(500))
		e := entry{k, fmt.Sprint(i), 0, i%3 == 0}
		model[k] = e
		m.put(e)
	}
	var keys []string
	m.walk("100", "300", func(e entry) {
		keys = append(keys, e.key)
		if model[e.key] != e {
			t.Fatal(e)
		}
	})
	if !slices.IsSorted(keys) || len(keys) != 200 {
		t.Fatal(keys)
	}
	for k, e := range model {
		if v, ok := m.get(k); !ok || v != e {
			t.Fatal(k)
		}
	}
}
