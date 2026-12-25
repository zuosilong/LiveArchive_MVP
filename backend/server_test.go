package main

import (
	"context"
	"github.com/google/uuid"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"
)

func TestDBPoolLimits(t *testing.T) {
	dsn := os.Getenv("TEST_DB")
	if dsn == "" {
		t.Skip("set TEST_DB to use a test database")
	}
	t.Setenv("DATABASE_URL", dsn)
	dir = t.TempDir()
	initDB()
	schemaID := "test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	db.Exec("create schema " + schemaID)
	defer db.Exec("drop schema " + schemaID + " cascade")
	t.Setenv("DATABASE_URL", dsn+" search_path="+schemaID)
	initDB()
	pool, err := db.DB()
	if err != nil || pool.Stats().MaxOpenConnections != 20 {
		t.Fatalf("expected MaxOpenConnections=20, err=%v", err)
	}
}
func TestGracefulShutdown(t *testing.T) {
	started := make(chan struct{})
	release := make(chan struct{})
	mux := http.NewServeMux()
	mux.HandleFunc("/slow", func(w http.ResponseWriter, _ *http.Request) {
		close(started)
		<-release
		_, _ = w.Write([]byte("ok"))
	})
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv := newServer(ln.Addr().String(), mux)
	if srv.WriteTimeout != 2*time.Minute || srv.ReadTimeout != 2*time.Minute || srv.ReadHeaderTimeout != 10*time.Second || srv.IdleTimeout != 90*time.Second {
		t.Fatalf("unexpected server timeouts: %+v", srv)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- serve(ctx, srv, ln) }()

	reqDone := make(chan error, 1)
	go func() {
		resp, err := http.Get("http://" + ln.Addr().String() + "/slow")
		if err != nil {
			reqDone <- err
			return
		}
		defer resp.Body.Close()
		b, err := io.ReadAll(resp.Body)
		if err != nil || resp.StatusCode != 200 || string(b) != "ok" {
			reqDone <- io.ErrUnexpectedEOF
			return
		}
		reqDone <- nil
	}()

	<-started
	cancel()
	time.Sleep(30 * time.Millisecond)
	close(release)
	if err := <-reqDone; err != nil {
		t.Fatalf("in-flight request failed during shutdown: %v", err)
	}
	if err := <-done; err != nil {
		t.Fatalf("serve returned error on graceful shutdown: %v", err)
	}
}
