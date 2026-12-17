package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"rivetkv/internal/api"
	"rivetkv/internal/cluster"
	"rivetkv/internal/storage"
	"strings"
	"syscall"
	"time"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stderr, nil)))
	if err := run(); err != nil {
		slog.Error("server stopped", "error", err)
		os.Exit(1)
	}
}
func run() (err error) {
	cfg := storage.DefaultConfig("data")
	addr := flag.String("listen", "127.0.0.1:8080", "HTTP address")
	id := flag.Uint("node", 0, "one-based voter ID, zero for standalone")
	name := flag.String("cluster", "", "stable cluster name")
	peers := flag.String("peers", "", "ordered comma-separated gRPC endpoints")
	rpc := flag.String("rpc", "127.0.0.1:9090", "gRPC bind address")
	groups := flag.Uint("groups", 1, "independent Raft groups")
	threshold := flag.Uint64("snapshot-every", 64, "committed entries per snapshot")
	flag.StringVar(&cfg.Dir, "data", cfg.Dir, "private data directory")
	flag.IntVar(&cfg.MemBytes, "mem-bytes", cfg.MemBytes, "target per memtable")
	flag.IntVar(&cfg.CacheBytes, "cache-bytes", cfg.CacheBytes, "LRU payload budget")
	flag.IntVar(&cfg.CompactAfter, "compact-after", cfg.CompactAfter, "merge at this many tables")
	flag.BoolVar(&cfg.NoBloom, "no-bloom", false, "disable Bloom filters")
	flag.BoolVar(&cfg.Async, "async", false, "skip per-write sync, allowing data loss on system failure")
	flag.Parse()
	start := time.Now()
	var handler http.Handler
	if *id > 0 {
		if *id > 1<<32-1 || *groups > 32 || cfg.Async {
			return errors.New("invalid node or group count, or async cluster mode")
		}
		node, e := cluster.Start(cluster.Config{ID: uint32(*id), Name: *name, Peers: strings.Split(*peers, ","), Listen: *rpc, Groups: uint32(*groups), SnapshotEvery: *threshold, Storage: cfg})
		if e != nil {
			return e
		}
		defer func() { err = errors.Join(err, node.Close()) }()
		handler = api.NewCluster(node)
	} else {
		if *name != "" || *peers != "" || *groups != 1 {
			return errors.New("cluster configuration requires -node")
		}
		db, e := storage.Open(cfg)
		if e != nil {
			return e
		}
		defer func() { err = errors.Join(err, db.Close()) }()
		handler = api.New(db)
	}
	srv := &http.Server{Addr: *addr, Handler: handler, ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	done := make(chan error, 1)
	slog.Info("storage ready", "address", *addr, "recovery_ns", time.Since(start).Nanoseconds(), "async", cfg.Async)
	go func() { done <- srv.ListenAndServe() }()
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		timeout, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return srv.Shutdown(timeout)
	}
}
