package storage

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"syscall"
)

type manifest struct {
	Through uint64
	Tables  []descriptor
}

func (db *DB) path(name string) string  { return filepath.Join(db.dir.Name(), name) }
func (db *DB) walPath(id uint64) string { return db.path(fmt.Sprintf("%020d.wal", id)) }

func (db *DB) publish(m manifest) error {
	b, err := json.Marshal(m)
	if err != nil {
		return err
	}
	p := db.path("MANIFEST.tmp")
	f, err := os.Create(p)
	if err != nil {
		return err
	}
	_, err = f.Write(le.AppendUint32(b, crc(b)))
	if err == nil {
		err = f.Sync()
	}
	if err = errors.Join(err, f.Close()); err != nil {
		return err
	}
	if err = os.Rename(p, db.path("MANIFEST")); err != nil {
		return err
	}
	return db.dir.Sync()
}

func (db *DB) recover() error {
	if err := syscall.Flock(int(db.dir.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		return fmt.Errorf("lock data directory: %w", err)
	}
	var m manifest
	b, err := os.ReadFile(db.path("MANIFEST"))
	if errors.Is(err, os.ErrNotExist) {
		files, err := os.ReadDir(db.dir.Name())
		if err != nil {
			return err
		}
		// An interrupted first open may leave an empty initial WAL.
		for _, f := range files {
			if f.Name() == "MANIFEST.tmp" {
				continue
			}
			info, statErr := f.Info()
			if statErr != nil || f.Name() != filepath.Base(db.walPath(1)) || info.Size() != 0 {
				return fmt.Errorf("missing manifest in nonempty directory: %w", ErrCorrupt)
			}
		}
		first, err := os.OpenFile(db.walPath(1), os.O_CREATE|os.O_RDWR, 0600)
		if err != nil {
			return err
		}
		if err = errors.Join(first.Sync(), first.Close(), db.dir.Sync()); err != nil {
			return err
		}
		if err = db.publish(m); err != nil {
			return err
		}
	} else if err != nil {
		return err
	} else {
		n := len(b) - 4
		if n <= 0 || crc(b[:n]) != le.Uint32(b[n:]) || json.Unmarshal(b[:n], &m) != nil {
			return ErrCorrupt
		}
	}
	for _, d := range m.Tables {
		t, err := openTable(db.dir.Name(), d, &db.cache, !db.cfg.NoBloom)
		if err != nil {
			return fmt.Errorf("%s: %w", d.Name, err)
		}
		db.tables = append(db.tables, t)
	}
	db.id = m.Through + 1
	// A crash during flush leaves at most one frozen and one active WAL.
	for {
		f, err := os.OpenFile(db.walPath(db.id), os.O_RDWR|os.O_APPEND, 0600)
		if err != nil {
			return err
		}
		db.log = f
		if err = db.dir.Sync(); err != nil {
			return err
		}
		// Rotation syncs the old file before creating the next one.
		// Only the newest log can legitimately end mid-record.
		_, nextErr := os.Stat(db.walPath(db.id + 1))
		active := errors.Is(nextErr, os.ErrNotExist)
		if nextErr != nil && !active {
			return nextErr
		}
		if err = replay(f, db.active, active); err != nil {
			return fmt.Errorf("replay %s: %w", f.Name(), err)
		}
		s, err := f.Stat()
		if err != nil {
			return err
		}
		db.written = s.Size()
		if active {
			return nil
		}
		if db.frozen != nil || db.active.bytes == 0 {
			return ErrCorrupt
		}
		if err = f.Close(); err != nil {
			return err
		}
		db.frozen = db.active
		db.active = &mem{}
		db.id++
	}
}

// Only one flush runs at a time. Readers keep using old files until
// the new manifest and its directory entry have reached stable storage.
func (db *DB) flush(m *mem, id uint64, old []*table) error {
	compact := len(old)+1 >= db.cfg.CompactAfter
	f, err := os.CreateTemp(db.dir.Name(), "run-*.sst")
	if err != nil {
		return err
	}
	w := bufio.NewWriter(f)
	var count int64
	m.walk("", "", func(e entry) {
		if err == nil {
			_, err = w.Write(encode(e))
			count++
		}
	})
	if err == nil {
		err = w.Flush()
	}
	if err == nil {
		err = f.Sync()
	}
	size, statErr := f.Seek(0, io.SeekCurrent)
	if err = errors.Join(err, statErr, f.Close()); err != nil {
		return err
	}
	d := descriptor{filepath.Base(f.Name()), count, size}
	fresh, err := openTable(db.dir.Name(), d, &db.cache, !db.cfg.NoBloom)
	if err != nil {
		return err
	}
	next := append(append([]*table{}, old...), fresh)
	if compact {
		db.cfg.Hub.Emit(db.cfg.Group, "storage.compaction_started", "Merging sorted runs", nil)
		combined, err := db.combine(next)
		fresh.f.Close()
		if err != nil {
			return err
		}
		next = []*table{combined}
	}
	pending := next[len(next)-1]
	state := manifest{Through: id}
	for _, t := range next {
		state.Tables = append(state.Tables, t.descriptor)
	}
	if err = db.dir.Sync(); err == nil {
		err = db.publish(state)
	}
	if err != nil {
		pending.f.Close()
		return err
	}
	db.mu.Lock()
	db.tables = next
	db.flushes++
	db.cfg.Hub.Emit(db.cfg.Group, "storage.flush_completed", "Sorted run published", nil)
	if compact {
		db.compactions++
		db.cfg.Hub.Emit(db.cfg.Group, "storage.compaction_completed", "Merged run published", nil)
	}
	db.mu.Unlock()
	if compact {
		for _, t := range old {
			t.f.Close()
			os.Remove(t.f.Name())
		}
		os.Remove(f.Name())
	}
	return os.Remove(db.walPath(id))
}

func (db *DB) combine(input []*table) (*table, error) {
	f, err := os.CreateTemp(db.dir.Name(), "run-*.sst")
	if err != nil {
		return nil, err
	}
	w := bufio.NewWriter(f)
	count, err := merge(input, w)
	if err == nil {
		err = w.Flush()
	}
	if err == nil {
		err = f.Sync()
	}
	size, statErr := f.Seek(0, io.SeekCurrent)
	if err = errors.Join(err, statErr, f.Close()); err != nil {
		return nil, err
	}
	return openTable(db.dir.Name(), descriptor{filepath.Base(f.Name()), count, size}, &db.cache, !db.cfg.NoBloom)
}
