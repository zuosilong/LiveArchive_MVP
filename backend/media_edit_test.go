package main

import (
	"bytes"
	"encoding/json"
	"github.com/google/uuid"
	"image"
	"image/color"
	"image/png"
	"mime/multipart"
	"net/http/httptest"
	"net/textproto"
	"os"
	"strings"
	"testing"
)

func TestMediaEditAsset(t *testing.T) {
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
	p := "boards/2026"
	call(p+"/import", Action{Rows: []Row{{Title: "A", Event_date: "2026-01-01"}}}, 200)
	var seed struct{ Sessions []struct{ ID string } }
	check(json.Unmarshal([]byte(call(p, nil, 200)), &seed))
	if len(seed.Sessions) != 1 {
		t.Fatalf("expected 1 session, got %+v", seed)
	}
	sid := seed.Sessions[0].ID
	// Regression: setlist_image update should allow notes-only edit without Asset and persist new Asset ID
	uploadPNG := func(c color.RGBA) string {
		img := image.NewRGBA(image.Rect(0, 0, 2, 2))
		img.Set(0, 0, c)
		var pngBuf bytes.Buffer
		check(png.Encode(&pngBuf, img))
		var body bytes.Buffer
		mw := multipart.NewWriter(&body)
		h := make(textproto.MIMEHeader)
		h.Set("Content-Disposition", `form-data; name="file"; filename="setlist.png"`)
		h.Set("Content-Type", "image/png")
		part, err := mw.CreatePart(h)
		check(err)
		_, err = part.Write(pngBuf.Bytes())
		check(err)
		mw.Close()
		w := httptest.NewRecorder()
		req := httptest.NewRequest("POST", "/api/v1/assets", &body)
		req.Host = "127.0.0.1:8080"
		req.Header.Set("Content-Type", mw.FormDataContentType())
		r.ServeHTTP(w, req)
		if w.Code != 201 {
			t.Fatalf("upload png got %d %s", w.Code, w.Body.String())
		}
		var up struct{ ID string }
		check(json.Unmarshal(w.Body.Bytes(), &up))
		return up.ID
	}
	a1, a2 := uploadPNG(color.RGBA{255, 0, 0, 255}), uploadPNG(color.RGBA{0, 255, 0, 255})
	call(p+"/media", Action{Revision: 1, SessionID: sid, Kind: "setlist_image"}, 400)
	call(p+"/media", Action{Revision: 1, SessionID: sid, Kind: "setlist_image", Asset: a1, Row: Row{Notes: "v1"}}, 200)
	var mSnap struct {
		Media []struct {
			ID       string
			Asset_id string
			Notes    string
		}
	}
	check(json.Unmarshal([]byte(call(p, nil, 200)), &mSnap))
	if len(mSnap.Media) != 1 || mSnap.Media[0].Asset_id != a1 {
		t.Fatalf("expected 1 setlist_image with a1, got %+v", mSnap.Media)
	}
	mid := mSnap.Media[0].ID
	// Notes-only update without Asset must succeed and keep a1
	call(p+"/media", Action{Revision: 2, ID: mid, SessionID: sid, Kind: "setlist_image", Row: Row{Notes: "v2"}}, 200)
	mSnap.Media = nil
	check(json.Unmarshal([]byte(call(p, nil, 200)), &mSnap))
	if len(mSnap.Media) != 1 || mSnap.Media[0].Asset_id != a1 || mSnap.Media[0].Notes != "v2" {
		t.Fatalf("notes-only update changed asset or lost notes: %+v", mSnap.Media)
	}
	// Replacing Asset must update asset_id to a2
	call(p+"/media", Action{Revision: 3, ID: mid, SessionID: sid, Kind: "setlist_image", Asset: a2, Row: Row{Notes: "v3"}}, 200)
	mSnap.Media = nil
	check(json.Unmarshal([]byte(call(p, nil, 200)), &mSnap))
	if len(mSnap.Media) != 1 || mSnap.Media[0].Asset_id != a2 || mSnap.Media[0].Notes != "v3" {
		t.Fatalf("asset replacement did not persist a2: %+v", mSnap.Media)
	}
	// Updating non-existent media ID must fail instead of silent 200
	call(p+"/media", Action{Revision: 4, ID: uuid.NewString(), SessionID: sid, Kind: "setlist_image", Row: Row{Notes: "ghost"}}, 400)
}
