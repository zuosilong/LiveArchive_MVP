package main

import (
	"bytes"
	"net/http/httptest"
	"testing"
)

func TestHostAndCSRF(t *testing.T) {
	r := router()
	send := func(method, path, host string, headers map[string]string, body string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
		req.Host = host
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		r.ServeHTTP(w, req)
		return w
	}
	// Reject non-loopback Host (DNS rebinding) and verify clickjacking headers
	w := send("GET", "/api/v1/unknown", "evil.example:8260", nil, "")
	if w.Code != 403 {
		t.Fatalf("expected 403 for evil host, got %d", w.Code)
	}
	if w.Header().Get("X-Frame-Options") != "DENY" || w.Header().Get("Content-Security-Policy") != "frame-ancestors 'none'" || w.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("missing security headers: %v", w.Header())
	}
	// Allow loopback variants
	for _, h := range []string{"127.0.0.1:8260", "localhost:8260", "[::1]:8260", "127.0.0.1"} {
		if got := send("GET", "/api/v1/unknown", h, nil, "").Code; got != 404 {
			t.Fatalf("host %s expected 404 past guard, got %d", h, got)
		}
	}
	// Configurable ALLOWED_HOSTS extension
	t.Setenv("ALLOWED_HOSTS", "archive.local, 192.168.1.10")
	if got := send("GET", "/api/v1/unknown", "archive.local:8260", nil, "").Code; got != 404 {
		t.Fatalf("allowed host expected 404 past guard, got %d", got)
	}
	if got := send("GET", "/api/v1/unknown", "other.local:8260", nil, "").Code; got != 403 {
		t.Fatalf("unlisted host expected 403, got %d", got)
	}
	// Reject cross-site and same-site (e.g. another local port) writes
	if got := send("POST", "/api/v1/boards/2026/create", "127.0.0.1:8260", map[string]string{
		"Sec-Fetch-Site": "same-site",
		"Content-Type":   "application/json",
	}, `{}`).Code; got != 403 {
		t.Fatalf("same-site POST expected 403, got %d", got)
	}
	if got := send("GET", "/api/v1/unknown", "127.0.0.1:8260", map[string]string{
		"Sec-Fetch-Site": "cross-site",
	}, "").Code; got != 403 {
		t.Fatalf("cross-site GET expected 403, got %d", got)
	}
	// Reject mismatched Origin port on same host (cross-port CSRF) and null Origin
	for _, origin := range []string{"http://127.0.0.1:9999", "http://evil.example", "null"} {
		if got := send("POST", "/api/v1/boards/2026/create", "127.0.0.1:8260", map[string]string{
			"Origin":       origin,
			"Content-Type": "application/json",
		}, `{}`).Code; got != 403 {
			t.Fatalf("origin %s expected 403, got %d", origin, got)
		}
	}
	// Reject non-JSON Content-Type on JSON write endpoints and non-multipart on /assets
	if got := send("POST", "/api/v1/boards/2026/create", "127.0.0.1:8260", map[string]string{
		"Sec-Fetch-Site": "same-origin",
		"Origin":         "http://127.0.0.1:8260",
		"Content-Type":   "text/plain;charset=UTF-8",
	}, `{}`).Code; got != 415 {
		t.Fatalf("text/plain POST expected 415, got %d", got)
	}
	if got := send("POST", "/api/v1/assets", "127.0.0.1:8260", map[string]string{
		"Sec-Fetch-Site": "same-origin",
		"Origin":         "http://127.0.0.1:8260",
		"Content-Type":   "text/plain",
	}, "").Code; got != 415 {
		t.Fatalf("non-multipart /assets expected 415, got %d", got)
	}
	// Allow valid same-origin JSON request (hits validation 400, not 403/415)
	if got := send("POST", "/api/v1/imports/eventernote/preview", "127.0.0.1:8260", map[string]string{
		"Sec-Fetch-Site": "same-origin",
		"Origin":         "http://127.0.0.1:8260",
		"Content-Type":   "application/json; charset=utf-8",
	}, `{"Year":0}`).Code; got != 400 {
		t.Fatalf("valid same-origin JSON POST expected 400 validation, got %d", got)
	}
}
