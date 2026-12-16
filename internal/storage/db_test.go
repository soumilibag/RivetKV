package storage

import (
	"errors"
	"fmt"
	"math/rand/v2"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"time"
)

func check(t testing.TB, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}
func openDB(t testing.TB, cfg Config) *DB { t.Helper(); db, err := Open(cfg); check(t, err); return db }
func TestModelAcrossCompaction(t *testing.T) {
	for _, disabled := range []bool{true, false} {
		cfg := DefaultConfig(t.TempDir())
		cfg.MemBytes = 600
		cfg.NoBloom = disabled
		cfg.Async = true
		if disabled {
			cfg.CacheBytes = 0
		}
		model := map[string]string{}
		r := rand.New(rand.NewPCG(32, 4))
		for range 3 {
			db := openDB(t, cfg)
			for i := range 250 {
				k := string([]byte{0, byte(r.IntN(50)), 255})
				if r.IntN(4) == 0 {
					check(t, db.Delete(k))
					delete(model, k)
				} else {
					v := fmt.Sprint(i)
					check(t, db.Put(k, v, 0))
					model[k] = v
				}
				if i%17 == 0 || i == 249 {
					got, err := db.Scan("", "", 100)
					check(t, err)
					if len(got) != len(model) {
						t.Fatalf("%d vs %d", len(got), len(model))
					}
					for j, p := range got {
						if model[p.Key] != p.Value || j > 0 && got[j-1].Key >= p.Key {
							t.Fatal(p)
						}
						v, ok, err := db.Get(p.Key)
						check(t, err)
						if !ok || v != p.Value {
							t.Fatal(p)
						}
					}
				}
			}
			check(t, db.Close())
			if db.Stats()["compactions_total"] == 0 {
				t.Fatal("no compaction")
			}
		}
	}
}
func TestExpiryShadowsOlderValue(t *testing.T) {
	c := DefaultConfig(t.TempDir())
	c.MemBytes = 1
	c.CompactAfter = 2
	db := openDB(t, c)
	now := time.Now()
	db.now = func() time.Time { return now }
	check(t, db.Put("a", "old", 0))
	check(t, db.Put("a", "new", time.Second))
	check(t, db.Put("b", "", 0))
	now = now.Add(time.Second)
	for range 2 {
		if _, ok, err := db.Get("a"); err != nil || ok {
			t.Fatal(err)
		}
		pairs, err := db.Scan("", "c", 5)
		check(t, err)
		if !slices.Equal(pairs, []Pair{{"b", ""}}) {
			t.Fatal(pairs)
		}
		check(t, db.Close())
		db = openDB(t, c)
		db.now = func() time.Time { return now }
	}
	check(t, db.Close())
}
func TestConcurrent(t *testing.T) {
	c := DefaultConfig(t.TempDir())
	c.MemBytes = 2048
	c.Async = true
	db := openDB(t, c)
	if another, err := Open(c); err == nil {
		another.Close()
		t.Fatal("second writer allowed")
	}
	var wg sync.WaitGroup
	for i := range 6 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			k := fmt.Sprint(i)
			for j := range 80 {
				val := fmt.Sprint(j)
				if err := db.Put(k, val, 0); err != nil {
					t.Error(err)
					return
				}
				if v, ok, err := db.Get(k); err != nil || !ok || v != val {
					t.Error(i, j, v, err)
					return
				}
				if _, err := db.Scan("", "", 6); err != nil {
					t.Error(err)
					return
				}
			}
		}()
	}
	wg.Wait()
	check(t, db.Close())
}
func TestProcessExit(t *testing.T) {
	if dir := os.Getenv("RANGECAIRN_CRASH_CHILD"); dir != "" {
		cfg := DefaultConfig(dir)
		cfg.MemBytes = 1
		db := openDB(t, cfg)
		check(t, db.Put("a", "old", 0))
		check(t, db.Delete("a"))
		check(t, db.Put("b", "saved", 0))
		os.Exit(17)
	}
	cfg := DefaultConfig(t.TempDir())
	cmd := exec.Command(os.Args[0], "-test.run=^TestProcessExit$")
	cmd.Env = append(os.Environ(), "RANGECAIRN_CRASH_CHILD="+cfg.Dir)
	var exit *exec.ExitError
	if !errors.As(cmd.Run(), &exit) || exit.ExitCode() != 17 {
		t.Fatal(exit)
	}
	db := openDB(t, cfg)
	got, err := db.Scan("", "", 5)
	check(t, err)
	if !slices.Equal(got, []Pair{{"b", "saved"}}) {
		t.Fatal(got)
	}
	check(t, db.Close())
}
func TestMissingActiveLogFailsClosed(t *testing.T) {
	cfg := DefaultConfig(t.TempDir())
	db := openDB(t, cfg)
	check(t, db.Put("a", "persist", 0))
	check(t, db.Close())
	check(t, os.Remove(db.walPath(1)))
	if _, err := Open(cfg); !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
}

func TestDiskCorruption(t *testing.T) {
	for _, pattern := range []string{"MANIFEST", "*.wal", "*.sst"} {
		c := DefaultConfig(t.TempDir())
		c.MemBytes = 1
		db := openDB(t, c)
		check(t, db.Put("first", "a", 0))
		check(t, db.Put("second", "b", 0))
		check(t, db.Close())
		files, err := filepath.Glob(filepath.Join(c.Dir, pattern))
		check(t, err)
		b, err := os.ReadFile(files[0])
		check(t, err)
		b[0] ^= 1
		check(t, os.WriteFile(files[0], b, 0600))
		if _, err = Open(c); !errors.Is(err, ErrCorrupt) {
			t.Fatal(pattern, err)
		}
	}
}
