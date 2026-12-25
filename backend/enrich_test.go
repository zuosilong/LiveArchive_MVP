package main

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func testPNGBytes(t *testing.T) ([]byte, string) {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 1, 1))
	img.Set(0, 0, color.RGBA{R: 12, G: 34, B: 56, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	data := buf.Bytes()
	return data, inspect(data, "image/png")
}

func TestEnrichBumpRevision(t *testing.T) {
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

	r := router()
	call := func(op string, a any, code int) string {
		t.Helper()
		method := "POST"
		body := encoded(a)
		if a == nil {
			method = "GET"
		}
		w := httptest.NewRecorder()
		req := httptest.NewRequest(method, "/api/v1/"+op, bytes.NewBufferString(body))
		req.Host = "127.0.0.1:8080"
		req.Header.Set("Content-Type", "application/json")
		r.ServeHTTP(w, req)
		if w.Code != code {
			t.Fatalf("%s %d %s", op, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	readBoard := func(year string) (rev int, events []struct {
		ID            string `json:"id"`
		PosterAssetID string `json:"poster_asset_id"`
	}, sessions []struct {
		ID       string `json:"id"`
		EventID  string `json:"event_id"`
		City     string `json:"city"`
		Country  string `json:"country"`
		Venue    string `json:"venue"`
		DayLabel string `json:"day_label"`
	}) {
		t.Helper()
		var snap struct {
			Board struct {
				Revision int `json:"revision"`
			} `json:"board"`
			Events []struct {
				ID            string `json:"id"`
				PosterAssetID string `json:"poster_asset_id"`
			} `json:"events"`
			Sessions []struct {
				ID       string `json:"id"`
				EventID  string `json:"event_id"`
				City     string `json:"city"`
				Country  string `json:"country"`
				Venue    string `json:"venue"`
				DayLabel string `json:"day_label"`
			} `json:"sessions"`
		}
		check(json.Unmarshal([]byte(call("boards/"+year, nil, 200)), &snap))
		return snap.Board.Revision, snap.Events, snap.Sessions
	}

	// 1. Session-field enrich bumps revision and rejects stale concurrent edits with 409.
	call("boards/2026/create", Action{
		Revision: 0,
		Row: Row{
			Title:           "Tour Live Day.1",
			Event_date:      "2026-05-01",
			Source_url:      "https://www.eventernote.com/events/900001",
			Source_event_id: "900001",
		},
	}, 200)
	rev2026, events2026, sessions2026 := readBoard("2026")
	if rev2026 != 1 || len(events2026) != 1 || len(sessions2026) != 1 {
		t.Fatalf("unexpected initial 2026 board state: rev=%d events=%v sessions=%v", rev2026, events2026, sessions2026)
	}
	eventID := events2026[0].ID
	sid2026 := sessions2026[0].ID

	if applyEnrich(sid2026, "900001", "Tour Live Day.1", location{City: "大阪", Country: "日本"}, "Zepp Osaka Bayside", nil, "", "") {
		t.Fatal("expected posterUpdated=false without image")
	}
	rev2026, _, sessions2026 = readBoard("2026")
	if rev2026 != 2 {
		t.Fatalf("expected 2026 revision to bump to 2 after session enrich, got %d", rev2026)
	}
	if sessions2026[0].City != "大阪" || sessions2026[0].Country != "日本" || sessions2026[0].Venue != "Zepp Osaka Bayside" || sessions2026[0].DayLabel != "Day 1" {
		t.Fatalf("unexpected enriched session: %+v", sessions2026[0])
	}
	// Stale edit using pre-enrich revision=1 must be rejected with 409 instead of overwriting.
	call("boards/2026/edit", Action{
		Revision:  1,
		SessionID: sid2026,
		Row: Row{
			Title:           "Tour Live Day.1",
			Event_date:      "2026-05-01",
			Source_url:      "https://www.eventernote.com/events/900001",
			Source_event_id: "900001",
		},
	}, 409)

	// 2. No-op enrich when fields are already populated must not spuriously bump revision.
	if applyEnrich(sid2026, "900001", "Tour Live Day.1", location{City: "東京", Country: "日本"}, "Other Venue", nil, "", "") {
		t.Fatal("expected posterUpdated=false on no-op enrich")
	}
	rev2026, _, sessions2026 = readBoard("2026")
	if rev2026 != 2 {
		t.Fatalf("expected 2026 revision to stay 2 after no-op enrich, got %d", rev2026)
	}
	if sessions2026[0].City != "大阪" || sessions2026[0].Venue != "Zepp Osaka Bayside" {
		t.Fatalf("existing session fields should not be overwritten: %+v", sessions2026[0])
	}

	// 3. Multi-year event: poster enrich (+ session enrich in same tx) bumps every linked board once.
	call("boards/2027/create", Action{
		Revision: 0,
		Row: Row{
			EventID:         eventID,
			Title:           "Tour Live Day.2",
			Event_date:      "2027-01-10",
			Source_url:      "https://www.eventernote.com/events/900002",
			Source_event_id: "900002",
		},
	}, 200)
	rev2027, events2027, sessions2027 := readBoard("2027")
	if rev2027 != 1 || len(sessions2027) != 1 {
		t.Fatalf("unexpected initial 2027 board state: rev=%d sessions=%v", rev2027, sessions2027)
	}
	sid2027 := sessions2027[0].ID

	pngBytes, pngHash := testPNGBytes(t)
	if !applyEnrich(sid2027, "900002", "Tour Live Day.2", location{City: "東京", Country: "日本"}, "", pngBytes, "image/png", pngHash) {
		t.Fatal("expected posterUpdated=true")
	}
	rev2026, events2026, _ = readBoard("2026")
	rev2027, events2027, sessions2027 = readBoard("2027")
	if rev2026 != 3 || rev2027 != 2 {
		t.Fatalf("expected multi-year poster enrich to bump 2026->3 and 2027->2 once each, got 2026=%d 2027=%d", rev2026, rev2027)
	}
	if events2026[0].PosterAssetID == "" || events2026[0].PosterAssetID != events2027[0].PosterAssetID {
		t.Fatalf("expected shared poster asset across boards, got 2026=%q 2027=%q", events2026[0].PosterAssetID, events2027[0].PosterAssetID)
	}
	// Stale edit on 2026 board (old rev=2) must also be rejected with 409 because its shared event poster changed.
	call("boards/2026/edit", Action{
		Revision:  2,
		SessionID: sid2026,
		Row: Row{
			Title:           "Tour Live Day.1",
			Event_date:      "2026-05-01",
			Source_url:      "https://www.eventernote.com/events/900001",
			Source_event_id: "900001",
		},
	}, 409)

	// 4. Session-only enrich on 2027 bumps only 2027 board, leaving 2026 board untouched.
	if applyEnrich(sid2027, "900002", "Tour Live Day.2", location{}, "Budokan", pngBytes, "image/png", pngHash) {
		t.Fatal("expected posterUpdated=false when poster already exists")
	}
	rev2026, _, _ = readBoard("2026")
	rev2027, _, sessions2027 = readBoard("2027")
	if rev2026 != 3 || rev2027 != 3 || sessions2027[0].Venue != "Budokan" {
		t.Fatalf("expected only 2027 revision to bump (2026=3, 2027=3, venue=Budokan), got 2026=%d 2027=%d session=%+v", rev2026, rev2027, sessions2027[0])
	}
}
