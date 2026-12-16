package storage

import "math/rand/v2"

const levels = 20

type entry struct {
	key, value string
	expires    int64
	deleted    bool
}

func (e entry) visible(now int64) bool {
	return !e.deleted && (e.expires == 0 || e.expires > now)
}

type node struct {
	entry
	next []*node
}

// The DB lock protects mutable lists. Frozen lists are read-only.
type mem struct {
	head  [levels]*node
	bytes int
}

func (m *mem) seek(key string, prev *[levels]**node) *node {
	links := m.head[:]
	for i := levels - 1; i >= 0; i-- {
		for links[i] != nil && links[i].key < key {
			links = links[i].next
		}
		if prev != nil {
			prev[i] = &links[i]
		}
	}
	return links[0]
}
func (m *mem) get(key string) (entry, bool) {
	n := m.seek(key, nil)
	if n == nil || n.key != key {
		return entry{}, false
	}
	return n.entry, true
}
func (m *mem) put(e entry) {
	var prev [levels]**node
	if n := m.seek(e.key, &prev); n != nil && n.key == e.key {
		m.bytes += len(e.value) - len(n.value)
		n.entry = e
		return
	}
	h := 1
	for h < levels && rand.IntN(2) == 0 {
		h++
	}
	n := &node{e, make([]*node, h)}
	for i := range n.next {
		n.next[i] = *prev[i]
		*prev[i] = n
	}
	m.bytes += len(e.key) + len(e.value) + 80 + 8*h
}
func (m *mem) walk(start, end string, visit func(entry)) {
	for n := m.seek(start, nil); n != nil && (end == "" || n.key < end); n = n.next[0] {
		visit(n.entry)
	}
}
