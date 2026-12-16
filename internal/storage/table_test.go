package storage

import (
	"bytes"
	"fmt"
	"os"
	"strings"
	"testing"
)

func TestTable(t *testing.T) {
	dir := t.TempDir()
	cache := &cache{limit: blockSize}
	makeTable := func(name string, deleted bool) *table {
		f, err := os.Create(dir + "/" + name)
		if err != nil {
			t.Fatal(err)
		}
		for i := range 1000 {
			if _, err = f.Write(encode(entry{fmt.Sprintf("%04d", i), strings.Repeat("v", 60), 0, deleted})); err != nil {
				t.Fatal(err)
			}
		}
		s, err := f.Stat()
		f.Close()
		if err != nil {
			t.Fatal(err)
		}
		tab, err := openTable(dir, descriptor{name, 1000, s.Size()}, cache, true)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { tab.f.Close() })
		return tab
	}
	a, b := makeTable("a", false), makeTable("b", true)
	for i := range 1000 {
		e, ok, err := a.get(fmt.Sprintf("%04d", i))
		if err != nil || !ok || e.deleted {
			t.Fatal(i, err)
		}
	}
	if cache.used > cache.limit || cache.hits.Load() == 0 || cache.misses.Load() < 2 {
		t.Fatal("cache")
	}
	var buf bytes.Buffer
	n, err := merge([]*table{a, b}, &buf)
	if err != nil || n != 1000 {
		t.Fatal(n, err)
	}
	for range n {
		e, _, err := decode(&buf)
		if err != nil || !e.deleted {
			t.Fatal(e, err)
		}
	}
}
