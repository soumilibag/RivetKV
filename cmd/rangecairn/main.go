package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"rangecairn/internal/api"
	"rangecairn/internal/storage"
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
	flag.StringVar(&cfg.Dir, "data", cfg.Dir, "private data directory")
	flag.IntVar(&cfg.MemBytes, "mem-bytes", cfg.MemBytes, "target per memtable")
	flag.IntVar(&cfg.CacheBytes, "cache-bytes", cfg.CacheBytes, "LRU payload budget")
	flag.IntVar(&cfg.CompactAfter, "compact-after", cfg.CompactAfter, "merge at this many tables")
	flag.BoolVar(&cfg.NoBloom, "no-bloom", false, "disable Bloom filters")
	flag.BoolVar(&cfg.Async, "async", false, "skip per-write sync, allowing data loss on system failure")
	flag.Parse()
	start := time.Now()
	db, err := storage.Open(cfg)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, db.Close()) }()
	srv := &http.Server{Addr: *addr, Handler: api.New(db), ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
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
