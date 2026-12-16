package storage

import (
	"container/list"
	"hash/fnv"
	"sync"
	"sync/atomic"
)

type blockID struct {
	path string
	off  int64
}
type cached struct {
	id   blockID
	data []byte
}
type cache struct {
	mu                                           sync.Mutex
	lru                                          list.List
	items                                        map[blockID]*list.Element
	used, limit                                  int
	hits, misses, negatives, positives, falsePos atomic.Uint64
}

func (c *cache) load(id blockID) []byte {
	c.mu.Lock()
	defer c.mu.Unlock()
	if el := c.items[id]; el != nil {
		c.hits.Add(1)
		c.lru.MoveToFront(el)
		return el.Value.(cached).data
	}
	c.misses.Add(1)
	return nil
}
func (c *cache) add(id blockID, b []byte) {
	if len(b) > c.limit {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.items == nil {
		c.items = make(map[blockID]*list.Element)
	}
	if c.items[id] != nil {
		return
	}
	for c.used+len(b) > c.limit {
		el := c.lru.Back()
		v := c.lru.Remove(el).(cached)
		delete(c.items, v.id)
		c.used -= len(v.data)
	}
	c.items[id] = c.lru.PushFront(cached{id, b})
	c.used += len(b)
}

type bloom []byte

func (b bloom) probe(key string, insert bool) bool {
	if len(b) == 0 {
		return true
	}
	h := fnv.New64a()
	h.Write([]byte(key))
	x := h.Sum64()
	step := (x >> 32) | 1
	for range 7 {
		i := x % uint64(len(b)*8)
		mask := byte(1 << (i % 8))
		if insert {
			b[i/8] |= mask
		} else if b[i/8]&mask == 0 {
			return false
		}
		x += step
	}
	return true
}
