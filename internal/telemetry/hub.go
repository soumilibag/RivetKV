// Package telemetry keeps node-local, bounded diagnostic history.
package telemetry

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"sync"
	"time"
)

type Fields map[string]any
type Event struct {
	Seq      int64     `json:"seq"`
	At       time.Time `json:"at"`
	Node     uint32    `json:"node"`
	Group    *uint32   `json:"group,omitempty"`
	Type     string    `json:"type"`
	Severity string    `json:"severity"`
	Message  string    `json:"message"`
	Fields   Fields    `json:"fields,omitempty"`
}
type Span struct {
	Seq      int     `json:"seq"`
	Stage    string  `json:"stage"`
	Plane    string  `json:"plane"`
	Node     uint32  `json:"node"`
	Group    *uint32 `json:"group,omitempty"`
	Start    int64   `json:"startNs"`
	Duration int64   `json:"durationNs,omitempty"`
	Outcome  string  `json:"outcome"`
	Attrs    Fields  `json:"attrs,omitempty"`
}
type Summary struct {
	ID       string    `json:"requestId"`
	Token    string    `json:"idempotencyKey,omitempty"`
	Method   string    `json:"method"`
	Key      string    `json:"key,omitempty"`
	Started  time.Time `json:"startedAt"`
	Duration int64     `json:"durationNs"`
	Status   int       `json:"httpStatus"`
	Outcome  string    `json:"outcome"`
	Node     uint32    `json:"node"`
	Group    *uint32   `json:"group,omitempty"`
}
type Trace struct {
	Summary
	Events []Span `json:"events"`
}
type traceKey struct{}

func Begin(ctx context.Context, node uint32, id, method, key, token string) context.Context {
	if len(key) > 5462 {
		key = ""
	}
	if len(token) > 128 {
		token = ""
	}
	t := &Trace{Summary: Summary{Node: node, ID: id, Method: method, Key: key, Token: token, Started: time.Now()}}
	return context.WithValue(ctx, traceKey{}, t)
}
func From(ctx context.Context) *Trace { v, _ := ctx.Value(traceKey{}).(*Trace); return v }
func (t *Trace) SetGroup(id uint32) {
	if t != nil {
		t.Group = &id
	}
}
func (t *Trace) Add(plane, stage string, start time.Time, outcome string, attrs Fields) {
	if t == nil {
		return
	}
	s := Span{Seq: len(t.Events) + 1, Plane: plane, Stage: stage, Node: t.Node, Group: t.Group, Outcome: outcome, Attrs: attrs}
	if start.IsZero() {
		start = time.Now()
	} else {
		s.Duration = time.Since(start).Nanoseconds()
	}
	s.Start = start.Sub(t.Started).Nanoseconds()
	t.Events = append(t.Events, s)
}
func (t *Trace) Timed(plane, stage string, start time.Time, err error) {
	outcome := "ok"
	if err != nil {
		outcome = "error"
	}
	t.Add(plane, stage, start, outcome, nil)
}
func (t *Trace) Merge(b []byte, sent time.Time) {
	if t == nil {
		return
	}
	var events []Span
	if json.Unmarshal(b, &events) != nil {
		return
	}
	for _, e := range events {
		e.Start += sent.Sub(t.Started).Nanoseconds()
		e.Seq = len(t.Events) + 1
		t.Events = append(t.Events, e)
	}
}

type Hub struct {
	Node   uint32
	mu     sync.Mutex
	events [1024]Event
	seq    int64
	notify chan struct{}
	traces [512]*Trace
	head   int
}

func New(node uint32) *Hub {
	return &Hub{Node: node, notify: make(chan struct{}), seq: time.Now().UnixMicro()}
}
func (h *Hub) Emit(group *uint32, kind, msg string, fields Fields) {
	if h == nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	h.seq++
	e := Event{h.seq, time.Now().UTC(), h.Node, group, kind, "info", msg, fields}
	h.events[e.Seq%1024] = e
	close(h.notify)
	h.notify = make(chan struct{})
}
func (h *Hub) Finish(t *Trace, status int) {
	t.Status = status
	t.Outcome = "ok"
	if status >= 400 {
		t.Outcome = "error"
	}
	t.Add("client", "client_response", time.Time{}, t.Outcome, Fields{"status": status})
	t.Duration = time.Since(t.Started).Nanoseconds()
	if t.Method == "SCAN" {
		t.Group = nil
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	h.traces[h.head%512] = t
	h.head++
}
func JSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}
func Error(w http.ResponseWriter, status int, msg string) {
	code := map[int]string{400: "invalid_request", 403: "lab_disabled", 404: "not_found", 409: "conflict", 422: "unsupported", 500: "internal", 503: "unavailable"}[status]
	JSON(w, status, Fields{"error": Fields{"code": code, "message": msg}})
}
func (h *Hub) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/admin/capabilities", func(w http.ResponseWriter, r *http.Request) {
		JSON(w, 200, Fields{"schema": "rivetkv.capabilities/v1", "events": true, "eventStream": true, "traces": true})
	})
	mux.HandleFunc("GET /v1/events", h.listEvents)
	mux.HandleFunc("GET /v1/events/stream", h.listEvents)
	mux.HandleFunc("GET /v1/traces", h.listTraces)
	mux.HandleFunc("GET /v1/traces/{id}", h.listTraces)
}
func query(r *http.Request) (url.Values, int, bool) {
	q, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		return nil, 0, false
	}
	for _, v := range q {
		if len(v) != 1 {
			return nil, 0, false
		}
	}
	limit := 100
	if q.Has("limit") {
		limit, err = strconv.Atoi(q.Get("limit"))
	}
	return q, limit, err == nil && limit >= 1 && limit <= 1000
}
func (h *Hub) page(since int64, limit int) ([]Event, int64, chan struct{}) {
	h.mu.Lock()
	defer h.mu.Unlock()
	out := []Event{}
	oldest := h.events[(h.seq+1)%1024].Seq
	if oldest == 0 {
		oldest = h.seq + 1
		for i := h.seq; h.events[i%1024].Seq == i; i-- {
			oldest = i
		}
	}
	for i := max(oldest, since+1); i <= h.seq && len(out) < limit; i++ {
		out = append(out, h.events[i%1024])
	}
	return out, oldest, h.notify
}
func (h *Hub) listEvents(w http.ResponseWriter, r *http.Request) {
	q, limit, ok := query(r)
	raw := q.Get("since")
	stream := r.URL.Path == "/v1/events/stream"
	if stream && r.Header.Get("Last-Event-ID") != "" {
		raw = r.Header.Get("Last-Event-ID")
	}
	if raw == "" {
		raw = "0"
	}
	since, err := strconv.ParseInt(raw, 10, 54)
	if !ok || err != nil || since < 0 {
		Error(w, 400, "invalid cursor or limit")
		return
	}
	if !stream {
		events, oldest, _ := h.page(since, limit)
		if len(events) > 0 {
			since = events[len(events)-1].Seq
		}
		JSON(w, 200, Fields{"events": events, "oldest": oldest, "next": since})
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	rc := http.NewResponseController(w)
	rc.SetWriteDeadline(time.Time{})
	if rc.Flush() != nil {
		return
	}
	tick := time.NewTicker(15 * time.Second)
	defer tick.Stop()
	for {
		events, _, notify := h.page(since, 1024)
		rc.SetWriteDeadline(time.Now().Add(25 * time.Second))
		for _, e := range events {
			b, _ := json.Marshal(e)
			if _, err := fmt.Fprintf(w, "id: %d\nevent: cluster_event\ndata: %s\n\n", e.Seq, b); err != nil {
				return
			}
			since = e.Seq
		}
		if rc.Flush() != nil {
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-notify:
		case <-tick.C:
			if _, err := fmt.Fprint(w, "event: heartbeat\ndata: {}\n\n"); err != nil {
				return
			}
		}
	}
}

func (h *Hub) listTraces(w http.ResponseWriter, r *http.Request) {
	q, limit, ok := query(r)
	method, key, outcome := q.Get("method"), q.Get("key"), q.Get("outcome")
	decoded, err := base64.RawURLEncoding.Strict().DecodeString(key)
	if !ok || err != nil || len(decoded) > 4096 || method != "" && method != "GET" && method != "PUT" && method != "DELETE" && method != "SCAN" || outcome != "" && outcome != "ok" && outcome != "error" {
		Error(w, 400, "invalid trace filter")
		return
	}
	id := r.PathValue("id")
	before := q.Get("before")
	h.mu.Lock()
	items := make([]*Trace, 0, 512)
	for i := 0; i < min(h.head, 512); i++ {
		items = append(items, h.traces[(h.head-1-i)%512])
	}
	h.mu.Unlock()
	results := []Summary{}
	page := Fields{}
	for _, t := range items {
		if id != "" {
			if t.ID == id {
				JSON(w, 200, t)
				return
			}
			continue
		}
		if before != "" {
			if t.ID == before {
				before = ""
			}
			continue
		}
		if key != "" && t.Key != key || method != "" && t.Method != method || outcome != "" && t.Outcome != outcome {
			continue
		}
		if len(results) == limit {
			page["next"] = results[limit-1].ID
			break
		}
		results = append(results, t.Summary)
	}
	if id != "" {
		Error(w, 404, "trace unavailable")
		return
	}
	page["traces"] = results
	JSON(w, 200, page)
}
