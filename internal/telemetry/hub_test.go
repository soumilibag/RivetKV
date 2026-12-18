package telemetry

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHistory(t *testing.T) {
	h := New(2)
	mux := http.NewServeMux()
	h.Register(mux)
	for i := range 1100 {
		h.Emit(nil, "node.started", "message", nil)
		ctx := Begin(context.Background(), 2, fmt.Sprint(i), "GET", "YQ", "")
		h.Finish(From(ctx), 200)
	}
	events, old, _ := h.page(0, 1024)
	if len(events) != 1024 || old != events[0].Seq {
		t.Fatal(old)
	}
	for _, tc := range []struct {
		path     string
		code     int
		contains string
	}{
		{"/v1/traces?limit=1&method=GET&key=YQ", 200, `"next":"1099"`},
		{"/v1/traces?limit=1&before=1099", 200, `"requestId":"1098"`},
		{"/v1/traces/0", 404, "not_found"}, {"/v1/traces/1099", 200, "client_response"},
		{"/v1/events?limit=1001", 400, "invalid_request"}, {"/v1/events?limit=1", 200, fmt.Sprint(old)},
	} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("GET", tc.path, nil))
		if w.Code != tc.code || !json.Valid(w.Body.Bytes()) || !strings.Contains(w.Body.String(), tc.contains) {
			t.Fatal(tc.path, w.Body.String())
		}
	}
	srv := httptest.NewServer(mux)
	defer srv.Close()
	req, _ := http.NewRequest("GET", srv.URL+"/v1/events/stream", nil)
	req.Header.Set("Last-Event-ID", fmt.Sprint(old))
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	line, err := bufio.NewReader(res.Body).ReadString('\n')
	if err != nil || line != fmt.Sprintf("id: %d\n", old+1) {
		t.Fatal(line, err)
	}
}
