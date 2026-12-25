package main

import (
	"database/sql"
	_ "embed"
	"encoding/json"
	"fmt"
	"github.com/gin-gonic/gin"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"io"
	"log"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

//go:embed schema.sql
var schema string
var db *gorm.DB

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

var dir = env("MEDIA_DIR", "media")

func initDB() {
	var err error
	for i := 0; i < 15; i++ {
		db, err = gorm.Open(postgres.Open(env("DATABASE_URL", "host=127.0.0.1 port=55433 user=postgres dbname=postgres password=localarchive sslmode=disable")), &gorm.Config{})
		if err == nil {
			break
		}
		if db != nil {
			if pool, e := db.DB(); e == nil {
				pool.Close()
			}
		}
		time.Sleep(2 * time.Second)
	}
	if err != nil {
		panic(err)
	}
	if pool, e := db.DB(); e == nil {
		pool.SetMaxOpenConns(20)
		pool.SetMaxIdleConns(5)
		pool.SetConnMaxLifetime(30 * time.Minute)
	}
	if e := db.Exec(schema).Error; e != nil {
		panic(e)
	}
	if e := os.MkdirAll(dir, 0700); e != nil {
		panic(e)
	}
}
func main() {
	initDB()
	run()
}

type problem struct {
	status int
	msg    string
}

func require(ok bool, msg string) {
	if !ok {
		panic(problem{400, msg})
	}
}
func check(e error) {
	if e != nil {
		log.Print(e)
		panic(problem{422, "数据无效、重复或存储失败"})
	}
}
func fail(c *gin.Context, p problem) {
	c.AbortWithStatusJSON(p.status, gin.H{"error": gin.H{"code": fmt.Sprint(p.status), "message": p.msg}})
}

type tx struct {
	*gorm.DB
	files *fileChanges
}
type fileChanges struct{ created, obsolete []string }

func (t tx) write(k string, data []byte) {
	t.files.created = append(t.files.created, k)
	check(os.WriteFile(path(k), data, 0600))
}

func (t tx) exec(q string, a ...any) { check(t.Exec(q, a...).Error) }
func (t tx) one(q string, a ...any) string {
	var v string
	err := t.Raw(q, a...).Row().Scan(&v)
	if err != nil && err != sql.ErrNoRows {
		check(err)
	}
	if err != nil {
		panic(problem{404, "记录不存在或参数无效"})
	}
	return v
}
func (t tx) rows(q string, a ...any) json.RawMessage {
	return json.RawMessage(t.one("select coalesce(json_agg(r),'[]') from ("+q+") r", a...))
}
func router() *gin.Engine {
	r := gin.New()
	check(r.SetTrustedProxies(nil))
	r.Use(gin.CustomRecovery(func(c *gin.Context, v any) {
		p, ok := v.(problem)
		if !ok {
			p = problem{500, "服务器处理失败"}
		}
		fail(c, p)
	}), func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		if c.GetHeader("Sec-Fetch-Site") == "cross-site" {
			fail(c, problem{403, "拒绝跨站请求"})
		}
	})
	r.NoRoute(func(c *gin.Context) { fail(c, problem{404, "接口不存在"}) })
	g := r.Group("/api/v1")
	g.GET("/health", func(c *gin.Context) { check(db.Exec("select 1").Error); c.JSON(200, gin.H{"status": "ok"}) })
	assets(g)
	g.POST("/sessions/:id/enrich", enrich)
	backup(g)
	g.POST("/imports/eventernote/preview", preview)
	g.GET("/boards/:year", func(c *gin.Context) {
		y, _ := strconv.Atoi(c.Param("year"))
		var result gin.H
		atomic(func(t tx) {
			b := t.board(y)
			result = gin.H{"suggestions": t.suggestions(y), "board": json.RawMessage(t.one("select row_to_json(b) from boards b where id=?", b)),
				"tiers":    t.rows("select * from tiers where board_id=? order by position", b),
				"entries":  t.rows("select e.*,array_agg(s.id order by s.event_date,s.created_at,s.id) as ids from tier_entries e join tier_entry_sessions l on l.entry_id=e.id join live_sessions s on s.id=l.session_id where e.board_id=? group by e.id order by e.position,e.id", b),
				"events":   t.rows("select * from live_events where id in(select event_id from live_sessions where year=?) order by updated_at desc", y),
				"sessions": t.rows("select * from live_sessions where year=? order by event_date,created_at", y),
				"media":    t.rows("select * from session_media where session_id in(select id from live_sessions where year=?) order by position,id", y)}
		})
		c.JSON(200, result)
	})
	g.GET("/events", func(c *gin.Context) {
		page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
		require(page > 0 && page < 100000, "页码无效")
		c.JSON(200, tx{DB: db}.rows("select * from live_events order by updated_at desc,id limit 50 offset ?", (page-1)*50))
	})
	g.POST("/boards/:year/:action", func(c *gin.Context) {
		var a Action
		bind(c, &a)
		y, _ := strconv.Atoi(c.Param("year"))
		var result gin.H
		atomic(func(t tx) {
			b := t.board(y)
			if t.one("select revision from boards where id=?", b) != strconv.Itoa(a.Revision) {
				panic(problem{409, "数据已变化，已重新加载，请重试"})
			}
			result = t.apply(b, y, c.Param("action"), a)
			t.exec("update boards set revision=revision+1,updated_at=now() where id=?", b)
			t.clean()
		})
		c.JSON(200, result)
	})
	return r
}

// The database transaction determines which files can safely be removed.
func atomic(f func(tx)) {
	files := &fileChanges{}
	committed := false
	defer func() {
		keys := files.created
		if committed {
			keys = files.obsolete
		}
		for _, k := range keys {
			if e := os.Remove(path(k)); e != nil && !os.IsNotExist(e) {
				log.Print(e)
			}
		}
	}()
	check(db.Transaction(func(d *gorm.DB) error {
		t := tx{d, files}
		t.exec("select pg_advisory_xact_lock(284251)")
		f(t)
		return nil
	}))
	committed = true
}
func (t tx) board(y int) string {
	require(y >= 1900 && y <= 2200, "年份无效")
	if t.Exec("insert into boards(year,title) values(?,?) on conflict do nothing", y, fmt.Sprintf("%d 年度 Live Tier", y)).RowsAffected > 0 {
		for i, tier := range []struct{ label, color string }{
			{"夯", "#ff7986"},
			{"顶级", "#ffae74"},
			{"人上人", "#ffda76"},
			{"NPC", "#fbff00"},
			{"拉完了", "#8fff70"},
		} {
			t.exec("insert into tiers(board_id,label,color,position) select id,?,?,? from boards where year=?", tier.label, tier.color, i, y)
		}
	}
	return t.one("select id from boards where year=?", y)
}

type Row struct {
	Title, Project, Description, Poster, EventID, Group, Event_date, Venue, City, Country, Day_label, Source_url, Source_event_id, Notes, Setlist_text string
	Performers                                                                                                                                         []string
}
type Action struct {
	Row
	Rating                                                                    *Rating
	Revision, Position                                                        int
	ID, SessionID, Label, Color, URL, Category, Asset, Kind, Target, Settings string
	IDs                                                                       []string
	Groups                                                                    []struct {
		TierID   string
		EntryIDs []string
	}
	Rows []Row
}

func bind(c *gin.Context, v any) {
	require(c.Request.ContentLength <= 4<<20, "请求过大")
	require(json.NewDecoder(io.LimitReader(c.Request.Body, 4<<20)).Decode(v) == nil, "请求格式错误")
}
func validURL(s string) bool {
	u, e := url.Parse(s)
	return e == nil && u.Hostname() != "" && u.User == nil && (u.Scheme == "https" || u.Scheme == "http") && !strings.ContainsAny(s, "\\\r\n\t ")
}

var source = regexp.MustCompile(`^https?://(www\.)?eventernote\.com/events/([0-9]+)/?([?#].*)?$`)

func (r *Row) validate(y int) {
	d, e := time.Parse("2006-01-02", r.Event_date)
	require(e == nil && d.Year() == y, "日期必须属于当前年度")
	require(r.Source_url == "" || validURL(r.Source_url), "来源链接无效")
	if m := source.FindStringSubmatch(r.Source_url); m != nil {
		r.Source_event_id = m[2]
	}
	require(r.Source_event_id == "" || regexp.MustCompile("^[0-9]+$").MatchString(r.Source_event_id), "来源编号无效")
	if r.Performers == nil {
		r.Performers = []string{}
	}
}
func encoded(v any) string { b, _ := json.Marshal(v); return string(b) }
func (t tx) newEvent(r Row) string {
	return t.one("insert into live_events(title,project,description,poster_asset_id) values(?,?,?,nullif(?,'')::uuid) returning id", r.Title, r.Project, r.Description, r.Poster)
}
func (t tx) add(b string, y int, r Row) string {
	s := t.one("insert into live_sessions(event_id,event_date,venue,city,country,day_label,source_url,source_event_id,performers,notes,setlist_text) values(?,?,?,?,?,?,?,nullif(?,''),?::jsonb,?,?) returning id", r.EventID, r.Event_date, r.Venue, r.City, r.Country, r.Day_label, r.Source_url, r.Source_event_id, encoded(r.Performers), r.Notes, r.Setlist_text)
	t.entry(b, y, r.EventID, s, "", 1000000)
	return s
}
func (t tx) entry(b string, y int, e, s, l string, pos int) {
	id := t.one("insert into tier_entries(board_id,event_id,tier_id,position) values(?,?,nullif(?,'')::uuid,?) returning id", b, e, l, pos)
	t.exec("insert into tier_entry_sessions(board_id,event_id,session_id,entry_id,year) values(?,?,?,?,?)", b, e, s, id, y)
}
