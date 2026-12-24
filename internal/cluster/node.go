package cluster

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"rivetkv/internal/telemetry"
	"strings"
	"sync"
	"syscall"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"rivetkv/internal/storage"
	"rivetkv/internal/wire"
)

// Config.Peers is ordered by stable node ID (one-based). Every group
// uses the same fixed voter set, with independent leadership and storage.
type Config struct {
	ID            uint32
	Name          string
	Peers         []string
	Listen        string
	Groups        uint32
	SnapshotEvery uint64
	Storage       storage.Config
}

func (c Config) identity() string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%s/%d/%s", c.Name, c.Groups, strings.Join(c.Peers, ",")))))
}
func (c Config) validate() error {
	if c.Name == "" || c.ID == 0 || int(c.ID) > len(c.Peers) || len(c.Peers) < 3 || len(c.Peers)%2 == 0 || c.Groups < 1 || c.Groups > 32 || c.SnapshotEvery < 2 {
		return errors.New("use a cluster name, 3 or more odd voters, valid node ID, 1..32 groups and snapshot threshold >=2")
	}
	seen := map[string]bool{}
	for _, p := range c.Peers {
		h, port, err := net.SplitHostPort(p)
		if err != nil || h == "" || port == "" || seen[p] {
			return fmt.Errorf("invalid or duplicate peer %q", p)
		}
		seen[p] = true
	}
	return nil
}

type Node struct {
	wire.UnimplementedPeerServer
	cfg      Config
	identity string
	dir      *os.File
	groups   []*group
	conns    []*grpc.ClientConn
	peers    map[uint32]wire.PeerClient
	srv      *grpc.Server
	ctx      context.Context
	cancel   context.CancelFunc
	wg       sync.WaitGroup
}

func lockDir(path string) (*os.File, error) {
	d, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	if err = syscall.Flock(int(d.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		d.Close()
		return nil, err
	}
	return d, nil
}

func statePath(dir string, i uint32) string {
	return filepath.Join(dir, fmt.Sprintf("group-%02d.raft", i))
}

func (n *Node) Hub() *telemetry.Hub { return n.cfg.Storage.Hub }
func Start(c Config) (*Node, error) {
	return startWithListener(c, nil)
}

// A pre-bound listener lets peers exchange addresses without releasing their ports.
// The caller retains ownership on startup failure.
func startWithListener(c Config, ln net.Listener) (*Node, error) {
	if err := c.validate(); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(c.Storage.Dir, 0700); err != nil {
		return nil, err
	}
	d, err := lockDir(c.Storage.Dir)
	if err != nil {
		return nil, err
	}
	c.Storage.Hub = telemetry.New(c.ID)
	n := &Node{cfg: c, dir: d, identity: c.identity(), peers: map[uint32]wire.PeerClient{}}
	n.ctx, n.cancel = context.WithCancel(context.Background())
	ok := false
	defer func() {
		if !ok {
			n.Close()
		}
	}()
	files, err := os.ReadDir(c.Storage.Dir)
	if err != nil {
		return nil, err
	}
	if len(files) == 0 {
		for i := range c.Groups {
			s := &wire.State{Node: c.ID, Cluster: n.identity, Group: i, Base: &wire.Snapshot{}}
			if err = save(statePath(c.Storage.Dir, i), s); err != nil {
				return nil, err
			}
		}
	}
	for i := range c.Groups {
		path := statePath(c.Storage.Dir, i)
		s, j, err := openJournal(path, n.identity, c.ID, i)
		if err != nil {
			return nil, fmt.Errorf("open group %d (check data directory and configuration): %w", i, err)
		}
		g := &group{journal: j, s: s, path: path, voters: uint32(len(c.Peers)), viewConfig: c.Storage, threshold: c.SnapshotEvery, role: follower, gate: make(chan struct{}, 1), wake: make(chan struct{}, 1), changed: make(chan struct{}), busy: map[uint32]bool{}}
		g.viewConfig.Group = &i
		n.groups = append(n.groups, g)
		if err = g.rebuild(); err != nil {
			return nil, err
		}
	}
	for i, p := range c.Peers {
		id := uint32(i + 1)
		if id == c.ID {
			continue
		}
		conn, err := grpc.NewClient("passthrough:///"+p, grpc.WithTransportCredentials(insecure.NewCredentials()), grpc.WithDefaultCallOptions(grpc.MaxCallRecvMsgSize(maxRPC), grpc.MaxCallSendMsgSize(maxRPC)))
		if err != nil {
			return nil, err
		}
		n.conns = append(n.conns, conn)
		n.peers[id] = wire.NewPeerClient(conn)
	}
	if ln == nil {
		ln, err = net.Listen("tcp", c.Listen)
		if err != nil {
			return nil, err
		}
	}
	n.srv = grpc.NewServer(grpc.MaxRecvMsgSize(maxRPC), grpc.MaxSendMsgSize(maxRPC))
	wire.RegisterPeerServer(n.srv, n)
	n.wg.Go(func() {
		if err := n.srv.Serve(ln); err != nil {
			n.cancel()
		}
	})
	for _, g := range n.groups {
		g.mu.Lock()
		g.reset(time.Now())
		g.mu.Unlock()
		n.wg.Go(func() { n.run(g) })
	}
	n.Hub().Emit(nil, "node.started", "Peer listener started", nil)
	ok = true
	return n, nil
}

func (n *Node) Close() error {
	n.Hub().Emit(nil, "node.stopping", "Peer listener stopping", nil)
	n.cancel()
	if n.srv != nil {
		n.srv.Stop()
	}
	for _, conn := range n.conns {
		conn.Close()
	}
	n.wg.Wait()
	var err error
	for _, g := range n.groups {
		g.mu.Lock()
		g.fail(storage.ErrClosed)
		err = errors.Join(err, g.releaseView())
		g.mu.Unlock()
	}
	return errors.Join(err, n.dir.Close())
}

func (n *Node) run(g *group) {
	tick := time.NewTicker(heartbeat)
	defer tick.Stop()
	for {
		select {
		case <-n.ctx.Done():
			return
		case <-tick.C:
		case <-g.wake:
		}
		g.mu.Lock()
		if g.fault == nil {
			if g.role == leader {
				for p, client := range n.peers {
					if g.busy[p] {
						continue
					}
					g.busy[p] = true
					req, idx := g.outbound(p)
					sent := time.Now()
					n.wg.Go(func() {
						ctx, cancel := context.WithTimeout(n.ctx, 350*time.Millisecond)
						defer cancel()
						r, err := client.Append(ctx, req)
						g.mu.Lock()
						defer g.mu.Unlock()
						g.busy[p] = false
						if err == nil {
							if g.pending != nil && idx >= g.pendingIndex && req.From.Term == g.s.Term && g.role == leader && r.Ok && r.Term == g.s.Term {
								g.pending.Add("consensus", "raft_replicate", sent, "ok", telemetry.Fields{"peer": p, "index": idx})
							}
							g.accept(p, req.From.Term, idx, r)
						}
					})
				}
			} else if now := time.Now(); !now.Before(g.deadline) {
				if req, err := g.campaign(now); err == nil {
					for p, client := range n.peers {
						n.wg.Go(func() {
							ctx, cancel := context.WithTimeout(n.ctx, 350*time.Millisecond)
							defer cancel()
							r, err := client.Vote(ctx, req)
							if err == nil {
								g.mu.Lock()
								defer g.mu.Unlock()
								g.tally(p, req.From.Term, r)
							}
						})
					}
				}
			}
		}
		g.mu.Unlock()
	}
}

func (n *Node) lookup(h *wire.Envelope) (*group, error) {
	if h == nil || h.Cluster != n.identity || h.Group >= n.cfg.Groups || h.Sender == 0 || int(h.Sender) > len(n.cfg.Peers) || h.Sender == n.cfg.ID {
		return nil, errors.New("unknown peer or group")
	}
	return n.groups[h.Group], nil
}
func (n *Node) Vote(_ context.Context, q *wire.VoteRequest) (*wire.Reply, error) {
	g, err := n.lookup(q.From)
	if err != nil {
		return nil, err
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.vote(q, time.Now())
}
func (n *Node) Append(_ context.Context, q *wire.AppendRequest) (*wire.Reply, error) {
	g, err := n.lookup(q.From)
	if err != nil {
		return nil, err
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.appendRPC(q, time.Now())
}
func (n *Node) Execute(ctx context.Context, q *wire.Query) (*wire.Result, error) {
	g, err := n.lookup(q.From)
	if err != nil {
		return nil, err
	}
	ctx = telemetry.Begin(ctx, n.cfg.ID, "", "", "", "")
	t := telemetry.From(ctx)
	t.SetGroup(q.From.Group)
	result := g.execute(ctx, q)
	result.TraceJson, _ = json.Marshal(t.Events)
	return result, nil
}
