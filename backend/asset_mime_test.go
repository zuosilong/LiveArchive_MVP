package main

import (
	"bytes"
	"encoding/json"
	"fmt"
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

func samplePNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 2, 2))
	img.Set(0, 0, color.RGBA{255, 0, 0, 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}
func TestImageMIMEFallback(t *testing.T) {
	raw := samplePNG(t)
	for _, hdr := range []string{"image/png", "IMAGE/PNG", "image/png; charset=binary", "application/octet-stream", "binary/octet-stream", "application/octet-stream; charset=binary", ""} {
		got := resolveImageMIME(raw, hdr)
		if got != "image/png" {
			t.Fatalf("header %q resolved to %q, want image/png", hdr, got)
		}
		if inspect(raw, got) == "" {
			t.Fatalf("inspect failed for %q", hdr)
		}
	}
	for _, tc := range []struct {
		name string
		data []byte
		hdr  string
	}{
		{"svg as octet-stream", []byte("<svg/>"), "application/octet-stream"},
		{"png as jpeg", raw, "image/jpeg"},
		{"png as html", raw, "text/html"},
		{"malformed header", raw, "image/png; bad="},
	} {
		func() {
			defer func() {
				if recover() == nil {
					t.Fatalf("%s: expected rejection", tc.name)
				}
			}()
			inspect(tc.data, resolveImageMIME(tc.data, tc.hdr))
		}()
	}
}
func TestAssetUploadMIME(t *testing.T) {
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
	// Regression: POST /assets with application/octet-stream and parameterized Content-Type
	rawPNG := samplePNG(t)
	for _, partCT := range []string{"application/octet-stream", "image/png; charset=binary"} {
		var body bytes.Buffer
		mw := multipart.NewWriter(&body)
		h := make(textproto.MIMEHeader)
		h.Set("Content-Disposition", `form-data; name="file"; filename="poster.png"`)
		h.Set("Content-Type", partCT)
		part, err := mw.CreatePart(h)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := part.Write(rawPNG); err != nil {
			t.Fatal(err)
		}
		mw.Close()
		w := httptest.NewRecorder()
		req := httptest.NewRequest("POST", "/api/v1/assets", &body)
		req.Host = "127.0.0.1:8080"
		req.Header.Set("Content-Type", mw.FormDataContentType())
		r.ServeHTTP(w, req)
		if w.Code != 201 {
			t.Fatalf("upload %q expected 201, got %d %s", partCT, w.Code, w.Body.String())
		}
		var up struct{ ID string }
		check(json.Unmarshal(w.Body.Bytes(), &up))
		gw := httptest.NewRecorder()
		get := httptest.NewRequest("GET", fmt.Sprintf("/api/v1/assets/%s", up.ID), nil)
		get.Host = "127.0.0.1:8080"
		r.ServeHTTP(gw, get)
		if gw.Code != 200 || gw.Header().Get("Content-Type") != "image/png" {
			t.Fatalf("get asset %q got %d ct=%q", partCT, gw.Code, gw.Header().Get("Content-Type"))
		}
	}
}
