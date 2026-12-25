package main

import (
	"encoding/json"
	"net/url"
	"strconv"
	"strings"
)

type Rating struct {
	Mode    string `json:"mode"`
	Values  []int  `json:"values"`
	Comment string `json:"comment"`
}

func (r *Rating) valid() bool {
	if r == nil || (r.Mode != "现地" && r.Mode != "配信") || len(r.Values) != 10 || len([]rune(r.Comment)) > 80 {
		return false
	}
	scored := false
	for i, v := range r.Values {
		if v < 0 || v > 10 {
			return false
		}
		if i < 7 && v > 0 {
			scored = true
		}
	}
	return scored
}

func (t tx) apply(b string, y int, op string, a Action) map[string]any {
	out := map[string]any{"ok": true}
	id := a.ID
	session := func() string {
		return t.one("select event_id from live_sessions where id=? and year=?", a.SessionID, y)
	}
	touch := func(e string) { t.exec("update live_events set updated_at=now() where id=?", e) }
	switch op {
	case "import", "create":
		rows := a.Rows
		if op == "create" {
			rows = []Row{a.Row}
		}
		require(len(rows) > 0 && len(rows) <= 2000, "请选择 1–2000 条记录")
		// stored finds the session (and its event) with the row's source ID, or its title, date, venue and day label
		stored := func(r Row) (string, string) {
			where, args := "s.source_event_id=?", []any{r.Source_event_id}
			if r.Source_event_id == "" {
				where, args = "e.title=? and s.event_date=? and s.venue=? and s.day_label=?", []any{r.Title, r.Event_date, r.Venue, r.Day_label}
			}
			session, event, _ := strings.Cut(t.one("select coalesce((select s.id||','||s.event_id from live_sessions s join live_events e on e.id=s.event_id where "+where+" order by s.event_id,s.id limit 1),'')", args...), ",")
			return session, event
		}
		groups := map[string]string{}
		skip := make([]bool, len(rows))
		if op == "import" {
			seen, claimed := map[string]bool{}, map[string]bool{}
			for i := range rows {
				r := &rows[i]
				r.validate(y)
				key := encoded([]string{r.Group, r.EventID, r.Title, r.Event_date, r.Venue, r.Day_label, r.Source_event_id})
				session, event := stored(*r)
				skip[i] = seen[key] || session != ""
				seen[key] = true
				if session != "" {
					claimed[session] = true
					if r.Group != "" && (groups[r.Group] == "" || event < groups[r.Group]) {
						groups[r.Group] = event
					}
				}
			}
			// Event titles only match one row of a group; each other row may claim one remaining session of that event.
			// Rows assigned to an event by hand are never claimed: the user chose to add them
			for i, r := range rows {
				event := groups[r.Group]
				if skip[i] || event == "" || r.EventID != "" || r.Source_event_id != "" {
					continue
				}
				for _, id := range strings.Split(t.one("select coalesce(string_agg(id::text,',' order by id),'') from live_sessions where event_id=? and event_date=? and venue=? and day_label=?", event, r.Event_date, r.Venue, r.Day_label), ",") {
					if id != "" && !claimed[id] {
						claimed[id], skip[i] = true, true
						break
					}
				}
			}
		}
		n := 0
		for i, r := range rows {
			require(strings.TrimSpace(r.Title) != "" || r.EventID != "", "演出名称不能为空")
			if skip[i] {
				continue
			}
			r.validate(y)
			if op == "import" || r.Source_event_id != "" {
				if session, _ := stored(r); session != "" { // also covers rows added earlier in this import
					require(op == "import", "来源已存在")
					continue
				}
			}
			if r.Group != "" && r.EventID == "" {
				r.EventID = groups[r.Group]
			}
			if r.EventID == "" {
				r.EventID = t.newEvent(r)
			}
			if r.Group != "" && groups[r.Group] == "" {
				groups[r.Group] = r.EventID
			}
			out["session"] = t.add(b, y, r)
			t.exec("update tier_entries set position=? where id=(select entry_id from tier_entry_sessions where session_id=?)", 1000000+i, out["session"])
			out["event"] = r.EventID
			touch(r.EventID)
			n++
		}
		out["added"] = n
		out["skipped"] = len(rows) - n
	case "edit":
		e := session()
		require(strings.TrimSpace(a.Title) != "", "演出名称不能为空")
		a.validate(y)
		t.exec("update live_sessions set original_poster=null where event_id=? and (select poster_asset_id from live_events where id=?) is distinct from nullif(?,'' )::uuid", e, e, a.Poster)
		t.exec("update live_events set title=?,project=?,description=?,poster_asset_id=nullif(?,'')::uuid,updated_at=now() where id=?", a.Title, a.Project, a.Description, a.Poster, e)
		t.exec("update live_sessions set event_date=?,venue=?,city=?,country=?,day_label=?,source_url=?,source_event_id=nullif(?,''),performers=?::jsonb,updated_at=now() where id=?", a.Event_date, a.Venue, a.City, a.Country, a.Day_label, a.Source_url, a.Source_event_id, encoded(a.Performers), a.SessionID)
	case "series":
		t.groupDays(b, y, a.IDs)
	case "rate", "clearRating":
		session()
		var value any
		if op == "rate" {
			require(a.Rating.valid(), "请选择观看方式，至少填写一项综合指标，短评最多 80 字")
			value = string(encoded(a.Rating))
		}
		t.exec("update live_sessions set rating=?::jsonb,updated_at=now() where id=? and year=?", value, a.SessionID, y)
	case "notes":
		touch(session())
		t.exec("update live_sessions set notes=?,setlist_text=?,updated_at=now() where id=?", a.Notes, a.Setlist_text, a.SessionID)
	case "delete", "remove":
		e := session()
		if op == "delete" {
			t.exec("delete from live_sessions where event_id=? and year=?", e, y)
		} else {
			t.exec("delete from live_sessions where id=?", a.SessionID)
		}
	case "regroup":
		e := session()
		require(a.EventID != e, "已属于该演出")
		t.moveParent(b, y, a)

	case "tier":
		if id == "" {
			t.exec("insert into tiers(board_id,label,color,position) values(?,?,?,999999)", b, a.Label, a.Color)
		} else {
			t.exec("update tiers set label=?,color=?,updated_at=now() where board_id=? and id=?", a.Label, a.Color, b, id)
		}
	case "dropTier":
		t.exec("update tier_entries set tier_id=null,position=position+100000 where board_id=? and tier_id=?", b, id)
		t.exec("delete from tiers where board_id=? and id=?", b, id)
	case "settings":
		require(strings.HasPrefix(a.Settings, "{") && json.Valid([]byte(a.Settings)), "设置无效")
		t.exec("update boards set settings=?::jsonb,title=? where id=?", a.Settings, a.Title, b)
	case "order":
		seen := map[string]bool{}
		levels := map[string]bool{}
		require(strconv.Itoa(len(a.Groups)-1) == t.one("select count(*) from tiers where board_id=?", b), "等级不完整")
		for i, g := range a.Groups {
			l := g.TierID
			require(!levels[l], "等级重复")
			levels[l] = true
			if l != "" {
				require(t.Exec("update tiers set position=? where board_id=? and id=?", i, b, l).RowsAffected == 1, "等级无效")
			}
			for j, k := range g.EntryIDs {
				require(!seen[k], "条目重复")
				seen[k] = true
				require(t.Exec("update tier_entries set position=?,tier_id=nullif(?,'')::uuid,updated_at=now() where id=? and board_id=?", j, l, k, b).RowsAffected == 1, "条目无效")
			}
		}
		require(levels[""] && strconv.Itoa(len(seen)) == t.one("select count(*) from tier_entries where board_id=?", b), "条目不完整")
	case "merge":
		require(len(a.IDs) > 1, "请选择多个条目")
		type item struct{ ID, EventID, TierID string }
		var list []item
		check(t.Raw("select id,event_id,coalesce(tier_id::text,'') tier_id from tier_entries where board_id=? and id in ? order by position", b, a.IDs).Scan(&list).Error)
		require(len(list) == len(a.IDs), "条目无效")
		first := list[0]
		different := false
		for _, v := range list {
			require(v.EventID == first.EventID, "仅能合并同一演出")
			if v.TierID != first.TierID {
				different = true
			}
		}
		if different {
			require(a.Target != "", "请选择目标等级")
			if a.Target == "pool" {
				a.Target = ""
			}
			t.exec("update tier_entries set tier_id=nullif(?,'')::uuid,position=1000000 where id=?", a.Target, first.ID)
		}
		t.exec("update tier_entry_sessions set entry_id=? where entry_id in ?", first.ID, a.IDs)
	case "split":
		var ids []string
		check(t.Raw("select s.id from live_sessions s join tier_entry_sessions l on s.id=l.session_id where l.entry_id=? and l.board_id=? order by s.event_date,s.created_at,s.id", id, b).Scan(&ids).Error)
		require(len(ids) > 1, "该条目不可拆分")
		var v struct {
			EventID, TierID string
			Position        int
		}
		check(t.Raw("select event_id,coalesce(tier_id::text,'') tier_id,position from tier_entries where id=?", id).Scan(&v).Error)
		t.exec("update tier_entries set position=position+? where board_id=? and position>?", len(ids), b, v.Position)
		t.exec("delete from tier_entries where id=?", id)
		for i, s := range ids {
			t.entry(b, y, v.EventID, s, v.TierID, v.Position+i)
		}
	case "media", "removeMedia", "moveMedia":
		touch(session())
		if op == "removeMedia" {
			t.exec("delete from session_media where session_id=? and id=?", a.SessionID, id)
			break
		}
		if op == "moveMedia" {
			t.exec("update session_media set position=case when id=? then ? else position*2 end where session_id=? and kind=(select kind from session_media where id=? and session_id=?)", id, a.Position, a.SessionID, id, a.SessionID)
			break
		}
		p := ""
		if a.Kind == "video" {
			require(validURL(a.URL), "请输入有效 HTTP(S) 链接")
			u, _ := url.Parse(a.URL)
			p = u.Hostname()
			a.Asset = ""
		} else {
			require(a.Kind == "setlist_image" && a.Asset != "", "图片无效")
			a.URL = ""
		}
		if id == "" {
			t.exec("insert into session_media(session_id,kind,asset_id,url,title,category,notes,provider,position) values(?,?,nullif(?,'')::uuid,?,?,?,?,?,999999)", a.SessionID, a.Kind, a.Asset, a.URL, a.Title, a.Category, a.Notes, p)
		} else {
			t.exec("update session_media set title=?,category=?,notes=?,url=?,provider=?,updated_at=now() where session_id=? and id=? and kind=?", a.Title, a.Category, a.Notes, a.URL, p, a.SessionID, id, a.Kind)
		}
	default:
		panic(problem{404, "操作不存在"})
	}
	t.exec("delete from tier_entries e where not exists(select 1 from tier_entry_sessions where entry_id=e.id)")
	t.exec("delete from live_events e where not exists(select 1 from live_sessions where event_id=e.id)")
	for table, part := range map[string]string{"tiers": "board_id", "tier_entries": "board_id,tier_id", "session_media": "session_id,kind"} {
		t.exec("update " + table + " x set position=n.pos from (select id,row_number() over(partition by " + part + " order by position,created_at,id)-1 pos from " + table + ") n where x.id=n.id and x.position<>n.pos")
	}
	return out
}

func (t tx) moveParent(b string, y int, a Action) {
	l := t.one("select entry_id from tier_entry_sessions where session_id=?", a.SessionID)
	require(t.one("select count(*) from tier_entry_sessions where entry_id=?", l) == "1", "请先拆分合并条目")
	if a.EventID == "" {
		a.EventID = t.newEvent(a.Row)
	}
	t.exec("delete from tier_entry_sessions where entry_id=?", l)
	t.exec("update tier_entries set event_id=? where id=?", a.EventID, l)
	t.exec("update live_sessions set event_id=?,updated_at=now() where id=?", a.EventID, a.SessionID)
	t.exec("insert into tier_entry_sessions(board_id,event_id,session_id,entry_id,year) values(?,?,?,?,?)", b, a.EventID, a.SessionID, l, y)
	t.exec("update live_events set updated_at=now() where id=?", a.EventID)
}
