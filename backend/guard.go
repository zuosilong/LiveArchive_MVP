package main

import (
	"github.com/gin-gonic/gin"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
)

func parseHostPort(raw string) (string, string, bool) {
	if raw == "" || strings.ContainsAny(raw, " \t\r\n/@\\") {
		return "", "", false
	}
	if strings.HasPrefix(raw, "[") {
		if strings.HasSuffix(raw, "]") {
			h := strings.ToLower(raw[1 : len(raw)-1])
			return h, "", h != ""
		}
		h, p, err := net.SplitHostPort(raw)
		if err != nil || h == "" {
			return "", "", false
		}
		n, err := strconv.Atoi(p)
		if err != nil || n < 1 || n > 65535 {
			return "", "", false
		}
		return strings.ToLower(h), p, true
	}
	if strings.Contains(raw, ":") {
		h, p, err := net.SplitHostPort(raw)
		if err != nil || h == "" {
			return "", "", false
		}
		n, err := strconv.Atoi(p)
		if err != nil || n < 1 || n > 65535 {
			return "", "", false
		}
		return strings.ToLower(h), p, true
	}
	return strings.ToLower(raw), "", true
}
func isAllowedHost(host string) bool {
	if host == "127.0.0.1" || host == "localhost" || host == "::1" {
		return true
	}
	for _, item := range strings.Split(os.Getenv("ALLOWED_HOSTS"), ",") {
		item = strings.ToLower(strings.TrimSpace(item))
		item = strings.TrimSuffix(strings.TrimPrefix(item, "["), "]")
		if item != "" && host == item {
			return true
		}
	}
	return false
}
func sameOriginHeader(origin, reqHost string) bool {
	u, err := url.Parse(origin)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || u.Host == "" {
		return false
	}
	oh, op, ok1 := parseHostPort(u.Host)
	rh, rp, ok2 := parseHostPort(reqHost)
	if !ok1 || !ok2 {
		return false
	}
	defPort := "80"
	if u.Scheme == "https" {
		defPort = "443"
	}
	if op == "" {
		op = defPort
	}
	if rp == "" {
		rp = defPort
	}
	return oh == rh && op == rp
}
func guard(c *gin.Context) {
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("X-Frame-Options", "DENY")
	c.Header("Content-Security-Policy", "frame-ancestors 'none'")
	host, _, ok := parseHostPort(c.Request.Host)
	if !ok || !isAllowedHost(host) {
		fail(c, problem{403, "拒绝非法 Host"})
		return
	}
	sfs := c.GetHeader("Sec-Fetch-Site")
	if sfs == "cross-site" {
		fail(c, problem{403, "拒绝跨站请求"})
		return
	}
	if origin := c.GetHeader("Origin"); origin != "" && !sameOriginHeader(origin, c.Request.Host) {
		fail(c, problem{403, "拒绝跨源请求"})
		return
	}
	if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead && c.Request.Method != http.MethodOptions {
		if sfs != "" && sfs != "same-origin" && sfs != "none" {
			fail(c, problem{403, "拒绝跨站请求"})
			return
		}
		mt, _, err := mime.ParseMediaType(c.GetHeader("Content-Type"))
		if c.Request.URL.Path == "/api/v1/assets" {
			if err != nil || mt != "multipart/form-data" {
				fail(c, problem{415, "请求 Content-Type 必须为 multipart/form-data"})
				return
			}
		} else if err != nil || mt != "application/json" {
			fail(c, problem{415, "请求 Content-Type 必须为 application/json"})
			return
		}
	}
}
