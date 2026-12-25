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

func TestGroupImportDedup(t *testing.T) {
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
	// Regression: group import re-import dedup with differing row titles & partial-duplicate grouping
	groupBoard := "boards/2028"
	tourRows := []Row{
		{Title: "Tour Day 1", Event_date: "2028-04-01", Venue: "Budokan", Day_label: "Day 1", Group: "tour"},
		{Title: "Tour Day 2", Event_date: "2028-04-02", Venue: "Budokan", Day_label: "Day 2", Group: "tour"},
	}
	if !strings.Contains(call(groupBoard+"/import", Action{Revision: 0, Rows: tourRows}, 200), `"added":2`) {
		t.Fatal("initial group import")
	}
	if !strings.Contains(call(groupBoard+"/import", Action{Revision: 1, Rows: tourRows}, 200), `"skipped":2`) {
		t.Fatal("re-importing grouped multi-title tour should skip both rows")
	}
	partialRows := []Row{
		tourRows[0],
		{Title: "Tour Day 3", Event_date: "2028-04-03", Venue: "Budokan", Day_label: "Day 3", Group: "tour"},
	}
	if !strings.Contains(call(groupBoard+"/import", Action{Revision: 2, Rows: partialRows}, 200), `"added":1`) {
		t.Fatal("partial group import")
	}
	var groupSnap struct {
		Events   []struct{ ID, Title string }
		Sessions []struct{ Event_id string }
	}
	check(json.Unmarshal([]byte(call(groupBoard, nil, 200)), &groupSnap))
	if len(groupSnap.Events) != 1 || len(groupSnap.Sessions) != 3 {
		t.Fatalf("expected 1 tour event with 3 sessions, got %+v", groupSnap)
	}
	// Source-event-id skipped first row should still propagate group event_id to subsequent new rows
	call(groupBoard+"/import", Action{Revision: 3, Rows: []Row{{Title: "Ev Day 1", Event_date: "2028-05-01", Source_event_id: "8801", Group: "ev"}}}, 200)
	call(groupBoard+"/import", Action{Revision: 4, Rows: []Row{
		{Title: "Ev Day 1", Event_date: "2028-05-01", Source_event_id: "8801", Group: "ev"},
		{Title: "Ev Day 2", Event_date: "2028-05-02", Group: "ev"},
	}}, 200)
	groupSnap.Events, groupSnap.Sessions = nil, nil
	check(json.Unmarshal([]byte(call(groupBoard, nil, 200)), &groupSnap))
	if len(groupSnap.Events) != 2 || len(groupSnap.Sessions) != 5 {
		t.Fatalf("expected 2 total events and 5 sessions, got %+v", groupSnap)
	}
	// A row matching an existing title is skipped even when its group already points at a new event
	x := func(date, group string) Row { return Row{Title: "X", Event_date: date, Venue: "Hall", Group: group} }
	imported := func(board string, revision int, rows []Row, added, skipped int) {
		t.Helper()
		var out struct{ Added, Skipped int }
		check(json.Unmarshal([]byte(call(board+"/import", Action{Revision: revision, Rows: rows}, 200)), &out))
		if out.Added != added || out.Skipped != skipped {
			t.Fatalf("%s rev %d: expected added=%d skipped=%d, got %+v", board, revision, added, skipped, out)
		}
	}
	imported("boards/2029", 0, []Row{x("2029-04-01", "")}, 1, 0)
	imported("boards/2029", 1, []Row{x("2029-04-02", "x"), x("2029-04-01", "x")}, 1, 1)
	// Rows first imported without a group are still skipped when re-imported with one
	imported("boards/2030", 0, []Row{x("2030-04-01", ""), x("2030-04-02", "")}, 2, 0)
	imported("boards/2030", 1, []Row{x("2030-04-01", "x"), x("2030-04-02", "x")}, 0, 2)
	// Different titles on the same day in one group are all imported, then all skipped
	sameDay := []Row{
		{Title: "Matinee", Event_date: "2031-04-01", Venue: "Hall", Group: "d"},
		{Title: "Evening", Event_date: "2031-04-01", Venue: "Hall", Group: "d"},
	}
	imported("boards/2031", 0, sameDay, 2, 0)
	imported("boards/2031", 1, sameDay, 0, 2)
	// New sessions listed before existing ones still join the existing event without duplicates
	tour := func(day string) Row {
		return Row{Title: "Tour Day " + day, Event_date: "2032-04-0" + day, Venue: "Hall", Group: "t"}
	}
	imported("boards/2032", 0, []Row{tour("1"), tour("2")}, 2, 0)
	imported("boards/2032", 1, []Row{tour("3"), tour("1"), tour("2")}, 1, 2)
	groupSnap.Events, groupSnap.Sessions = nil, nil
	check(json.Unmarshal([]byte(call("boards/2032", nil, 200)), &groupSnap))
	if len(groupSnap.Events) != 1 || len(groupSnap.Sessions) != 3 {
		t.Fatalf("expected 1 event with 3 sessions, got %+v", groupSnap)
	}
	// Identical rows within one file are imported once, grouped or not
	imported("boards/2033", 0, []Row{x("2033-04-01", ""), x("2033-04-01", "")}, 1, 1)
	dup := Row{Title: "Final", Event_date: "2033-05-02", Venue: "Hall", Group: "g"}
	imported("boards/2033", 1, []Row{{Title: "Opening", Event_date: "2033-05-01", Venue: "Hall", Group: "g"}, dup, dup}, 2, 1)
	imported("boards/2033", 2, []Row{{Title: "Opening", Event_date: "2033-05-01", Venue: "Hall", Group: "g"}, dup, dup}, 0, 3)
	// With only the matinee stored, importing both same-day rows adds just the evening, in either order
	for i, board := range []string{"2034", "2035"} {
		both := []Row{
			{Title: "Matinee", Event_date: board + "-04-01", Venue: "Hall", Group: "d"},
			{Title: "Evening", Event_date: board + "-04-01", Venue: "Hall", Group: "d"},
		}
		imported("boards/"+board, 0, both[:1], 1, 0)
		if i == 1 {
			both[0], both[1] = both[1], both[0]
		}
		imported("boards/"+board, 1, both, 1, 1)
		imported("boards/"+board, 2, both, 0, 2)
		both[0], both[1] = both[1], both[0]
		imported("boards/"+board, 3, both, 0, 2)
	}
	// Repeated rows never claim a second session
	day := func(date, title string) Row { return Row{Title: title, Event_date: date, Venue: "Hall", Group: "d"} }
	imported("boards/2036", 0, []Row{day("2036-04-01", "Matinee"), day("2036-04-01", "Evening")}, 2, 0)
	imported("boards/2036", 1, []Row{day("2036-04-01", "Matinee"), day("2036-04-01", "Matinee"), day("2036-04-01", "Evening")}, 0, 3)
	imported("boards/2037", 0, []Row{day("2037-04-01", "Matinee"), day("2037-04-01", "Evening"), day("2037-04-01", "Evening")}, 2, 1)
	// A row the user assigned to an existing event is added even if that event has a session that day
	imported("boards/2038", 0, []Row{{Title: "M", Event_date: "2038-06-01", Venue: "Hall"}}, 1, 0)
	groupSnap.Events, groupSnap.Sessions = nil, nil
	check(json.Unmarshal([]byte(call("boards/2038", nil, 200)), &groupSnap))
	imported("boards/2038", 1, []Row{{Title: "E", EventID: groupSnap.Events[0].ID, Event_date: "2038-06-01", Venue: "Hall"}}, 1, 0)
}
