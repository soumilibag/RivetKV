package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRetry(t *testing.T) {
	ids := make(chan string, 2)
	endpoint := func(code int) *httptest.Server {
		return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			b, err := io.ReadAll(r.Body)
			if err != nil || string(b) != "body" {
				t.Error("request body", err)
			}
			ids <- r.Header.Get("Idempotency-Key")
			w.WriteHeader(code)
		}))
	}
	first := endpoint(503)
	defer first.Close()
	second := endpoint(204)
	defer second.Close()
	res, err := send(first.URL+","+second.URL, "PUT", "/v1/kv/YQ", "body")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != 204 || len(ids) != 2 {
		t.Fatal("second endpoint not reached")
	}
	if id := <-ids; id == "" || id != <-ids {
		t.Fatal("request ID changed")
	}
}
