package storage

import (
	"bytes"
	"io"
	"os"
	"path/filepath"
	"sort"
)

const blockSize = 16 << 10

type descriptor struct {
	Name        string
	Count, Size int64
}
type block struct {
	first string
	off   int64
	size  int
}
type table struct {
	descriptor
	f      *os.File
	index  []block
	filter bloom
	cache  *cache
}

// Rebuild the sparse index and Bloom filter while validating frames.
func openTable(dir string, d descriptor, c *cache, useBloom bool) (*table, error) {
	if filepath.Base(d.Name) != d.Name || d.Count <= 0 || d.Count > d.Size/30 {
		return nil, ErrCorrupt
	}
	f, err := os.Open(filepath.Join(dir, d.Name))
	if err != nil {
		return nil, err
	}
	ok := false
	defer func() {
		if !ok {
			f.Close()
		}
	}()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if info.Size() != d.Size {
		return nil, ErrCorrupt
	}
	t := &table{descriptor: d, f: f, cache: c}
	if useBloom {
		t.filter = make(bloom, (d.Count*10+7)/8)
	}
	var off int64
	var last string
	for range d.Count {
		e, n, err := decode(f)
		if err != nil {
			return nil, err
		}
		if e.key <= last {
			return nil, ErrCorrupt
		}
		last = e.key
		t.filter.probe(e.key, true)
		if len(t.index) == 0 || t.index[len(t.index)-1].size+n > blockSize {
			t.index = append(t.index, block{first: e.key, off: off})
		}
		t.index[len(t.index)-1].size += n
		off += int64(n)
	}
	if off != d.Size {
		return nil, ErrCorrupt
	}
	ok = true
	return t, nil
}

func (t *table) read(i int) (*bytes.Reader, error) {
	b := t.index[i]
	id := blockID{t.Name, b.off}
	data := t.cache.load(id)
	if data == nil {
		data = make([]byte, b.size)
		if _, err := t.f.ReadAt(data, b.off); err != nil {
			return nil, err
		}
		t.cache.add(id, data)
	}
	return bytes.NewReader(data), nil
}

type cursor struct {
	t     *table
	i     int
	r     *bytes.Reader
	e     entry
	valid bool
}

func (t *table) seek(start string) (*cursor, error) {
	i := sort.Search(len(t.index), func(i int) bool { return t.index[i].first > start })
	c := &cursor{t: t, i: max(i-1, 0)}
	for {
		if err := c.advance(); err != nil {
			return nil, err
		}
		if !c.valid || c.e.key >= start {
			return c, nil
		}
	}
}
func (c *cursor) advance() error {
	if c.r == nil || c.r.Len() == 0 {
		if c.i == len(c.t.index) {
			c.valid = false
			return nil
		}
		r, err := c.t.read(c.i)
		if err != nil {
			return err
		}
		c.i++
		c.r = r
	}
	e, _, err := decode(c.r)
	if err != nil {
		return err
	}
	c.e = e
	c.valid = true
	return nil
}
func (t *table) get(key string) (entry, bool, error) {
	if !t.filter.probe(key, false) {
		t.cache.negatives.Add(1)
		return entry{}, false, nil
	}
	c, err := t.seek(key)
	if err != nil {
		return entry{}, false, err
	}
	found := c.valid && c.e.key == key
	if len(t.filter) > 0 {
		t.cache.positives.Add(1)
		if !found {
			t.cache.falsePos.Add(1)
		}
	}
	return c.e, found, nil
}

// Merge oldest to newest. Equal keys take the last cursor's version.
func merge(tables []*table, w io.Writer) (int64, error) {
	var cursors []*cursor
	for _, t := range tables {
		c, err := t.seek("")
		if err != nil {
			return 0, err
		}
		cursors = append(cursors, c)
	}
	var count int64
	for {
		var best entry
		for _, c := range cursors {
			if c.valid && (best.key == "" || c.e.key <= best.key) {
				best = c.e
			}
		}
		if best.key == "" {
			return count, nil
		}
		if _, err := w.Write(encode(best)); err != nil {
			return 0, err
		}
		count++
		for _, c := range cursors {
			if c.valid && c.e.key == best.key {
				if err := c.advance(); err != nil {
					return 0, err
				}
			}
		}
	}
}
