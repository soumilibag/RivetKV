package cluster

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"hash/crc32"
	"net/http"
	"rivetkv/internal/telemetry"
	"sort"
	"time"

	"rivetkv/internal/storage"
	"rivetkv/internal/wire"
)

var ErrUnavailable = errors.New("replication unavailable")
var ErrConflict = errors.New("idempotency key already used for a different mutation")

func shard(key []byte, count uint32) uint32 { return crc32.ChecksumIEEE(key) % count }

// Try the known leader first. A peer executes locally or returns a hint,
// never recursively proxies. Every retry reuses the original mutation ID.
func (n *Node) route(ctx context.Context, id uint32, q *wire.Query) ([]*wire.Pair, error) {
	trace := telemetry.From(ctx)
	trace.SetGroup(id)
	trace.Add("routing", "shard_select", time.Time{}, "ok", nil)
	ctx, cancel := context.WithTimeout(ctx, 2400*time.Millisecond)
	defer cancel()
	g := n.groups[id]
	g.mu.Lock()
	q.From = g.envelope()
	target := g.primary
	g.mu.Unlock()
	backoff := 25 * time.Millisecond
	for attempt := 0; ctx.Err() == nil && n.ctx.Err() == nil; attempt++ {
		if target == 0 {
			target = uint32(attempt%len(n.cfg.Peers)) + 1
		}
		trace.Add("routing", "route", time.Time{}, "ok", telemetry.Fields{"target": target})
		call, stop := context.WithTimeout(ctx, 650*time.Millisecond)
		var result *wire.Result
		var err error
		if target == n.cfg.ID {
			result = g.execute(call, q)
		} else if p := n.peers[target]; p != nil {
			sent := time.Now()
			result, err = p.Execute(call, q)
			outcome := "ok"
			if err != nil || result.Code == wire.Result_RETRY {
				outcome = "retry"
			}
			trace.Add("routing", "leader_forward", sent, outcome, telemetry.Fields{"target": target})
			if result != nil {
				trace.Merge(result.TraceJson, sent)
			}
		}
		stop()
		previous := target
		target = 0
		if err == nil && result != nil {
			switch result.Code {
			case wire.Result_OK:
				return result.Rows, nil
			case wire.Result_CONFLICT:
				return nil, ErrConflict
			case wire.Result_INVALID:
				return nil, storage.ErrInvalid
			}
			if result.Leader != previous {
				target = result.Leader
			}
		}
		select {
		case <-ctx.Done():
			return nil, ErrUnavailable
		case <-n.ctx.Done():
			return nil, ErrUnavailable
		case <-time.After(backoff):
		}
		backoff = min(2*backoff, 200*time.Millisecond)
	}
	return nil, ErrUnavailable
}

func (n *Node) Mutate(ctx context.Context, id, key, value string, ttl time.Duration, del bool) error {
	if len(key) == 0 || len(key) > storage.MaxKey || len(value) > storage.MaxValue || ttl < 0 || len(id) == 0 || len(id) > 128 {
		return storage.ErrInvalid
	}
	m := &wire.Mutation{Id: id, Key: []byte(key), Value: []byte(value), TtlNs: int64(ttl), Deleted: del}
	_, err := n.route(ctx, shard(m.Key, n.cfg.Groups), &wire.Query{Change: m})
	return err
}

func (n *Node) Read(ctx context.Context, key string) (string, bool, error) {
	if key == "" || len(key) > storage.MaxKey {
		return "", false, storage.ErrInvalid
	}
	k := []byte(key)
	rows, err := n.route(ctx, shard(k, n.cfg.Groups), &wire.Query{Start: k})
	if err != nil || len(rows) == 0 {
		return "", false, err
	}
	return string(rows[0].Value), true, nil
}

// Each group takes its own read barrier. There is no global snapshot.
// Keep the earliest page boundary across groups to avoid skipping keys
// when a shard stops at its payload cap.
func (n *Node) Range(ctx context.Context, start, end string, limit int) ([]storage.Pair, error) {
	if limit < 1 || limit > 1000 || end != "" && start > end || len(start) > storage.MaxKey || len(end) > storage.MaxKey {
		return nil, storage.ErrInvalid
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	var all []*wire.Pair
	var ceiling []byte
	for id := range n.cfg.Groups {
		rows, err := n.route(ctx, id, &wire.Query{Start: []byte(start), End: []byte(end), Limit: int32(limit)})
		if err != nil {
			return nil, err
		}
		size := 0
		for _, r := range rows {
			size += len(r.Key) + len(r.Value)
		}
		if size+storage.MaxValue+storage.MaxKey > 8<<20 || len(rows) == limit {
			lastKey := rows[len(rows)-1].Key
			if ceiling == nil || bytes.Compare(lastKey, ceiling) < 0 {
				ceiling = lastKey
			}
		}
		all = append(all, rows...)
		sort.Slice(all, func(i, j int) bool { return bytes.Compare(all[i].Key, all[j].Key) < 0 })
		size = 0
		for i, r := range all {
			size += len(r.Key) + len(r.Value)
			if i >= limit || size > 8<<20 || ceiling != nil && bytes.Compare(r.Key, ceiling) > 0 {
				all = all[:i:i]
				break
			}
		}
	}
	out := make([]storage.Pair, len(all))
	for i, r := range all {
		out[i] = storage.Pair{Key: string(r.Key), Value: string(r.Value)}
	}
	return out, nil
}

func (n *Node) Health() error {
	if n.ctx.Err() != nil {
		return ErrUnavailable
	}
	for _, g := range n.groups {
		g.mu.Lock()
		err := g.fault
		if err == nil {
			err = g.db.Health()
		}
		g.mu.Unlock()
		if err != nil {
			return err
		}
	}
	return nil
}

func (n *Node) Stats() map[string]uint64 {
	out := map[string]uint64{}
	for _, g := range n.groups {
		g.mu.Lock()
		if g.db != nil {
			for k, v := range g.db.Stats() {
				out[k] += v
			}
		}
		out["raft_groups"]++
		if g.role == leader {
			out["raft_leaders"]++
		}
		g.mu.Unlock()
	}
	return out
}

func (n *Node) Status(w http.ResponseWriter, _ *http.Request) {
	var groups []map[string]any
	for _, g := range n.groups {
		g.mu.Lock()
		s := g.s
		info := map[string]any{"id": s.Group, "role": g.role, "leader": g.primary, "term": s.Term, "commit": s.Commit, "applied": g.applied, "last": last(s), "snapshot": s.Base.Index, "healthy": g.fault == nil}
		if g.role == leader {
			match := map[uint32]uint64{s.Node: last(s)}
			for p, i := range g.match {
				match[p] = i
			}
			info["match"] = match
		}
		g.mu.Unlock()
		groups = append(groups, info)
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"cluster": n.cfg.Name, "node": n.cfg.ID, "groups": groups, "quorum": len(n.cfg.Peers)/2 + 1})
}
