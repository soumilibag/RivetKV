package cluster

import (
	"bytes"
	"context"
	"errors"
	"math/rand/v2"
	"os"
	"path/filepath"
	"rivetkv/internal/telemetry"
	"sync"
	"time"

	"google.golang.org/protobuf/proto"
	"rivetkv/internal/storage"
	"rivetkv/internal/wire"
)

const (
	follower  = "follower"
	candidate = "candidate"
	leader    = "leader"
	heartbeat = 70 * time.Millisecond
)

type group struct {
	pending      *telemetry.Trace
	pendingIndex uint64
	mu           sync.Mutex
	s            *wire.State
	voters       uint32
	path         string
	journal      journal
	viewConfig   storage.Config
	db           *storage.DB
	applied      uint64
	seen         map[string][]byte
	threshold    uint64
	fault        error

	role        string
	primary     uint32
	deadline    time.Time
	votes       map[uint32]bool
	next, match map[uint32]uint64
	busy        map[uint32]bool
	wake        chan struct{}
	changed     chan struct{}
	gate        chan struct{}
}

func (g *group) notify() {
	close(g.changed)
	g.changed = make(chan struct{})
}
func (g *group) signal() {
	select {
	case g.wake <- struct{}{}:
	default:
	}
}
func (g *group) reset(now time.Time) {
	g.deadline = now.Add(450*time.Millisecond + time.Duration(rand.IntN(400))*time.Millisecond)
}
func (g *group) event(kind, msg string) {
	g.viewConfig.Hub.Emit(&g.s.Group, "raft."+kind, msg, telemetry.Fields{"term": g.s.Term, "commit": g.s.Commit})
}
func (g *group) stepDown(term uint64) {
	if g.role != follower {
		g.event("role_changed", "Stepped down to follower")
	}
	if term > g.s.Term {
		g.s.Term = term
		g.event("term_changed", "Observed higher term")
		g.s.Vote = 0
	}
	g.primary = 0
	g.role = follower
	g.notify()
}
func (g *group) envelope() *wire.Envelope {
	return &wire.Envelope{Cluster: g.s.Cluster, Group: g.s.Group, Sender: g.s.Node, Term: g.s.Term}
}
func (g *group) fail(err error) error {
	g.fault = err
	g.stepDown(g.s.Term)
	return err
}

// A projection is disposable. The Raft file is authoritative on every open.
// Use a private temporary directory so an interrupted rebuild cannot replace
// the durable state or accidentally reuse a partially applied database.
func (g *group) rebuild() error {
	if err := g.releaseView(); err != nil {
		return err
	}
	cfg := g.viewConfig
	dir, err := os.MkdirTemp(cfg.Dir, "view-")
	if err != nil {
		return err
	}
	cfg.Dir = dir
	cfg.Async = true
	g.db, err = storage.Open(cfg)
	if err != nil {
		os.RemoveAll(dir)
		return err
	}
	g.viewConfig.Dir = dir
	g.seen = make(map[string][]byte)
	for _, r := range g.s.Base.Rows {
		if err = g.apply(r); err != nil {
			return err
		}
	}
	for _, r := range g.s.Base.Receipts {
		g.seen[r.Id] = r.Digest
	}
	g.applied = g.s.Base.Index
	return g.catchUp()
}

func (g *group) releaseView() error {
	if g.db == nil {
		return nil
	}
	err := g.db.Close()
	g.db = nil
	dir := g.viewConfig.Dir
	g.viewConfig.Dir = filepath.Dir(dir)
	return errors.Join(err, os.RemoveAll(dir))
}

func (g *group) apply(m *wire.Mutation) error {
	if m.Deleted {
		return g.db.Delete(string(m.Key))
	}
	return g.db.PutAt(string(m.Key), string(m.Value), m.Expires)
}

func (g *group) catchUp() error {
	for g.applied < g.s.Commit {
		m := g.s.Entries[g.applied-g.s.Base.Index].Change
		if m != nil && g.seen[m.Id] == nil {
			var trace *telemetry.Trace
			if g.applied+1 == g.pendingIndex {
				trace = g.pending
			}
			start := time.Now()
			err := g.db.WriteTrace(string(m.Key), string(m.Value), 0, m.Expires, m.Deleted, trace)
			trace.Timed("state_machine", "apply", start, err)
			if err != nil {
				return err
			}
			g.seen[m.Id] = digest(m)
		}
		g.applied++
	}
	return nil
}

func (g *group) persist() error {
	if err := g.journal.persist(g.path, g.s); err != nil {
		return g.fail(err)
	}
	if g.applied < g.s.Base.Index {
		if err := g.rebuild(); err != nil {
			return g.fail(err)
		}
	} else if err := g.catchUp(); err != nil {
		return g.fail(err)
	}
	g.notify()
	return nil
}

func (g *group) campaign(now time.Time) (*wire.VoteRequest, error) {
	g.role = candidate
	g.primary = 0
	s := g.s
	s.Term++
	g.event("term_changed", "Advanced local term")
	g.event("election_started", "Candidate requested votes")
	s.Vote = s.Node
	g.votes = map[uint32]bool{s.Node: true}
	g.reset(now)
	if err := g.persist(); err != nil {
		return nil, err
	}
	return &wire.VoteRequest{From: g.envelope(), Last: last(s), LastTerm: termAt(s, last(s))}, nil
}

func (g *group) vote(req *wire.VoteRequest, now time.Time) (*wire.Reply, error) {
	s := g.s
	if g.fault != nil {
		return nil, g.fault
	}
	if req.From.Term < s.Term {
		return &wire.Reply{Term: s.Term}, nil
	}
	dirty := req.From.Term > s.Term
	if dirty {
		g.stepDown(req.From.Term)
	}
	lt := termAt(s, last(s))
	fresh := req.LastTerm > lt || req.LastTerm == lt && req.Last >= last(s)
	grant := fresh && (s.Vote == 0 || s.Vote == req.From.Sender)
	if grant {
		s.Vote = req.From.Sender
		g.reset(now)
	}
	if dirty || grant {
		if err := g.persist(); err != nil {
			return nil, err
		}
	}
	return &wire.Reply{Term: s.Term, Ok: grant}, nil
}

func (g *group) observe(term uint64) bool {
	if g.fault != nil {
		return false
	}
	if term > g.s.Term {
		g.stepDown(term)
		g.reset(time.Now())
		g.persist()
		return false
	}
	return term == g.s.Term
}

func (g *group) tally(peer uint32, term uint64, r *wire.Reply) {
	if !g.observe(r.Term) || term != g.s.Term || g.role != candidate || !r.Ok {
		return
	}
	g.votes[peer] = true
	if len(g.votes) <= int(g.voters/2) {
		return
	}
	s := g.s
	g.role = leader
	g.event("leader_elected", "Won a majority of votes")
	g.primary = s.Node
	g.next = map[uint32]uint64{}
	g.match = map[uint32]uint64{}
	for p := uint32(1); p <= g.voters; p++ {
		g.next[p] = last(s) + 1
	}
	// A current-term entry lets the new leader commit inherited entries.
	s.Entries = append(s.Entries, &wire.Entry{Term: s.Term})
	if g.persist() == nil {
		g.signal()
	}
}

func (g *group) appendRPC(req *wire.AppendRequest, now time.Time) (*wire.Reply, error) {
	if g.fault != nil {
		return nil, g.fault
	}
	s := g.s
	if req.From.Term < s.Term {
		return &wire.Reply{Term: s.Term}, nil
	}
	dirty := req.From.Term > s.Term
	if dirty || g.role != follower {
		g.stepDown(req.From.Term)
	}
	g.primary = req.From.Sender
	g.reset(now)
	ok := false
	if snap := req.Install; snap != nil {
		if snap.Index > s.Commit {
			var suffix []*wire.Entry
			if snap.Index <= last(s) && termAt(s, snap.Index) == snap.Term {
				suffix = s.Entries[snap.Index-s.Base.Index:]
			}
			s.Base = snap
			s.Commit = snap.Index
			g.event("snapshot_installed", "Accepted leader snapshot")
			s.Entries = suffix
			dirty = true
		}
		ok = true
	} else if req.Prev >= s.Base.Index && req.Prev <= last(s) && termAt(s, req.Prev) == req.PrevTerm {
		for i, e := range req.Entries {
			idx := req.Prev + 1 + uint64(i)
			if idx <= last(s) && termAt(s, idx) == e.Term {
				continue
			}
			if idx <= s.Commit {
				return nil, g.fail(errors.New("conflict in committed prefix"))
			}
			if idx <= last(s) {
				g.event("log_truncated", "Discarded conflicting suffix")
			}
			s.Entries = append(s.Entries[:idx-s.Base.Index-1], req.Entries[i:]...)
			dirty = true
			break
		}
		matched := req.Prev + uint64(len(req.Entries))
		if commit := min(matched, req.Commit); commit > s.Commit {
			s.Commit = commit
			dirty = true
		}
		ok = true
	}
	if dirty {
		if err := g.finish(); err != nil {
			return nil, err
		}
	}
	return &wire.Reply{Term: s.Term, Ok: ok}, nil
}

func (g *group) finish() error {
	// Persist before applying. Locally compact only after applying, so that
	// the materialized view doesn't need rebuilding at each boundary.
	if err := g.persist(); err != nil {
		return err
	}
	if g.s.Commit-g.s.Base.Index >= g.threshold {
		compact(g.s)
		if err := g.persist(); err != nil {
			return err
		}
		g.event("snapshot_taken", "Persisted committed rows")
		g.event("log_truncated", "Removed snapshotted prefix")
		return nil
	}
	return nil
}

func (g *group) outbound(p uint32) (*wire.AppendRequest, uint64) {
	s := g.s
	req := &wire.AppendRequest{From: g.envelope(), Commit: s.Commit}
	if g.next[p] <= s.Base.Index {
		req.Install = s.Base
		return req, s.Base.Index
	}
	req.Prev = g.next[p] - 1
	req.PrevTerm = termAt(s, req.Prev)
	// Entries are immutable after proposal. Copy the slice before unlocking.
	req.Entries = append([]*wire.Entry(nil), s.Entries[req.Prev-s.Base.Index:]...)
	return req, last(s)
}

func (g *group) accept(p uint32, term, matched uint64, r *wire.Reply) {
	if !g.observe(r.Term) || term != g.s.Term || g.role != leader {
		return
	}
	s := g.s
	if !r.Ok {
		if g.next[p] > 1 {
			g.next[p]--
		}
		g.signal()
		return
	}
	g.next[p] = matched + 1
	g.match[p] = matched
	if matched < last(s) {
		g.signal()
	}
	for idx := last(s); idx > s.Commit && termAt(s, idx) == s.Term; idx-- {
		count := uint32(1)
		for _, v := range g.match {
			if v >= idx {
				count++
			}
		}
		if count > g.voters/2 {
			if g.pending != nil && idx >= g.pendingIndex {
				g.pending.Add("consensus", "raft_majority_ack", time.Time{}, "ok", telemetry.Fields{"votes": count})
				g.pending.Add("consensus", "raft_commit", time.Time{}, "ok", telemetry.Fields{"index": idx, "term": s.Term})
			}
			s.Commit = idx
			if g.finish() == nil {
				g.signal()
			}
			return
		}
	}
}

// Execute reads through a new quorum-committed barrier, never a leader lease.
// A single outstanding local proposal bounds active callers per shard.
func (g *group) execute(ctx context.Context, q *wire.Query) *wire.Result {
	select {
	case g.gate <- struct{}{}:
		defer func() { <-g.gate }()
	case <-ctx.Done():
		return retry(0)
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.role != leader || g.fault != nil || ctx.Err() != nil {
		return retry(g.primary)
	}
	s := g.s
	term := s.Term
	e := &wire.Entry{Term: term}
	if q.Change != nil && g.seen[q.Change.Id] == nil {
		e.Change = proto.Clone(q.Change).(*wire.Mutation)
		if e.Change.TtlNs > 0 {
			e.Change.Expires = time.Now().Add(time.Duration(e.Change.TtlNs)).UnixNano()
			if e.Change.Expires <= 0 {
				return &wire.Result{Code: wire.Result_INVALID}
			}
		}
	}
	if proto.Size(s)+proto.Size(e)+256 > maxState {
		return retry(0)
	}
	start := time.Now()
	s.Entries = append(s.Entries, e)
	idx := last(s)
	trace := telemetry.From(ctx)
	if err := g.persist(); err != nil {
		trace.Timed("consensus", "raft_append", start, err)
		return retry(0)
	}
	trace.Add("consensus", "raft_append", start, "ok", telemetry.Fields{"index": idx, "term": term, "barrier": e.Change == nil})
	g.pending = trace
	g.pendingIndex = idx
	defer func() { g.pending = nil; g.pendingIndex = 0 }()
	g.signal()
	for g.role == leader && s.Term == term && g.applied < idx {
		ch := g.changed
		g.mu.Unlock()
		select {
		case <-ctx.Done():
			g.mu.Lock()
			return retry(0)
		case <-ch:
		}
		g.mu.Lock()
	}
	if g.role != leader || s.Term != term || g.fault != nil {
		return retry(g.primary)
	}
	out := &wire.Result{Leader: s.Node}
	if q.Change != nil {
		if !bytes.Equal(g.seen[q.Change.Id], digest(q.Change)) {
			out.Code = wire.Result_CONFLICT
		}
		return out
	}
	if q.Limit == 0 {
		v, found, err := g.db.GetTrace(string(q.Start), trace)
		if err != nil {
			g.fail(err)
			return retry(0)
		}
		if found {
			out.Rows = []*wire.Pair{{Key: q.Start, Value: []byte(v)}}
		}
	} else {
		pairs, err := g.db.ScanTrace(string(q.Start), string(q.End), int(q.Limit), trace)
		if err != nil {
			g.fail(err)
			return retry(0)
		}
		for _, p := range pairs {
			out.Rows = append(out.Rows, &wire.Pair{Key: []byte(p.Key), Value: []byte(p.Value)})
		}
	}
	return out
}
func retry(id uint32) *wire.Result { return &wire.Result{Code: wire.Result_RETRY, Leader: id} }
