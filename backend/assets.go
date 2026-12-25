package main

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	_ "golang.org/x/image/webp"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"mime"
	"net/http"

	"path/filepath"
	"strconv"
	"strings"
)

func limit() int64 {
	n, _ := strconv.Atoi(env("IMAGE_MB", "20"))
	if n <= 0 || n > 128 {
		n = 20
	}
	return int64(n) << 20
}
func resolveImageMIME(data []byte, header string) string {
	trimmed := strings.TrimSpace(header)
	if trimmed == "" {
		return http.DetectContentType(data)
	}
	mt, _, err := mime.ParseMediaType(trimmed)
	if err != nil {
		return trimmed
	}
	if mt == "application/octet-stream" || mt == "binary/octet-stream" {
		return http.DetectContentType(data)
	}
	return mt
}
func inspect(data []byte, contentType string) string {
	require(int64(len(data)) <= limit() && http.DetectContentType(data) == contentType, "图片大小或类型不符")
	cfg, kind, e := image.DecodeConfig(bytes.NewReader(data))
	require(e == nil && "image/"+kind == contentType && cfg.Width > 0 && cfg.Height > 0 && int64(cfg.Width)*int64(cfg.Height) <= 40000000, "仅支持有效的 JPEG、PNG、GIF、WebP 图片，最多 4000 万像素")
	_, _, e = image.Decode(bytes.NewReader(data))
	require(e == nil, "图片已损坏")
	return fmt.Sprintf("%x", sha256.Sum256(data))
}
func path(k string) string {
	u, e := uuid.Parse(k)
	require(e == nil && u.String() == k, "文件名无效")
	return filepath.Join(dir, k)
}
func assets(g *gin.RouterGroup) {
	g.POST("/assets", func(c *gin.Context) {
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit()+(1<<20))
		f, h, e := c.Request.FormFile("file")
		require(e == nil, "图片缺失或过大")
		defer f.Close()
		data, e := io.ReadAll(io.LimitReader(f, limit()+1))
		check(e)
		contentType := resolveImageMIME(data, h.Header.Get("Content-Type"))
		hash := inspect(data, contentType)
		key := uuid.NewString()
		var id string
		atomic(func(t tx) {
			t.write(key, data)
			id = t.one("insert into media_assets(storage_key,mime_type,size,sha256,original_name) values(?,?,?,?,?) returning id", key, contentType, len(data), hash, filepath.Base(h.Filename))
		})
		c.JSON(201, gin.H{"id": id})
	})
	g.GET("/assets/:id", func(c *gin.Context) {
		var a struct{ StorageKey, MimeType string }
		if db.Raw("select storage_key,mime_type from media_assets where id=?", c.Param("id")).Scan(&a).RowsAffected != 1 {
			panic(problem{404, "图片不存在"})
		}
		c.Header("Content-Security-Policy", "default-src 'none'")
		c.Header("Content-Type", a.MimeType)
		c.File(path(a.StorageKey))
	})
}
func (t tx) clean() {
	var keys []string
	check(t.Raw("delete from media_assets m where created_at<now()-interval '24 hours' and not exists(select from live_sessions where original_poster=m.id) and not exists(select from live_events where poster_asset_id=m.id) and not exists(select from tier_entries where custom_poster_asset_id=m.id) and not exists(select from session_media where asset_id=m.id) returning storage_key").Scan(&keys).Error)
	if len(keys) > 0 {
		t.files.obsolete = keys
	}
}
