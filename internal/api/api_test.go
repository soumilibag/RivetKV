package api

import (
	"net/http/httptest"
	"rangecairn/internal/storage"
	"strings"
	"testing"
)

func TestInvalidQuery(t *testing.T) {
	db, err := storage.Open(storage.DefaultConfig(t.TempDir()))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	h := New(db)
	for _, path := range []string{"/v1/kv/YQ?ttl=%zz", "/v1/kv/YQ?ttl=0&ttl=1s", "/v1/scan?start=%zz", "/v1/scan?limit=3&limit=2"} {
		method := "PUT"
		if strings.HasPrefix(path, "/v1/scan") {
			method = "GET"
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(method, path, nil))
		if w.Code != 400 {
			t.Errorf("%s returned %d", path, w.Code)
		}
	}
	if _, ok, err := db.Get("a"); err != nil || ok {
		t.Fatal("unexpected mutation", err)
	}
}

func TestHTTP(t *testing.T) {
	db, err := storage.Open(storage.DefaultConfig(t.TempDir()))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	h := New(db)
	last := ""
	for _, tc := range []struct {
		method, path, body string
		code               int
		want               string
	}{
		{"GET", "/health", "", 200, "ok"},
		{"PUT", "/v1/kv/_w?ttl=1h", "\x00\xff", 204, ""},
		{"GET", "/v1/kv/_w", "", 200, "\x00\xff"},
		{"GET", "/v1/scan?start=_w&limit=1", "", 200, `[{"key":"_w","value":"AP8"}]`},
		{"PUT", "/v1/kv/_w?ttl=-1s", "", 400, ""},
		{"PUT", "/v1/kv/_w", strings.Repeat("a", storage.MaxValue+1), 413, ""},
		{"DELETE", "/v1/kv/_w", "", 204, ""},
		{"GET", "/v1/kv/_w", "", 404, ""},
		{"GET", "/metrics", "", 200, "rangecairn_requests_total 7"},
	} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body)))
		if w.Code != tc.code || !strings.Contains(w.Body.String(), tc.want) {
			t.Fatal(tc.path, w.Code, w.Body.String())
		}
		if strings.HasPrefix(tc.path, "/v1/") {
			id := w.Header().Get("X-Request-ID")
			if id == "" || id == last {
				t.Fatal(id)
			}
			last = id
		}
	}
}
