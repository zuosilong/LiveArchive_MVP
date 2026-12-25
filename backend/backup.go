package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"io"
	"os"
)

var tables = []string{"media_assets", "live_events", "boards", "live_sessions", "tiers", "tier_entries", "tier_entry_sessions", "session_media"}

type archive struct {
	SchemaVersion int `json:"schemaVersion"`
	Data          map[string]json.RawMessage
	Files         map[string][]byte
}
type fileInfo struct {
	ID         string
	StorageKey string `json:"storage_key"`
	MimeType   string `json:"mime_type"`
	Sha256     string
	Size       int
}

const maxBackup = 256 << 20

const referencedAssetsSQL = "select * from media_assets m where exists(select 1 from live_events where poster_asset_id=m.id) or exists(select 1 from live_sessions where original_poster=m.id) or exists(select 1 from tier_entries where custom_poster_asset_id=m.id) or exists(select 1 from session_media where asset_id=m.id)"

func backup(g *gin.RouterGroup) {
	g.GET("/backup", func(c *gin.Context) {
		a := archive{1, map[string]json.RawMessage{}, map[string][]byte{}}
		atomic(func(t tx) {
			for _, table := range tables {
				q := "select * from " + table
				if table == "media_assets" {
					q = referencedAssetsSQL
				}
				a.Data[table] = t.rows(q)
			}
			var files []fileInfo
			check(json.Unmarshal(a.Data["media_assets"], &files))
			total := 0
			for _, f := range files {
				total += f.Size
				require(total <= 180<<20, "备份图片总量超过 180 MB")
				data, e := os.ReadFile(path(f.StorageKey))
				check(e)
				a.Files[f.ID] = data
			}
		})
		data, e := json.Marshal(a)
		check(e)
		require(len(data) <= maxBackup, "备份过大")
		c.Header("Content-Disposition", "attachment; filename=LiveArchive.json")
		c.Data(200, "application/json", data)
	})
	g.POST("/backup", func(c *gin.Context) {
		data, e := io.ReadAll(io.LimitReader(c.Request.Body, maxBackup+1))
		check(e)
		require(len(data) <= maxBackup, "备份超过 256 MB")
		var a archive
		check(json.Unmarshal(data, &a))
		require(a.SchemaVersion == 1, "备份版本无效")
		digest := fmt.Sprintf("%x", sha256.Sum256(data))
		confirm := c.Query("confirm")
		require(confirm == "" || confirm == digest, "请先预览此文件")
		var summary gin.H
		atomic(func(t tx) {
			var old []string
			check(t.Raw("select storage_key from media_assets").Scan(&old).Error)
			t.exec("savepoint before_restore")
			t.exec("truncate media_assets,live_events,boards,live_sessions,tiers,tier_entries,tier_entry_sessions,session_media")
			for _, table := range tables {
				raw := a.Data[table]
				require(len(raw) > 0 && raw[0] == '[', "缺少数据表")
				cols := "*"
				fields := ""
				if table == "live_sessions" {
					cols = "id,created_at,updated_at,event_id,day_label,event_date,venue,city,country,performers,source_url,source_event_id,notes,setlist_text,original_title,original_poster,rating"
					fields = "(" + cols + ")"
				}
				t.exec("insert into "+table+fields+" select "+cols+" from jsonb_populate_recordset(null::"+table+",?::jsonb)", string(raw))
			}
			require(t.one("select count(*) from live_sessions s left join tier_entry_sessions l on l.session_id=s.id where l.id is null") == "0" && t.one("select count(*) from live_events e where not exists(select from live_sessions where event_id=e.id)") == "0" && t.one("select count(*) from tier_entries e where not exists(select from tier_entry_sessions where entry_id=e.id)") == "0", "演出、条目与场次不匹配")
			require(t.one("select count(*) from boards where settings is null or jsonb_typeof(settings)<>'object' or revision<0") == "0", "榜单设置无效")
			require(t.one("select count(*) from live_sessions where performers is null or jsonb_typeof(performers)<>'array' or city is null or venue is null or day_label is null") == "0", "场次格式无效")
			var ratings []string
			check(t.Raw("select rating::text from live_sessions where rating is not null").Scan(&ratings).Error)
			for _, raw := range ratings {
				var rating Rating
				require(json.Unmarshal([]byte(raw), &rating) == nil && rating.valid(), "评分格式无效")
			}
			var urls []string
			check(t.Raw("select source_url from live_sessions where source_url<>'' union all select url from session_media where kind='video'").Scan(&urls).Error)
			for _, u := range urls {
				require(validURL(u), "非法链接")
			}
			var files []fileInfo
			check(t.Raw("select * from media_assets").Scan(&files).Error)
			require(len(files) == len(a.Files), "图片数量不符")
			for _, f := range files {
				buf := a.Files[f.ID]
				require(len(buf) == f.Size && inspect(buf, f.MimeType) == f.Sha256, "图片校验失败")
				if confirm != "" {
					k := uuid.NewString()
					t.write(k, buf)
					t.exec("update media_assets set storage_key=? where id=?", k, f.ID)
				}
			}
			summary = gin.H{"digest": digest, "images": len(files), "events": t.one("select count(*) from live_events"), "sessions": t.one("select count(*) from live_sessions"), "boards": t.one("select count(*) from boards")}
			if confirm == "" {
				t.exec("rollback to savepoint before_restore")
			} else {
				t.files.obsolete = old
			}
		})
		c.JSON(200, summary)
	})
}
