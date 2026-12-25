package main

import (
	"bytes"
	"context"
	"github.com/PuerkitoBio/goquery"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"io"
	"net"
	"net/http"
	"net/netip"
	"regexp"
	"strings"
	"sync"
	"time"
)

var placePath = regexp.MustCompile("^/places/[0-9]+$")
var imageURL = regexp.MustCompile(`^https://eventernote\.s3(?:-ap-northeast-1)?\.amazonaws\.com/images/events/([0-9]+)(?:_s)?\.jpg$`)
var jpCity = regexp.MustCompile(`^(?:〒?\s*\d{3}-?\d{4}\s*)?(東京都|北海道|大阪府|京都府|.{2,3}県)([^0-9\s]+?市|[^0-9\s]+?区)`)

func dayOf(title string) string { _, d := dayName(title); return d }
func detail(buf []byte, id string) (place, venue, poster string) {
	d, e := goquery.NewDocumentFromReader(bytes.NewReader(buf))
	check(e)
	d.Find("tr").Each(func(_ int, r *goquery.Selection) {
		if strings.TrimSpace(r.Find("td").First().Text()) == "開催場所" {
			a := r.Find("a").First()
			p := a.AttrOr("href", "")
			if placePath.MatchString(p) {
				place = p
				venue = strings.TrimSpace(a.Text())
			}
		}
	})
	d.Find("td img[src]").Each(func(_ int, n *goquery.Selection) {
		u := n.AttrOr("src", "")
		if m := imageURL.FindStringSubmatch(u); m != nil && m[1] == id {
			poster = u
		}
	})
	return
}

type location struct{ City, Country string }

func locationOf(buf []byte) location {
	d, e := goquery.NewDocumentFromReader(bytes.NewReader(buf))
	check(e)
	addr := ""
	d.Find("td").Each(func(_ int, n *goquery.Selection) {
		if strings.TrimSpace(n.Text()) == "所在地" {
			addr = strings.TrimSpace(n.Next().Text())
		}
	})
	if strings.Contains(addr, "香港") || strings.Contains(strings.ToLower(addr), "hong kong") {
		return location{"香港", "中国"}
	}
	if strings.Contains(addr, "上海") || strings.Contains(strings.ToLower(addr), "shanghai") {
		return location{"上海", "中国"}
	}
	if m := jpCity.FindStringSubmatch(addr); m != nil {
		if m[1] == "東京都" && strings.HasSuffix(m[2], "区") {
			return location{"東京", "日本"}
		}
		if strings.HasSuffix(m[2], "市") {
			return location{strings.TrimSuffix(m[2], "市"), "日本"}
		}
	}
	return location{}
}

// Reject local destinations at connection time, including redirects and DNS changes.
var safeTransport = &http.Transport{DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
	d := net.Dialer{Timeout: 8 * time.Second}
	h, port, e := net.SplitHostPort(addr)
	if e != nil {
		return nil, e
	}
	ips, e := net.DefaultResolver.LookupNetIP(ctx, "ip", h)
	if e != nil {
		return nil, e
	}
	for _, ip := range ips {
		ip = ip.Unmap()
		if !ip.IsGlobalUnicast() || ip.IsPrivate() || netip.MustParsePrefix("100.64.0.0/10").Contains(ip) {
			continue
		}
		conn, err := d.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
		if err == nil {
			return conn, nil
		}
		e = err
	}
	if e == nil {
		e = net.InvalidAddrError("no public address")
	}
	return nil, e
}}

func posterData(ctx context.Context, u, id string) (data []byte, mime, hash string) {
	defer func() {
		if recover() != nil {
			data = nil
			hash = ""
		}
	}()
	m := imageURL.FindStringSubmatch(u)
	if m == nil || m[1] != id {
		return
	}
	req, err := http.NewRequestWithContext(ctx, "GET", u, nil)
	check(err)
	client := http.Client{Transport: safeTransport, Timeout: 12 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, e := client.Do(req)
	check(e)
	defer res.Body.Close()
	require(res.StatusCode == 200, "图片不可用")
	data, e = io.ReadAll(io.LimitReader(res.Body, limit()+1))
	check(e)
	mime = strings.Split(res.Header.Get("Content-Type"), ";")[0]
	if mime == "binary/octet-stream" || mime == "application/octet-stream" {
		mime = http.DetectContentType(data)
	}
	hash = inspect(data, mime)
	return
}

var places sync.Map
var robotMu sync.Mutex
var robotTime time.Time
var rules string

func allowed(ctx context.Context, p string) {
	robotMu.Lock()
	defer robotMu.Unlock()
	if time.Since(robotTime) > time.Minute*10 {
		rules = string(fetch(ctx, "/robots.txt"))
		robotTime = time.Now()
	}
	for _, line := range strings.Split(rules, "\n") {
		key, val, _ := strings.Cut(strings.Split(line, "#")[0], ":")
		val = strings.TrimSpace(val)
		if strings.EqualFold(strings.TrimSpace(key), "disallow") && val != "" {
			require(!strings.HasPrefix(p, val) && !strings.ContainsAny(val, "*$"), "robots 限制，停止读取")
		}
	}
}
func placeInfo(ctx context.Context, p string) (loc location) {
	if !placePath.MatchString(p) {
		return
	}
	if v, ok := places.Load(p); ok {
		return v.(location)
	}
	defer func() { recover() }()
	allowed(ctx, p)
	loc = locationOf(fetch(ctx, p))
	if loc.City != "" {
		places.Store(p, loc)
	}
	return
}
func applyEnrich(id, sourceEventID, title string, loc location, venue string, data []byte, mime, hash string) bool {
	dayLabel := dayOf(title)
	posterUpdated := false
	atomic(func(t tx) {
		e := t.one("select event_id from live_sessions where id=? and source_event_id=?", id, sourceEventID)
		if len(data) > 0 && t.one("select poster_asset_id is null from live_events where id=?", e) == "true" {
			key := uuid.NewString()
			a := t.one("select coalesce((select id::text from media_assets where sha256=? limit 1),'')", hash)
			if a == "" {
				t.write(key, data)
				a = t.one("insert into media_assets(storage_key,mime_type,size,sha256,original_name) values(?,?,?,?,?) returning id", key, mime, len(data), hash, sourceEventID+".jpg")
			}
			res := t.Exec("update live_events set poster_asset_id=?,updated_at=now() where id=? and poster_asset_id is null", a, e)
			check(res.Error)
			posterUpdated = res.RowsAffected > 0
		}
		res := t.Exec(
			"update live_sessions set city=coalesce(nullif(city,''),?),country=coalesce(nullif(country,''),?),venue=coalesce(nullif(venue,''),?),day_label=coalesce(nullif(day_label,''),?),updated_at=now() where id=? and ((coalesce(city,'')='' and ?<>'') or (coalesce(country,'')='' and ?<>'') or (coalesce(venue,'')='' and ?<>'') or (coalesce(day_label,'')='' and ?<>''))",
			loc.City, loc.Country, venue, dayLabel, id, loc.City, loc.Country, venue, dayLabel,
		)
		check(res.Error)
		sessionUpdated := res.RowsAffected > 0
		if posterUpdated {
			t.exec("update boards set revision=revision+1,updated_at=now() where id in (select board_id from tier_entry_sessions where event_id=?) or year in (select year from live_sessions where event_id=?)", e, e)
		} else if sessionUpdated {
			t.exec("update live_events set updated_at=now() where id=?", e)
			t.exec("update boards set revision=revision+1,updated_at=now() where id in (select board_id from tier_entry_sessions where session_id=?) or year=(select year from live_sessions where id=?)", id, id)
		}
	})
	return posterUpdated
}
func enrich(c *gin.Context) {
	var s struct{ SourceEventID, SourceURL, Title, City, Country, Venue, DayLabel, Poster string }
	id := c.Param("id")
	require(db.Raw("select source_event_id,source_url,title,city,country,venue,day_label,coalesce(poster_asset_id::text,'') poster from live_sessions join live_events e on e.id=event_id where live_sessions.id=?", id).Scan(&s).RowsAffected == 1, "找不到场次")
	m := source.FindStringSubmatch(s.SourceURL)
	require(m != nil && m[2] == s.SourceEventID, "仅支持 Eventernote 记录")
	ctx, cancel := context.WithTimeout(c.Request.Context(), 45*time.Second)
	defer cancel()
	p := "/events/" + s.SourceEventID
	allowed(ctx, p)
	place, venue, poster := detail(fetch(ctx, p), s.SourceEventID)
	loc := location{}
	if s.City == "" || s.Country == "" {
		loc = placeInfo(ctx, place)
	}
	var data []byte
	var mime, hash string
	if s.Poster == "" && poster != "" {
		data, mime, hash = posterData(ctx, poster, s.SourceEventID)
	}
	posterUpdated := applyEnrich(id, s.SourceEventID, s.Title, loc, venue, data, mime, hash)
	c.JSON(200, gin.H{"city": loc.City, "poster": posterUpdated, "venue": venue})
}
