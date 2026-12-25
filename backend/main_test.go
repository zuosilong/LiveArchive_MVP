package main

import (
	"bytes"
	"encoding/json"
	"github.com/google/uuid"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestList(t *testing.T) {
	f, e := os.Open("../tests/fixtures/list.html")
	if e != nil {
		t.Fatal(e)
	}
	defer f.Close()
	rows, next := parseList(f)
	if len(rows) != 1 || rows[0].Event_date != "2019-07-15" || rows[0].Source_event_id != "211292" || len(rows[0].Performers) != 1 || !strings.Contains(next, "page=2") {
		t.Fatal(rows, next)
	}
	for _, s := range []string{"http://localhost", "https://www.eventernote.com/users/a/../../", "https://eventernote.com.evil/users/a"} {
		if profile.MatchString(s) {
			t.Fatal(s)
		}
	}
}
func TestImage(t *testing.T) {
	defer func() {
		if recover() == nil {
			t.Fatal("accepted svg")
		}
	}()
	inspect([]byte("<svg/>"), "image/png")
}
func TestDB(t *testing.T) {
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
		if s, ok := a.(string); ok {
			body = s
		}
		w := httptest.NewRecorder()
		req := httptest.NewRequest(method, "/api/v1/"+op, bytes.NewBufferString(body))
		req.Host = "127.0.0.1:8080"
		if method == "POST" {
			req.Header.Set("Content-Type", "application/json")
		}
		r.ServeHTTP(w, req)
		if w.Code != code {
			t.Fatalf("%s %d %s", op, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	p := "boards/2026"
	var initial struct{ Tiers []struct{ Label string } }
	check(json.Unmarshal([]byte(call(p, nil, 200)), &initial))
	var labels []string
	for _, tier := range initial.Tiers {
		labels = append(labels, tier.Label)
	}
	if strings.Join(labels, " ") != "夯 顶级 人上人 NPC 拉完了" {
		t.Fatalf("unexpected default tiers: %v", labels)
	}
	a := Action{Rows: []Row{{Title: "A", Event_date: "2026-01-01", Source_event_id: "123", Group: "a"}, {Title: "A", Event_date: "2026-01-02", Group: "a"}, {Title: "B", Event_date: "2026-01-03"}}}
	call(p+"/import", a, 200)
	a.Revision++
	if !strings.Contains(call(p+"/import", a, 200), `"skipped":3`) {
		t.Fatal("duplicate")
	}
	call(p+"/order", a, 409)
	call(p+"/order", Action{Revision: 2}, 400)
	call(p+"/import", Action{Revision: 2, Rows: []Row{{Title: "C", Event_date: "2027-01-01"}}}, 400)
	var snap struct {
		Entries []struct {
			ID  string
			IDs []string
		}
		Tiers []struct{ ID string }
	}
	read := func() { snap.Entries = nil; check(json.Unmarshal([]byte(call(p, nil, 200)), &snap)) }
	read()
	if len(snap.Entries) != 3 {
		t.Fatal(snap)
	}
	ids := []string{}
	for _, v := range snap.Entries {
		ids = append(ids, v.ID)
	}
	call(p+"/merge", Action{Revision: 2, IDs: ids}, 400)
	call(p+"/merge", Action{Revision: 2, IDs: ids[:2]}, 200)
	if db.Exec("insert into tier_entry_sessions(entry_id,session_id,board_id,event_id,year) select entry_id,session_id,board_id,event_id,year from tier_entry_sessions limit 1").Error == nil {
		t.Fatal("duplicate link")
	}
	read()
	if len(snap.Entries) != 2 {
		t.Fatal(snap)
	}
	call(p+"/regroup", Action{Revision: 3, SessionID: snap.Entries[0].IDs[0], Row: Row{Title: "New"}}, 400)
	call(p+"/split", Action{Revision: 3, ID: snap.Entries[0].ID}, 200)
	read()
	if len(snap.Entries) != 3 {
		t.Fatal(snap)
	}
	sid := snap.Entries[0].IDs[0]
	call(p+"/media", Action{Revision: 4, SessionID: sid, Kind: "video", URL: "javascript:alert(1)"}, 400)
	call(p+"/notes", Action{Revision: 4, SessionID: sid, Row: Row{Notes: "retained"}}, 200)
	call(p+"/regroup", Action{Revision: 5, SessionID: sid, Row: Row{Title: "New"}}, 200)
	if !strings.Contains(call(p, nil, 200), "retained") {
		t.Fatal("lost notes")
	}
	vote := Action{SessionID: sid, Revision: 6, Rating: &Rating{Mode: "现地", Values: make([]int, 10), Comment: "score-test"}}
	vote.Rating.Values[8] = 9
	call(p+"/rate", vote, 400)
	vote.Rating.Values[0] = 11
	call(p+"/rate", vote, 400)
	vote.Rating.Values[0] = 8
	call(p+"/rate", vote, 200)
	bk := call("backup", nil, 200)
	call("backup?confirm=bad", bk, 400)
	call("backup", bk[:10], 422)
	call("backup", strings.Replace(bk, "2026-01-01", "2027-01-01", 1), 422)
	if !strings.Contains(call(p, nil, 200), "retained") {
		t.Fatal("failed restore changed data")
	}
	var meta struct{ Digest string }
	check(json.Unmarshal([]byte(call("backup", bk, 200)), &meta))
	call("backup?confirm="+meta.Digest, bk, 200)
	if !strings.Contains(call(p, nil, 200), "score-test") {
		t.Fatal("lost rating")
	}
	call(p+"/clearRating", Action{Revision: 7, SessionID: sid}, 200)
	if strings.Contains(call(p, nil, 200), "score-test") {
		t.Fatal("rating not cleared")
	}
	read()
	if len(snap.Entries) != 3 {
		t.Fatal(snap)
	}
	pairBoard := "boards/2027"
	call(pairBoard+"/import", Action{Rows: []Row{{Title: "Test Day.1", Event_date: "2027-02-01", Venue: "Hall", Source_event_id: "111"}, {Title: "Test DAY2 extra", Event_date: "2027-02-02", Venue: "Hall", Source_event_id: "112"}}}, 200)
	var state struct {
		Suggestions []pair
		Entries     []struct{ ID string }
		Events      []struct{ Title string }
	}
	check(json.Unmarshal([]byte(call(pairBoard, nil, 200)), &state))
	if len(state.Suggestions) != 1 || len(state.Entries) != 2 {
		t.Fatal(state)
	}
	first, second := state.Entries[0].ID, state.Entries[1].ID
	call(pairBoard+"/series", Action{IDs: []string{state.Suggestions[0].First.ID}, Revision: 1}, 200)
	check(json.Unmarshal([]byte(call(pairBoard, nil, 200)), &state))
	if len(state.Events) != 1 || state.Events[0].Title != "Test" || len(state.Entries) != 2 || state.Entries[0].ID != first || state.Entries[1].ID != second {
		t.Fatal(state)
	}
}
func TestDetails(t *testing.T) {
	p, v, img := detail([]byte(`<table><tr><td>開催場所</td><td><a href="/places/3889">Zepp Osaka Bayside</a></td></tr><tr><td><img src="https://eventernote.s3.amazonaws.com/images/events/456288.jpg"></td></tr></table>`), "456288")
	if p != "/places/3889" || v != "Zepp Osaka Bayside" || img == "" {
		t.Fatal(p, v, img)
	}
	if locationOf([]byte(`<table><tr><td>所在地</td><td>〒554-0031 大阪府大阪市此花区</td></tr></table>`)).City != "大阪" {
		t.Fatal("address")
	}
	if imageURL.MatchString("https://eventernote.s3.amazonaws.com.evil.org/images/events/123.jpg") {
		t.Fatal("bad domain")
	}
	for _, titles := range [][]string{{"A DAY1", "B DAY2"}, {"A Day2 日场", "A Day2 夜场"}, {"A DAY1", "A DAY2"}} {
		a := seriesDay{ID: "a", Title: titles[0], Date: "2026-01-01", Venue: "Hall"}
		b := seriesDay{ID: "b", Title: titles[1], Date: "2026-01-02", Venue: "Hall"}
		if titles[0] == "A DAY1" && titles[1] == "A DAY2" {
			b.Venue = "Other"
		}
		if len(pairDays([]seriesDay{a, b})) != 0 {
			t.Fatal("false match")
		}
	}
}
