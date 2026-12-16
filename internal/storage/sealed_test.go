package storage

import (
	"errors"
	"os"
	"testing"
)

// Once the next WAL exists, rotation has synced the previous WAL.
// Truncating that log as though it were active can hide acknowledged data.
func TestDamagedFrozenLog(t *testing.T) {
	cfg := DefaultConfig(t.TempDir())
	db := openDB(t, cfg)
	check(t, db.Put("first", "safe", 0))
	check(t, db.Put("second", "acknowledged", 0))
	check(t, db.Close())
	check(t, os.WriteFile(db.walPath(2), encode(entry{key: "third"}), 0600))
	path := db.walPath(1)
	original, err := os.ReadFile(path)
	check(t, err)
	check(t, os.Truncate(path, int64(len(original)-1)))
	reopened, err := Open(cfg)
	if err == nil {
		reopened.Close()
		t.Fatal("accepted damaged frozen WAL")
	}
	if !errors.Is(err, ErrCorrupt) {
		t.Fatal(err)
	}
	info, err := os.Stat(path)
	check(t, err)
	if info.Size() != int64(len(original)-1) {
		t.Fatal("modified frozen WAL")
	}
}
