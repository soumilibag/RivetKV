package api

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"rivetkv/internal/cluster"
	"rivetkv/internal/storage"
	"strconv"
	"sync/atomic"
	"time"
)

var b64 = base64.RawURLEncoding.Strict()

type backend interface {
	Health() error
	Stats() map[string]uint64
	Mutate(context.Context, string, string, string, time.Duration, bool) error
	Read(context.Context, string) (string, bool, error)
	Range(context.Context, string, string, int) ([]storage.Pair, error)
}

type local struct{ *storage.DB }

func (l local) Mutate(_ context.Context, _ string, k, v string, ttl time.Duration, del bool) error {
	if del {
		return l.Delete(k)
	}
	return l.Put(k, v, ttl)
}
func (l local) Read(_ context.Context, k string) (string, bool, error) { return l.Get(k) }
func (l local) Range(_ context.Context, start, end string, limit int) ([]storage.Pair, error) {
	return l.Scan(start, end, limit)
}

type service struct {
	db                        backend
	prefix                    string
	seq, total, failed, nanos atomic.Uint64
}
type Item struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

func New(db *storage.DB) http.Handler {
	return handler(local{db})
}

func NewCluster(n *cluster.Node) http.Handler { return handler(n) }

func handler(db backend) http.Handler {
	var seed [8]byte
	rand.Read(seed[:])
	s := &service{db: db, prefix: fmt.Sprintf("%x-", seed)}
	mux := http.NewServeMux()
	if node, ok := db.(*cluster.Node); ok {
		mux.HandleFunc("GET /v1/cluster", node.Status)
	}
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		if db.Health() != nil {
			http.Error(w, "storage unavailable", 503)
			return
		}
		fmt.Fprintln(w, "ok")
	})
	mux.HandleFunc("GET /metrics", s.metrics)
	for _, pattern := range []string{"GET /v1/kv/{key}", "PUT /v1/kv/{key}", "DELETE /v1/kv/{key}", "GET /v1/scan"} {
		mux.HandleFunc(pattern, s.serve)
	}
	return mux
}
func (s *service) metrics(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	for k, v := range s.db.Stats() {
		fmt.Fprintf(w, "rivetkv_%s %d\n", k, v)
	}
	fmt.Fprintf(w, "rivetkv_requests_total %d\nrivetkv_errors_total %d\nrivetkv_request_duration_seconds_total %.9f\n", s.total.Load(), s.failed.Load(), float64(s.nanos.Load())/1e9)
}
func (s *service) serve(w http.ResponseWriter, r *http.Request) {
	start := time.Now()
	id := s.prefix + strconv.FormatUint(s.seq.Add(1), 10)
	w.Header().Set("X-Request-ID", id)
	w.Header().Set("Cache-Control", "no-store")
	requestID := r.Header.Get("Idempotency-Key")
	if requestID == "" {
		requestID = id
	}
	status, data, err := s.handle(w, r, requestID)
	if err != nil {
		if errors.Is(err, storage.ErrInvalid) {
			status = 400
		} else if errors.Is(err, cluster.ErrConflict) {
			status = 409
		} else if errors.Is(err, cluster.ErrUnavailable) {
			status = 503
		} else {
			status = 500
			slog.Error("operation failed", "id", id, "error", err)
		}
	}
	if status >= 400 {
		s.failed.Add(1)
		http.Error(w, http.StatusText(status), status)
	} else {
		w.WriteHeader(status)
		if data != nil {
			if _, err = w.Write(data); err != nil {
				slog.Warn("response write", "id", id, "error", err)
			}
		}
	}
	elapsed := time.Since(start)
	s.nanos.Add(uint64(elapsed))
	s.total.Add(1)
	slog.Info("request", "id", id, "route", r.Pattern, "status", status, "duration_ns", elapsed.Nanoseconds())
}
func key(raw string) (string, error) {
	if len(raw) > b64.EncodedLen(storage.MaxKey) {
		return "", storage.ErrInvalid
	}
	b, err := b64.DecodeString(raw)
	if err != nil || b64.EncodeToString(b) != raw {
		return "", storage.ErrInvalid
	}
	return string(b), nil
}
func (s *service) handle(w http.ResponseWriter, r *http.Request, id string) (int, []byte, error) {
	if len(r.Header.Values("Idempotency-Key")) > 1 || len(id) > 128 {
		return 400, nil, nil
	}
	// URL.Query silently drops malformed parameters, including TTLs.
	q, parseErr := url.ParseQuery(r.URL.RawQuery)
	if parseErr != nil {
		return 400, nil, nil
	}
	for _, values := range q {
		if len(values) != 1 {
			return 400, nil, nil
		}
	}
	if r.URL.Path == "/v1/scan" {
		start, err := key(q.Get("start"))
		if err != nil {
			return 400, nil, nil
		}
		end, err := key(q.Get("end"))
		if err != nil {
			return 400, nil, nil
		}
		limit := 100
		if q.Has("limit") {
			limit, err = strconv.Atoi(q.Get("limit"))
			if err != nil {
				return 400, nil, nil
			}
		}
		pairs, err := s.db.Range(r.Context(), start, end, limit)
		if err != nil {
			return 0, nil, err
		}
		items := make([]Item, len(pairs))
		for i, p := range pairs {
			items[i] = Item{b64.EncodeToString([]byte(p.Key)), b64.EncodeToString([]byte(p.Value))}
		}
		data, err := json.Marshal(items)
		w.Header().Set("Content-Type", "application/json")
		return 200, data, err
	}
	k, err := key(r.PathValue("key"))
	if err != nil {
		return 400, nil, nil
	}
	switch r.Method {
	case http.MethodPut:
		var ttl time.Duration
		if q.Has("ttl") {
			ttl, err = time.ParseDuration(q.Get("ttl"))
			if err != nil || ttl < 0 {
				return 400, nil, nil
			}
		}
		data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, storage.MaxValue))
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			return 413, nil, nil
		}
		if err != nil {
			return 400, nil, nil
		}
		return 204, nil, s.db.Mutate(r.Context(), id, k, string(data), ttl, false)
	case http.MethodDelete:
		return 204, nil, s.db.Mutate(r.Context(), id, k, "", 0, true)
	default:
		v, ok, err := s.db.Read(r.Context(), k)
		if !ok {
			return 404, nil, err
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		return 200, []byte(v), nil
	}
}
