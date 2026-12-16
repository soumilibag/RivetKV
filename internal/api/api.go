package api

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"rangecairn/internal/storage"
	"strconv"
	"sync/atomic"
	"time"
)

var b64 = base64.RawURLEncoding.Strict()

type service struct {
	db                        *storage.DB
	prefix                    string
	seq, total, failed, nanos atomic.Uint64
}
type Item struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

func New(db *storage.DB) http.Handler {
	var seed [8]byte
	rand.Read(seed[:])
	s := &service{db: db, prefix: fmt.Sprintf("%x-", seed)}
	mux := http.NewServeMux()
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
		fmt.Fprintf(w, "rangecairn_%s %d\n", k, v)
	}
	fmt.Fprintf(w, "rangecairn_requests_total %d\nrangecairn_errors_total %d\nrangecairn_request_duration_seconds_total %.9f\n", s.total.Load(), s.failed.Load(), float64(s.nanos.Load())/1e9)
}
func (s *service) serve(w http.ResponseWriter, r *http.Request) {
	start := time.Now()
	id := s.prefix + strconv.FormatUint(s.seq.Add(1), 10)
	w.Header().Set("X-Request-ID", id)
	w.Header().Set("Cache-Control", "no-store")
	status, data, err := s.handle(w, r)
	if err != nil {
		if errors.Is(err, storage.ErrInvalid) {
			status = 400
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
func (s *service) handle(w http.ResponseWriter, r *http.Request) (int, []byte, error) {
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
		pairs, err := s.db.Scan(start, end, limit)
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
		return 204, nil, s.db.Put(k, string(data), ttl)
	case http.MethodDelete:
		return 204, nil, s.db.Delete(k)
	default:
		v, ok, err := s.db.Get(k)
		if !ok {
			return 404, nil, err
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		return 200, []byte(v), nil
	}
}
