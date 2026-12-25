package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func makePNG(t *testing.T, r, g, b uint8) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 1, 1))
	img.Set(0, 0, color.RGBA{R: r, G: g, B: b, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func uploadRequest(t *testing.T, data []byte, name string) *http.Request {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	h := make(textproto.MIMEHeader)
	h.Set("Content-Disposition", `form-data; name="file"; filename="`+name+`"`)
	h.Set("Content-Type", "image/png")
	pw, err := mw.CreatePart(h)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pw.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := mw.Close(); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest("POST", "/api/v1/assets", &body)
	req.Host = "127.0.0.1:8080"
	req.Header.Set("Content-Type", mw.FormDataContentType())
	return req
}

// With every slot taken, run must block; it must finish once one slot is freed.
func checkWaitsForDecodeSlot(t *testing.T, run func()) {
	t.Helper()
	for i := 0; i < cap(decodeSem); i++ {
		decodeSem <- struct{}{}
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		run()
	}()
	early := false
	select {
	case <-done:
		early = true
	case <-time.After(200 * time.Millisecond):
	}
	<-decodeSem
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("did not finish after a decode slot was freed")
	}
	for i := 1; i < cap(decodeSem); i++ {
		<-decodeSem
	}
	if early {
		t.Fatal("ran without waiting for a decode slot")
	}
	if n := len(decodeSem); n != 0 {
		t.Fatalf("leaked %d decode slots", n)
	}
}

func TestDecodeConcurrencyLimit(t *testing.T) {
	validPNG := makePNG(t, 10, 20, 30)
	// Drop the end of the file so DecodeConfig succeeds while the full decode fails.
	corruptPNG := validPNG[:len(validPNG)-12]

	t.Run("upload", func(t *testing.T) {
		r := router()
		req := uploadRequest(t, corruptPNG, "corrupt.png")
		w := httptest.NewRecorder()
		checkWaitsForDecodeSlot(t, func() { r.ServeHTTP(w, req) })
		if w.Code != 400 || !strings.Contains(w.Body.String(), "图片已损坏") {
			t.Fatalf("expected corrupt image rejection, got %d %s", w.Code, w.Body.String())
		}
	})

	t.Run("poster", func(t *testing.T) {
		srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "image/png")
			w.Write(validPNG)
		}))
		defer srv.Close()
		orig := safeTransport
		defer func() { safeTransport = orig }()
		safeTransport = &http.Transport{
			TLSClientConfig: &tls.Config{InsecureSkipVerify: true},
			DialContext: func(ctx context.Context, network, _ string) (net.Conn, error) {
				return (&net.Dialer{}).DialContext(ctx, network, srv.Listener.Addr().String())
			},
		}
		var hash string
		checkWaitsForDecodeSlot(t, func() {
			_, _, hash = posterData(context.Background(), "https://eventernote.s3.amazonaws.com/images/events/1.jpg", "1")
		})
		if hash != inspect(validPNG, "image/png") {
			t.Fatalf("unexpected poster hash %q", hash)
		}
	})
}

func TestBackupExcludesOrphanAssets(t *testing.T) {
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
		if s, ok := a.(string); ok {
			body = s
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
	upload := func(data []byte, name string) string {
		t.Helper()
		w := httptest.NewRecorder()
		r.ServeHTTP(w, uploadRequest(t, data, name))
		if w.Code != 201 {
			t.Fatalf("upload %s: %d %s", name, w.Code, w.Body.String())
		}
		var resp struct{ ID string }
		check(json.Unmarshal(w.Body.Bytes(), &resp))
		return resp.ID
	}

	// Upload 4 referenced assets (covering all 4 FK columns) + 1 fresh orphan upload.
	eventPosterID := upload(makePNG(t, 1, 0, 0), "event.png")
	mediaAssetID := upload(makePNG(t, 0, 1, 0), "setlist.png")
	customPosterID := upload(makePNG(t, 0, 0, 1), "custom.png")
	origPosterID := upload(makePNG(t, 1, 1, 0), "orig.png")
	uploadedOrphanID := upload(makePNG(t, 1, 0, 1), "orphan.png")

	var created struct {
		Session string `json:"session"`
	}
	check(json.Unmarshal([]byte(call("boards/2026/create", Action{
		Revision: 0,
		Row: Row{
			Title:      "Backup Live",
			Event_date: "2026-06-01",
			Poster:     eventPosterID,
		},
	}, 200)), &created))

	call("boards/2026/media", Action{
		Revision:  1,
		SessionID: created.Session,
		Kind:      "setlist_image",
		Asset:     mediaAssetID,
	}, 200)

	if err := db.Exec("update tier_entries set custom_poster_asset_id=? where id=(select entry_id from tier_entry_sessions where session_id=?)", customPosterID, created.Session).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("update live_sessions set original_poster=? where id=?", origPosterID, created.Session).Error; err != nil {
		t.Fatal(err)
	}

	// Insert a second unreferenced orphan exceeding the 180 MiB backup cap and with no file on disk.
	var oversizedOrphanID string
	if err := db.Raw(
		"insert into media_assets(storage_key,mime_type,size,sha256,original_name) values(?,?,?,?,?) returning id",
		uuid.NewString(), "image/png", 190<<20, strings.Repeat("a", 64), "huge-orphan.png",
	).Row().Scan(&oversizedOrphanID); err != nil {
		t.Fatal(err)
	}

	// GET /backup must succeed, export only the 4 referenced assets, and ignore both orphans.
	rawBackup := call("backup", nil, 200)
	var arch archive
	check(json.Unmarshal([]byte(rawBackup), &arch))
	var exported []fileInfo
	check(json.Unmarshal(arch.Data["media_assets"], &exported))
	if len(exported) != 4 || len(arch.Files) != 4 {
		t.Fatalf("expected 4 referenced assets in backup, got rows=%d files=%d", len(exported), len(arch.Files))
	}
	gotIDs := map[string]bool{}
	for _, f := range exported {
		gotIDs[f.ID] = true
		if _, ok := arch.Files[f.ID]; !ok {
			t.Fatalf("missing file bytes for referenced asset %s", f.ID)
		}
	}
	for _, wantID := range []string{eventPosterID, mediaAssetID, customPosterID, origPosterID} {
		if !gotIDs[wantID] {
			t.Fatalf("expected referenced asset %s in backup", wantID)
		}
	}
	for _, orphanID := range []string{uploadedOrphanID, oversizedOrphanID} {
		if gotIDs[orphanID] {
			t.Fatalf("orphan asset %s must not be exported in backup", orphanID)
		}
	}

	// Preview and confirm restore must succeed with all 4 referenced assets intact.
	var meta struct {
		Digest string `json:"digest"`
		Images int    `json:"images"`
	}
	check(json.Unmarshal([]byte(call("backup", rawBackup, 200)), &meta))
	if meta.Images != 4 {
		t.Fatalf("expected backup preview images=4, got %d", meta.Images)
	}
	call("backup?confirm="+meta.Digest, rawBackup, 200)

	for _, id := range []string{eventPosterID, mediaAssetID, customPosterID, origPosterID} {
		call("assets/"+id, nil, 200)
	}
	for _, orphanID := range []string{uploadedOrphanID, oversizedOrphanID} {
		call("assets/"+orphanID, nil, 404)
	}
}
