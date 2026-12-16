package storage

import (
	"errors"
	"strings"
	"sync"
	"testing"
)

func TestLimitsAcrossRestart(t *testing.T) {
	cfg := DefaultConfig(t.TempDir())
	cfg.MemBytes = 1024
	cfg.CompactAfter = 2
	db := openDB(t, cfg)
	key := strings.Repeat("\xff", MaxKey)
	value := strings.Repeat("\x00\xff", MaxValue/2)
	for _, err := range []error{
		db.Put("", value, 0), db.Put(key+"x", "", 0), db.Put(key, value+"x", 0), db.Put(key, "", -1),
	} {
		if !errors.Is(err, ErrInvalid) {
			t.Fatalf("invalid input accepted: %v", err)
		}
	}
	check(t, db.Put("a", value, 0))
	check(t, db.Put(key, value, 0))
	check(t, db.Put("b", "", 0))
	check(t, db.Close())
	db = openDB(t, cfg)
	defer db.Close()
	rows, err := db.Scan("", "", 1000)
	check(t, err)
	if len(rows) != 2 || rows[0].Key != "a" || rows[0].Value != value || rows[1] != (Pair{"b", ""}) {
		t.Fatal("scan budget or ordering")
	}
	rows, err = db.Scan("b\x00", "", 1)
	check(t, err)
	if len(rows) != 1 || rows[0] != (Pair{key, value}) {
		t.Fatal("lost largest record")
	}
	for _, limit := range []int{-1, 0, 1001} {
		if _, err = db.Scan("", "", limit); !errors.Is(err, ErrInvalid) {
			t.Fatal(limit, err)
		}
	}
}

func TestCloseWithWriters(t *testing.T) {
	cfg := DefaultConfig(t.TempDir())
	cfg.MemBytes = 1
	cfg.CompactAfter = 2
	db := openDB(t, cfg)
	check(t, db.Put("anchor", "saved", 0))
	var wg sync.WaitGroup
	ready := make(chan struct{}, 12)
	for i := range cap(ready) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			k := string(rune('a' + i))
			for n := range 20 {
				err := db.Put(k, "v", 0)
				if n == 0 {
					ready <- struct{}{}
				}
				if errors.Is(err, ErrClosed) {
					return
				}
				if err != nil {
					t.Error(err)
					return
				}
				db.Stats()
			}
		}()
	}
	for range cap(ready) {
		<-ready
	}
	check(t, db.Close())
	wg.Wait()
	if !errors.Is(db.Close(), ErrClosed) || !errors.Is(db.Delete("anchor"), ErrClosed) {
		t.Fatal("closed handle accepted operation")
	}
	db = openDB(t, cfg)
	defer db.Close()
	rows, err := db.Scan("", "", 100)
	check(t, err)
	if len(rows) != cap(ready)+1 {
		t.Fatal("lost acknowledged writes", rows)
	}
}
