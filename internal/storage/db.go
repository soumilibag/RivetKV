package storage

import (
	"errors"
	"os"
	"rivetkv/internal/telemetry"
	"sync"
	"time"
)

var ErrInvalid = errors.New("invalid key, value, TTL, range or configuration")
var ErrClosed = errors.New("database closed")

type Config struct {
	Hub                                *telemetry.Hub
	Group                              *uint32
	Dir                                string
	MemBytes, CacheBytes, CompactAfter int
	Async, NoBloom                     bool
}

func DefaultConfig(dir string) Config {
	return Config{Dir: dir, MemBytes: 4 << 20, CacheBytes: 16 << 20, CompactAfter: 4}
}

type DB struct {
	mu                   sync.RWMutex
	ready                *sync.Cond
	cfg                  Config
	dir, log             *os.File
	active, frozen       *mem
	tables               []*table
	cache                cache
	id                   uint64
	written              int64
	fault                error
	closed               bool
	flushes, compactions uint64
	now                  func() time.Time
}

func Open(cfg Config) (*DB, error) {
	if cfg.MemBytes <= 0 || cfg.CacheBytes < 0 || cfg.CompactAfter < 2 || cfg.Dir == "" {
		return nil, ErrInvalid
	}
	if err := os.MkdirAll(cfg.Dir, 0700); err != nil {
		return nil, err
	}
	dir, err := os.Open(cfg.Dir)
	if err != nil {
		return nil, err
	}
	if cfg.Hub == nil {
		cfg.Hub = telemetry.New(1)
		cfg.Hub.Emit(nil, "node.started", "Standalone engine started", nil)
	}
	db := &DB{cfg: cfg, dir: dir, active: &mem{}, now: time.Now}
	db.cache.limit = cfg.CacheBytes
	db.ready = sync.NewCond(&db.mu)
	if err = db.recover(); err != nil {
		db.release()
		return nil, err
	}
	if db.frozen != nil {
		db.startFlush()
	}
	return db, nil
}
func (db *DB) release() error {
	var err error
	for _, t := range db.tables {
		err = errors.Join(err, t.f.Close())
	}
	if db.log != nil {
		err = errors.Join(err, db.log.Close())
	}
	return errors.Join(err, db.dir.Close())
}
func (db *DB) Close() error {
	db.mu.Lock()
	defer db.mu.Unlock()
	if db.closed {
		return ErrClosed
	}
	db.closed = true
	for db.frozen != nil {
		db.ready.Wait()
	}
	return errors.Join(db.fault, db.log.Sync(), db.release())
}

func (db *DB) startFlush() {
	m, id, old := db.frozen, db.id-1, db.tables
	go func() {
		err := db.flush(m, id, old)
		db.mu.Lock()
		defer db.mu.Unlock()
		if err != nil {
			db.fault = errors.Join(db.fault, err)
		}
		db.frozen = nil
		db.ready.Broadcast()
	}()
}
func (db *DB) rotate() error {
	if err := db.log.Sync(); err != nil {
		return err
	}
	f, err := os.OpenFile(db.walPath(db.id+1), os.O_CREATE|os.O_EXCL|os.O_RDWR|os.O_APPEND, 0600)
	if err != nil {
		return err
	}
	if err = db.dir.Sync(); err != nil {
		f.Close()
		return err
	}
	old := db.log
	db.id++
	db.log = f
	db.written = 0
	if err = old.Close(); err != nil {
		return err
	}
	db.cfg.Hub.Emit(db.cfg.Group, "storage.memtable_frozen", "Memtable frozen", telemetry.Fields{"bytes": db.active.bytes})
	db.frozen = db.active
	db.active = &mem{}
	db.startFlush()
	return nil
}

func (db *DB) Put(key, value string, ttl time.Duration) error {
	return db.WriteTrace(key, value, ttl, 0, false, nil)
}

// PutAt preserves a replicated absolute Unix nanosecond deadline on replay.
func (db *DB) PutAt(key, value string, expires int64) error {
	if expires < 0 {
		return ErrInvalid
	}
	return db.WriteTrace(key, value, 0, expires, false, nil)
}
func (db *DB) Delete(key string) error { return db.WriteTrace(key, "", 0, 0, true, nil) }
func validKey(k string) bool           { return len(k) > 0 && len(k) <= MaxKey }

func (db *DB) Hub() *telemetry.Hub { return db.cfg.Hub }
func (db *DB) WriteTrace(key, value string, ttl time.Duration, expires int64, deleted bool, t *telemetry.Trace) error {
	if expires < 0 {
		return ErrInvalid
	}
	e := entry{key: key, value: value, expires: expires, deleted: deleted}
	if !validKey(e.key) || len(e.value) > MaxValue || ttl < 0 {
		return ErrInvalid
	}
	db.mu.Lock()
	defer db.mu.Unlock()
	for {
		if db.closed {
			return ErrClosed
		}
		if db.fault != nil {
			return db.fault
		}
		if db.active.bytes < db.cfg.MemBytes && db.written < int64(db.cfg.MemBytes)*2 {
			break
		}
		if db.frozen == nil {
			if err := db.rotate(); err != nil {
				db.fault = err
				return err
			}
			break
		}
		db.ready.Wait()
	}
	if ttl > 0 {
		e.expires = db.now().Add(ttl).UnixNano()
		if e.expires <= 0 {
			return ErrInvalid
		}
	}
	start := time.Now()
	n, err := db.log.Write(encode(e))
	t.Timed("storage", "wal_append", start, err)
	db.written += int64(n)
	if err == nil && !db.cfg.Async {
		start = time.Now()
		err = db.log.Sync()
		t.Timed("storage", "wal_sync", start, err)
	}
	if err != nil {
		db.fault = err
		return err
	}
	start = time.Now()
	db.active.put(e)
	t.Timed("storage", "memtable_insert", start, nil)
	return nil
}

func (db *DB) Get(key string) (string, bool, error) { return db.GetTrace(key, nil) }
func (db *DB) GetTrace(key string, t *telemetry.Trace) (string, bool, error) {
	if !validKey(key) {
		return "", false, ErrInvalid
	}
	db.mu.RLock()
	defer db.mu.RUnlock()
	if db.closed {
		return "", false, ErrClosed
	}
	if db.fault != nil {
		return "", false, db.fault
	}
	start := time.Now()
	e, ok := db.active.get(key)
	if !ok && db.frozen != nil {
		e, ok = db.frozen.get(key)
	}
	t.Add("storage", "memtable_lookup", start, "ok", telemetry.Fields{"found": ok})
	for i := len(db.tables) - 1; !ok && i >= 0; i-- {
		var err error
		start = time.Now()
		e, ok, err = db.tables[i].get(key)
		t.Timed("storage", "sstable_lookup", start, err)
		if err != nil {
			return "", false, err
		}
	}
	if !ok || !e.visible(db.now().UnixNano()) {
		return "", false, nil
	}
	return e.value, true, nil
}

type Pair struct{ Key, Value string }

// Scan returns keys in [start,end). Empty end means unbounded.
// Cap total response payload as well as the number of pairs.
func (db *DB) Scan(start, end string, limit int) ([]Pair, error) {
	return db.ScanTrace(start, end, limit, nil)
}
func (db *DB) ScanTrace(start, end string, limit int, trace *telemetry.Trace) ([]Pair, error) {
	if len(start) > MaxKey || len(end) > MaxKey || end != "" && end < start || limit < 1 || limit > 1000 {
		return nil, ErrInvalid
	}
	db.mu.RLock()
	defer db.mu.RUnlock()
	if db.closed {
		return nil, ErrClosed
	}
	if db.fault != nil {
		return nil, db.fault
	}
	now := db.now().UnixNano()
	var runs []*cursor
	for _, t := range db.tables {
		begin := time.Now()
		c, err := t.seek(start)
		trace.Timed("storage", "sstable_lookup", begin, err)
		if err != nil {
			return nil, err
		}
		runs = append(runs, c)
	}
	var nodes []*node
	for _, m := range []*mem{db.frozen, db.active} {
		if m != nil {
			begin := time.Now()
			nodes = append(nodes, m.seek(start, nil))
			trace.Timed("storage", "memtable_lookup", begin, nil)
		}
	}
	out := []Pair{}
	total := 0
	for len(out) < limit {
		var best entry
		for _, c := range runs {
			if c.valid && (best.key == "" || c.e.key <= best.key) {
				best = c.e
			}
		}
		for _, n := range nodes {
			if n != nil && (best.key == "" || n.key <= best.key) {
				best = n.entry
			}
		}
		if best.key == "" || end != "" && best.key >= end {
			break
		}
		if best.visible(now) {
			total += len(best.key) + len(best.value)
			if total > 8<<20 {
				break
			}
			out = append(out, Pair{best.key, best.value})
		}
		for _, c := range runs {
			if c.valid && c.e.key == best.key {
				if err := c.advance(); err != nil {
					return nil, err
				}
			}
		}
		for i, n := range nodes {
			if n != nil && n.key == best.key {
				nodes[i] = n.next[0]
			}
		}
	}
	return out, nil
}

func (db *DB) Stats() map[string]uint64 {
	db.mu.RLock()
	defer db.mu.RUnlock()
	c := &db.cache
	c.mu.Lock()
	defer c.mu.Unlock()
	size := db.active.bytes
	if db.frozen != nil {
		size += db.frozen.bytes
	}
	return map[string]uint64{
		"memtable_bytes": uint64(size), "cache_bytes": uint64(c.used), "tables": uint64(len(db.tables)),
		"active_wal_bytes": uint64(db.written), "flushes_total": db.flushes, "compactions_total": db.compactions,
		"cache_hits_total": c.hits.Load(), "cache_misses_total": c.misses.Load(), "bloom_negative_total": c.negatives.Load(),
		"bloom_positive_total": c.positives.Load(), "bloom_false_positive_total": c.falsePos.Load(),
	}
}
func (db *DB) Health() error {
	db.mu.RLock()
	defer db.mu.RUnlock()
	if db.closed {
		return ErrClosed
	}
	return db.fault
}
