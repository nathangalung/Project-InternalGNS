package acceptance_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/cucumber/godog"
	"github.com/golang-jwt/jwt/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/app"
	"github.com/nathangalung/internalgns/apps/api/internal/auth"
	"github.com/nathangalung/internalgns/apps/api/internal/cashentries"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
	"github.com/nathangalung/internalgns/apps/api/internal/users"
)

const (
	jwtSecret     = "cash-acceptance-secret"
	defaultUserID = 1
	api           = "/api/v1"
)

// suite holds role users, router.
type suite struct {
	t       *testing.T
	cleaner *testutil.Cleaner
	mu      sync.Mutex
	users   map[string]users.User
	srv     *httptest.Server
}

func (s *suite) user(role string) (users.User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if u, ok := s.users[role]; ok {
		return u, nil
	}
	u, err := users.NewRepo(testutil.Pool(s.t), testutil.Store(s.t)).Create(context.Background(), users.CreateUserRequest{
		Email:    fmt.Sprintf("cash-accept-%s-%d@test.local", role, time.Now().UnixNano()),
		Name:     "Kas " + role,
		Password: rand.Text(), // never logs in
		Role:     users.Role(role),
	}, defaultUserID)
	if err != nil {
		return users.User{}, fmt.Errorf("create %s user: %w", role, err)
	}
	s.cleaner.User(u.ID)
	s.users[role] = u
	return u, nil
}

func (s *suite) server() *httptest.Server {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.srv == nil {
		router := app.NewRouter(app.Config{
			Env:                "test",
			HTTPAddr:           ":0",
			DatabaseURL:        "ignored",
			JWTSecret:          jwtSecret,
			JWTExpiry:          time.Hour,
			CORSAllowedOrigins: []string{"http://localhost:5173"},
		}, testutil.Pool(s.t), testutil.Store(s.t), nil)
		s.srv = httptest.NewServer(router)
		s.t.Cleanup(s.srv.Close)
	}
	return s.srv
}

// bearer mints a router token.
func bearer(userID int64, role users.Role) (string, error) {
	now := time.Now()
	claims := auth.Claims{
		Role:           role,
		SessionVersion: 1,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    "internalgns-api",
			Subject:   strconv.FormatInt(userID, 10),
			IssuedAt:  jwt.NewNumericDate(now),
			NotBefore: jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
		},
	}
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(jwtSecret))
	return "Bearer " + signed, err
}

// An entry the scenario knows.
type tracked struct {
	id   int64
	seen int32
}

type problem struct {
	Status int               `json:"status"`
	Detail string            `json:"detail"`
	Code   string            `json:"code"`
	Fields map[string]string `json:"fields"`
}

type state struct {
	*suite
	role     string
	auth     string
	status   int
	body     []byte
	header   http.Header
	entries  map[string]*tracked
	current  *tracked
	history  []cashentries.HistoryEntry
	baseline map[string]string
}

func (s *state) actAs(role string) error {
	u, err := s.user(role)
	if err != nil {
		return err
	}
	s.role = role
	s.auth, err = bearer(u.ID, users.Role(role))
	return err
}

func (s *state) send(method, path string, body any, header map[string]string) error {
	var rdr io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rdr = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, s.server().URL+api+path, rdr)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", s.auth)
	for k, v := range header {
		req.Header.Set(k, v)
	}
	res, err := s.server().Client().Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	s.body, err = io.ReadAll(res.Body)
	s.status, s.header = res.StatusCode, res.Header
	return err
}

// Clears Kas Lain, test DB.
func (s *state) emptyBook() error {
	ctx := context.Background()
	pool := testutil.Pool(s.t)
	var name string
	if err := pool.QueryRow(ctx, `SELECT current_database()`).Scan(&name); err != nil {
		return err
	}
	if !strings.HasSuffix(name, "test") {
		return fmt.Errorf("refusing to clear %q", name)
	}
	_, err := pool.Exec(ctx, `TRUNCATE cash_entry_history, cash_entries RESTART IDENTITY`)
	return err
}

// Maps labels to direction keys.
func directionKey(label string) cashentries.Direction {
	switch label {
	case "Masuk":
		return cashentries.DirectionIn
	case "Keluar":
		return cashentries.DirectionOut
	}
	return cashentries.Direction(label)
}

func validInput() map[string]string {
	return map[string]string{
		"entryDate": "2026-09-15", "direction": "out",
		"category": "Sewa Kantor", "amount": "4500000", "description": "Sewa September",
	}
}

func (s *state) expect(code int) error {
	if s.status != code {
		return fmt.Errorf("want %d got %d body=%s", code, s.status, s.body)
	}
	return nil
}

// Tracks the answered entry.
func (s *state) remember() (cashentries.Entry, error) {
	var e cashentries.Entry
	if err := json.Unmarshal(s.body, &e); err != nil {
		return e, fmt.Errorf("decode entry: %w body=%s", err, s.body)
	}
	t := s.entries[e.Description]
	if t == nil || t.id != e.ID {
		t = &tracked{id: e.ID}
		s.entries[e.Description] = t
	}
	t.seen = e.RowVersion
	s.current = t
	return e, nil
}

func (s *state) postInput(in map[string]string) error {
	if err := s.send(http.MethodPost, "/cash-entries/", in, nil); err != nil {
		return err
	}
	if s.status == http.StatusCreated {
		_, err := s.remember()
		return err
	}
	return nil
}

func (s *state) record(dir, amount, date, category, desc string) error {
	return s.postInput(map[string]string{
		"entryDate": date, "direction": string(directionKey(dir)),
		"category": category, "amount": amount, "description": desc,
	})
}

func (s *state) recordOK(dir, amount, date, category, desc string) error {
	if err := s.record(dir, amount, date, category, desc); err != nil {
		return err
	}
	return s.expect(http.StatusCreated)
}

// Records rows as superadmin.
func (s *state) entriesExist(tbl *godog.Table) error {
	prev, prevAuth := s.role, s.auth
	if err := s.actAs("superadmin"); err != nil {
		return err
	}
	for _, row := range tbl.Rows[1:] {
		c := row.Cells
		if err := s.recordOK(c[1].Value, c[3].Value, c[0].Value, c[2].Value, c[4].Value); err != nil {
			return err
		}
	}
	s.role, s.auth = prev, prevAuth
	return nil
}

func (s *state) postWith(field, value string) error {
	in := validInput()
	in[field] = unescape(value)
	return s.postInput(in)
}

func (s *state) postWithRepeat(field, chunk string, n int) error {
	return s.postWith(field, strings.Repeat(chunk, n))
}

func (s *state) postWithout(field string) error {
	in := validInput()
	delete(in, field)
	return s.postInput(in)
}

func (s *state) statusIs(code int) error { return s.expect(code) }

func (s *state) readProblem() (problem, error) {
	var p problem
	err := json.Unmarshal(s.body, &p)
	return p, err
}

func (s *state) fieldRefused(field string) error {
	if err := s.expect(http.StatusUnprocessableEntity); err != nil {
		return err
	}
	p, err := s.readProblem()
	if err != nil {
		return err
	}
	if p.Fields[field] == "" {
		return fmt.Errorf("no %s field error body=%s", field, s.body)
	}
	return nil
}

func (s *state) fieldMessage(field, msg string) error {
	if err := s.fieldRefused(field); err != nil {
		return err
	}
	p, _ := s.readProblem()
	if p.Fields[field] != msg {
		return fmt.Errorf("want %q got %q", msg, p.Fields[field])
	}
	return nil
}

func (s *state) problemCode(code string) error {
	p, err := s.readProblem()
	if err != nil {
		return err
	}
	if p.Code != code {
		return fmt.Errorf("want code %q got %q body=%s", code, p.Code, s.body)
	}
	return nil
}

// listed finds the current entry, nil when gone.
func (s *state) listed() (json.RawMessage, error) {
	if err := s.list("limit=200"); err != nil {
		return nil, err
	}
	if err := s.expect(http.StatusOK); err != nil {
		return nil, err
	}
	var rows []json.RawMessage
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return nil, err
	}
	for _, raw := range rows {
		var e cashentries.Entry
		if err := json.Unmarshal(raw, &e); err != nil {
			return nil, err
		}
		if e.ID == s.current.id {
			return raw, nil
		}
	}
	return nil, nil
}

func (s *state) entryGone() error {
	raw, err := s.listed()
	if err == nil && raw != nil {
		return fmt.Errorf("the book still lists %s", raw)
	}
	return err
}

func (s *state) storedField(field, want string) error {
	raw, err := s.listed()
	if err != nil {
		return err
	}
	if raw == nil {
		return fmt.Errorf("the book misses entry %d", s.current.id)
	}
	var e map[string]any
	if err := json.Unmarshal(raw, &e); err != nil {
		return err
	}
	if got := fmt.Sprint(e[field]); got != want {
		return fmt.Errorf("%s want %q got %q", field, want, got)
	}
	return nil
}

func (s *state) bookCount(want int) error {
	var n int
	if err := testutil.Pool(s.t).QueryRow(context.Background(), `SELECT COUNT(*) FROM cash_entries`).Scan(&n); err != nil {
		return err
	}
	if n != want {
		return fmt.Errorf("want %d entries got %d", want, n)
	}
	return nil
}

func (s *state) pick(desc string) error {
	t := s.entries[desc]
	if t == nil {
		return fmt.Errorf("unknown entry %q", desc)
	}
	s.current = t
	return nil
}

func (s *state) path() string { return "/cash-entries/" + strconv.FormatInt(s.current.id, 10) }

// edit sends a field change.
func (s *state) edit(field, value, ifMatch string) error {
	raw, err := s.listed()
	// A refused reader edits blind.
	if err != nil && s.status != http.StatusForbidden {
		return err
	}
	in := validInput()
	if raw != nil {
		var e cashentries.Entry
		if err := json.Unmarshal(raw, &e); err != nil {
			return err
		}
		in = map[string]string{
			"entryDate": e.EntryDate, "direction": string(e.Direction),
			"category": e.Category, "amount": e.Amount, "description": e.Description,
		}
	}
	if field != "" {
		in[field] = value
	}
	var header map[string]string
	switch ifMatch {
	case "seen":
		header = map[string]string{"If-Match": strconv.Itoa(int(s.current.seen))}
	case "quoted":
		header = map[string]string{"If-Match": `"` + strconv.Itoa(int(s.current.seen)) + `"`}
	case "none":
	default:
		header = map[string]string{"If-Match": unescape(ifMatch)}
	}
	if err := s.send(http.MethodPut, s.path(), in, header); err != nil {
		return err
	}
	if s.status == http.StatusOK {
		_, err := s.remember()
		return err
	}
	return nil
}

func (s *state) editSeen(field, value string) error { return s.edit(field, value, "seen") }

func (s *state) editHeader(field, value, header string) error {
	return s.edit(field, value, header)
}

// othersEdit bumps the version unseen.
func (s *state) othersEdit(field, value string) error {
	seen := s.current.seen
	prev, prevAuth := s.role, s.auth
	if err := s.actAs("finance"); err != nil {
		return err
	}
	var v int32
	if err := testutil.Pool(s.t).QueryRow(context.Background(),
		`SELECT row_version FROM cash_entries WHERE id = $1`, s.current.id).Scan(&v); err != nil {
		return err
	}
	s.current.seen = v
	if err := s.edit(field, value, "seen"); err != nil {
		return err
	}
	if err := s.expect(http.StatusOK); err != nil {
		return err
	}
	s.current.seen = seen
	s.role, s.auth = prev, prevAuth
	return nil
}

func (s *state) deleteEntry() error { return s.send(http.MethodDelete, s.path(), nil, nil) }

func (s *state) list(query string) error {
	return s.send(http.MethodGet, "/cash-entries/?"+query, nil, nil)
}

func (s *state) totalHeader(want int) error {
	if got := s.header.Get("X-Total-Count"); got != strconv.Itoa(want) {
		return fmt.Errorf("X-Total-Count want %d got %q", want, got)
	}
	return nil
}

func splitList(s string) []string {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	parts := strings.Split(s, ",")
	for i := range parts {
		parts[i] = strings.TrimSpace(parts[i])
	}
	return parts
}

func (s *state) listShows(want string) error {
	if err := s.expect(http.StatusOK); err != nil {
		return err
	}
	var rows []cashentries.Entry
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	got := make([]string, len(rows))
	for i, r := range rows {
		got[i] = r.Description
	}
	if strings.Join(got, ", ") != strings.Join(splitList(want), ", ") {
		return fmt.Errorf("want [%s] got [%s]", want, strings.Join(got, ", "))
	}
	return nil
}

func (s *state) summary(query string) error {
	return s.send(http.MethodGet, "/cash-entries/summary?"+query, nil, nil)
}

func (s *state) summaryReads(in, out, net string) error {
	if err := s.expect(http.StatusOK); err != nil {
		return err
	}
	var sum cashentries.Summary
	if err := json.Unmarshal(s.body, &sum); err != nil {
		return err
	}
	want := cashentries.Summary{TotalIn: in, TotalOut: out, Net: net}
	if sum != want {
		return fmt.Errorf("want %+v got %+v", want, sum)
	}
	return nil
}

func (s *state) categories() error {
	return s.send(http.MethodGet, "/cash-entries/categories", nil, nil)
}

func (s *state) categoriesAre(want string) error {
	if err := s.expect(http.StatusOK); err != nil {
		return err
	}
	var got []string
	if err := json.Unmarshal(s.body, &got); err != nil {
		return err
	}
	if strings.Join(got, ", ") != strings.Join(splitList(want), ", ") {
		return fmt.Errorf("want [%s] got [%s]", want, strings.Join(got, ", "))
	}
	return nil
}

func (s *state) readHistory() error {
	if err := s.send(http.MethodGet, s.path()+"/history", nil, nil); err != nil {
		return err
	}
	s.history = nil
	if s.status == http.StatusOK {
		return json.Unmarshal(s.body, &s.history)
	}
	return nil
}

func (s *state) historyActions(want string) error {
	if err := s.expect(http.StatusOK); err != nil {
		return err
	}
	got := make([]string, len(s.history))
	for i, h := range s.history {
		got[i] = string(h.Action)
	}
	if strings.Join(got, ", ") != strings.Join(splitList(want), ", ") {
		return fmt.Errorf("want [%s] got [%s]", want, strings.Join(got, ", "))
	}
	return nil
}

func (s *state) historyRow(n int) (cashentries.HistoryEntry, error) {
	if n < 1 || n > len(s.history) {
		return cashentries.HistoryEntry{}, fmt.Errorf("no history row %d of %d", n, len(s.history))
	}
	return s.history[n-1], nil
}

func valuesField(v *cashentries.EntryValues, field string) string {
	switch field {
	case "entryDate":
		return v.EntryDate
	case "direction":
		return string(v.Direction)
	case "category":
		return v.Category
	case "amount":
		return v.Amount
	}
	return v.Description
}

// Checks a before or after value.
func (s *state) historySide(n int, side string, tbl *godog.Table) error {
	h, err := s.historyRow(n)
	if err != nil {
		return err
	}
	v := h.After
	if side == "before" {
		v = h.Before
	}
	if v == nil {
		return fmt.Errorf("history row %d has no %s", n, side)
	}
	for _, row := range tbl.Rows {
		field, want := row.Cells[0].Value, row.Cells[1].Value
		if got := valuesField(v, field); got != want {
			return fmt.Errorf("row %d %s.%s want %q got %q", n, side, field, want, got)
		}
	}
	return nil
}

func (s *state) historySideEmpty(n int, side string) error {
	h, err := s.historyRow(n)
	if err != nil {
		return err
	}
	if (side == "before" && h.Before != nil) || (side == "after" && h.After != nil) {
		return fmt.Errorf("history row %d %s not empty", n, side)
	}
	return nil
}

func (s *state) historyBy(n int, role string) error {
	h, err := s.historyRow(n)
	if err != nil {
		return err
	}
	u, err := s.user(role)
	if err != nil {
		return err
	}
	if h.ChangedByName != u.Name || h.EntryID != s.current.id {
		return fmt.Errorf("row %d want %s on %d got %s on %d", n, u.Name, s.current.id, h.ChangedByName, h.EntryID)
	}
	return nil
}

func (s *state) createdBy(role string) error {
	raw, err := s.listed()
	if err != nil {
		return err
	}
	if raw == nil {
		return fmt.Errorf("the book misses entry %d", s.current.id)
	}
	var e cashentries.Entry
	if err := json.Unmarshal(raw, &e); err != nil {
		return err
	}
	u, err := s.user(role)
	if err != nil {
		return err
	}
	if e.CreatedByName != u.Name {
		return fmt.Errorf("created by want %s got %s", u.Name, e.CreatedByName)
	}
	return nil
}

func (s *state) deleted(query string) error {
	return s.send(http.MethodGet, "/cash-entries/deleted?"+query, nil, nil)
}

func (s *state) deletedShows(want string) error {
	if err := s.expect(http.StatusOK); err != nil {
		return err
	}
	var rows []cashentries.HistoryEntry
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	got := make([]string, len(rows))
	for i, r := range rows {
		if r.Action != cashentries.ActionDelete || r.Before == nil || r.After != nil {
			return fmt.Errorf("row %d is not a delete: %+v", i, r)
		}
		got[i] = r.Before.Description
	}
	if strings.Join(got, ", ") != strings.Join(splitList(want), ", ") {
		return fmt.Errorf("want [%s] got [%s]", want, strings.Join(got, ", "))
	}
	return nil
}

func (s *state) deleteEach(list string) error {
	for _, d := range splitList(list) {
		if err := s.pick(d); err != nil {
			return err
		}
		if err := s.deleteEntry(); err != nil {
			return err
		}
		if err := s.expect(http.StatusNoContent); err != nil {
			return err
		}
	}
	return nil
}

func (s *state) callRoute(method, route string) error {
	path := strings.ReplaceAll(route, "{id}", strconv.FormatInt(s.current.id, 10))
	var body any
	var header map[string]string
	switch method {
	case http.MethodPost:
		in := validInput()
		in["description"] = "Dicatat oleh " + s.role
		body = in
	case http.MethodPut:
		body = validInput()
		header = map[string]string{"If-Match": strconv.Itoa(int(s.current.seen))}
	}
	return s.send(method, path, body, header)
}

func initScenario(su *suite) func(*godog.ScenarioContext) {
	return func(sc *godog.ScenarioContext) {
		s := &state{suite: su}
		sc.Before(func(ctx context.Context, _ *godog.Scenario) (context.Context, error) {
			s.entries = map[string]*tracked{}
			s.current, s.history, s.baseline = nil, nil, nil
			s.status, s.body, s.header = 0, nil, nil
			return ctx, s.actAs("superadmin")
		})
		sc.Step(`^the cash book is empty$`, s.emptyBook)
		sc.Step(`^I act as (\w+)$`, s.actAs)
		sc.Step(`^these entries exist:$`, s.entriesExist)
		sc.Step(`^I record a (Masuk|Keluar) entry of "([^"]*)" on "([^"]*)" in "([^"]*)" noted "([^"]*)"$`, s.record)
		sc.Step(`^I post an entry with "(\w+)" set to "([^"]*)"$`, s.postWith)
		sc.Step(`^I post an entry with "(\w+)" set to "([^"]*)" repeated (\d+) times$`, s.postWithRepeat)
		sc.Step(`^I post an entry without "(\w+)"$`, s.postWithout)
		sc.Step(`^the response status is (\d+)$`, s.statusIs)
		sc.Step(`^the field "(\w+)" is refused$`, s.fieldRefused)
		sc.Step(`^the field "(\w+)" is refused with "([^"]*)"$`, s.fieldMessage)
		sc.Step(`^the problem code is "([^"]*)"$`, s.problemCode)
		sc.Step(`^the entry stores "(\w+)" as "([^"]*)"$`, s.storedField)
		sc.Step(`^the book holds (\d+) entr(?:y|ies)$`, s.bookCount)
		sc.Step(`^I pick the entry "([^"]*)"$`, s.pick)
		sc.Step(`^I edit "(\w+)" to "([^"]*)" with the version I saw$`, s.editSeen)
		sc.Step(`^I edit "(\w+)" to "([^"]*)" with If-Match "([^"]*)"$`, s.editHeader)
		sc.Step(`^I resave the entry unchanged with the version I saw$`, func() error { return s.edit("", "", "seen") })
		sc.Step(`^someone else edits "(\w+)" to "([^"]*)"$`, s.othersEdit)
		sc.Step(`^I delete the entry$`, s.deleteEntry)
		sc.Step(`^I delete the entries "([^"]*)"$`, s.deleteEach)
		sc.Step(`^the book no longer lists the entry$`, s.entryGone)
		sc.Step(`^I list entries with "([^"]*)"$`, s.list)
		sc.Step(`^X-Total-Count is (\d+)$`, s.totalHeader)
		sc.Step(`^the list shows "([^"]*)"$`, s.listShows)
		sc.Step(`^I read the summary with "([^"]*)"$`, s.summary)
		sc.Step(`^the summary reads Masuk "([^"]*)" Keluar "([^"]*)" selisih "([^"]*)"$`, s.summaryReads)
		sc.Step(`^I read the category suggestions$`, s.categories)
		sc.Step(`^the suggestions are "([^"]*)"$`, s.categoriesAre)
		sc.Step(`^I read the entry history$`, s.readHistory)
		sc.Step(`^the history actions are "([^"]*)"$`, s.historyActions)
		sc.Step(`^history row (\d+) (before|after) reads:$`, s.historySide)
		sc.Step(`^history row (\d+) has no (before|after)$`, s.historySideEmpty)
		sc.Step(`^history row (\d+) was written by (\w+)$`, s.historyBy)
		sc.Step(`^the entry was created by (\w+)$`, s.createdBy)
		sc.Step(`^I list deleted entries with "([^"]*)"$`, s.deleted)
		sc.Step(`^the deleted list shows "([^"]*)"$`, s.deletedShows)
		sc.Step(`^I call (GET|POST|PUT|DELETE) "([^"]*)"$`, s.callRoute)
		s.registerExportSteps(sc)
		s.registerHistorySteps(sc)
	}
}

func TestCashEntryFeatures(t *testing.T) {
	testutil.RequireDB(t)
	su := &suite{t: t, cleaner: testutil.NewCleaner(t), users: map[string]users.User{}}
	// Before cleaner: rows reference users.
	t.Cleanup(func() {
		if _, err := testutil.Pool(t).Exec(context.Background(),
			`TRUNCATE cash_entry_history, cash_entries`); err != nil {
			t.Errorf("clear cash rows: %v", err)
		}
	})
	status := godog.TestSuite{
		ScenarioInitializer: initScenario(su),
		Options: &godog.Options{
			Format:   "pretty",
			Paths:    []string{"features"},
			TestingT: t,
			Strict:   true,
		},
	}.Run()
	if status != 0 {
		t.Fatalf("godog suite failed status=%d", status)
	}
}

// Decodes Go escapes in cells.
func unescape(v string) string {
	if !strings.Contains(v, `\`) {
		return v
	}
	out, err := strconv.Unquote(`"` + v + `"`)
	if err != nil {
		return v
	}
	return out
}
