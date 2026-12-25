package main

import (
	"bytes"
	"context"
	"github.com/PuerkitoBio/goquery"
	"github.com/gin-gonic/gin"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Importer interface {
	Fetch(context.Context, string, int) ([]Row, string)
}
type Eventernote struct{}

var profile = regexp.MustCompile(`^(?:https://(?:www\.)?eventernote\.com/users/)?([a-zA-Z0-9_]{1,48})(?:/events)?/?$`)
var datePattern = regexp.MustCompile(`\d{4}-\d\d-\d\d`)

const host = "https://www.eventernote.com"
const userAgent = "LiveArchive/1.0 personal attendance preview"

func parseList(html io.Reader) ([]Row, string) {
	doc, e := goquery.NewDocumentFromReader(html)
	check(e)
	rows := []Row{}
	doc.Find(".gb_event_list > ul > li").Each(func(_ int, s *goquery.Selection) {
		a := s.Find(".event h4 a").First()
		link := host + a.AttrOr("href", "")
		m := source.FindStringSubmatch(link)
		if m == nil {
			return
		}
		r := Row{Title: strings.TrimSpace(a.Text()), Event_date: datePattern.FindString(s.Find(".date").Text()), Venue: strings.TrimSpace(s.Find(".place a").First().Text()), Source_url: link, Source_event_id: m[2], Performers: []string{}}
		s.Find(".actor a").Each(func(_ int, v *goquery.Selection) { r.Performers = append(r.Performers, strings.TrimSpace(v.Text())) })
		if r.Event_date != "" && r.Title != "" {
			r.Day_label = dayOf(r.Title)
			rows = append(rows, r)
		}
	})
	return rows, doc.Find("li.next a").First().AttrOr("href", "")
}

var fetchLock sync.Mutex
var last time.Time

func fetch(ctx context.Context, p string) []byte {
	fetchLock.Lock()
	defer fetchLock.Unlock()
	if delay := time.Until(last.Add(1500 * time.Millisecond)); delay > 0 {
		time.Sleep(delay)
	}
	last = time.Now()
	req, e := http.NewRequestWithContext(ctx, "GET", host+p, nil)
	check(e)
	req.Header.Set("User-Agent", userAgent)
	client := http.Client{Transport: safeTransport, Timeout: 12 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, e := client.Do(req)
	require(e == nil, "无法连接 Eventernote，请使用 CSV / JSON")
	defer res.Body.Close()
	require(res.StatusCode == 200, "站点拒绝访问或页面不存在，请改用文件导入")
	buf, e := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	require(e == nil && len(buf) < 4<<20, "响应过大或不完整")
	return buf
}
func (Eventernote) Fetch(ctx context.Context, user string, y int) ([]Row, string) {
	m := profile.FindStringSubmatch(strings.TrimSpace(user))
	require(m != nil && m[1] != "notice" && m[1] != "timeline", "请输入有效用户名或公开 HTTPS 主页")
	base := "/users/" + m[1] + "/events"
	p := base
	out := []Row{}
	for i := 1; i <= 12; i++ {
		allowed(ctx, p)
		rows, next := parseList(bytes.NewReader(fetch(ctx, p)))
		require(len(rows) > 0, "未发现公开记录或站点结构已变，请使用文件导入")
		for _, r := range rows {
			if strings.HasPrefix(r.Event_date, strconv.Itoa(y)+"-") {
				out = append(out, r)
			}
		}
		if next == "" {
			return out, "已读取公开列表，请核实实际出席"
		}
		u, e := url.Parse(next)
		require(e == nil && u.Path == base && u.Host == "" && u.Scheme == "" && u.Query().Get("page") == strconv.Itoa(i+1), "分页链接异常")
		q := url.Values{"page": {strconv.Itoa(i + 1)}}
		if id := u.Query().Get("user_id"); regexp.MustCompile("^[0-9]+$").MatchString(id) {
			q.Set("user_id", id)
		}
		p = base + "?" + q.Encode()
	}
	return out, "已达到 12 页限制，可能缺少较早场次"
}
func preview(c *gin.Context) {
	var v struct {
		User string
		Year int
	}
	bind(c, &v)
	require(v.Year >= 1900 && v.Year <= 2200, "年份无效")
	ctx, cancel := context.WithTimeout(c.Request.Context(), 50*time.Second)
	defer cancel()
	var importer Importer = Eventernote{}
	rows, msg := importer.Fetch(ctx, v.User, v.Year)
	c.JSON(200, gin.H{"rows": rows, "message": msg})
}
