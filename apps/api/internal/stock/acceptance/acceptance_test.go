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
	"github.com/nathangalung/internalgns/apps/api/internal/stock"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
	"github.com/nathangalung/internalgns/apps/api/internal/users"
)

const (
	jwtSecret = "stock-acceptance-secret"
	api       = "/api/v1"
	unit      = testutil.FixtureUnitID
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
		Email:    fmt.Sprintf("stock-accept-%s-%d@test.local", role, time.Now().UnixNano()),
		Name:     "Stok " + role,
		Password: rand.Text(), // never logs in
		Role:     users.Role(role),
	}, 1)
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

type problem struct {
	Detail string            `json:"detail"`
	Code   string            `json:"code"`
	Fields map[string]string `json:"fields"`
}

type state struct {
	*suite
	auth   string
	status int
	body   []byte
	items  map[string]int64
	lines  map[string]int64
	last   int64
}

func (s *state) actAs(role string) error {
	u, err := s.user(role)
	if err != nil {
		return err
	}
	s.auth, err = bearer(u.ID, users.Role(role))
	return err
}

func (s *state) send(method, path string, body any) error {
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
	res, err := s.server().Client().Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	s.body, err = io.ReadAll(res.Body)
	s.status = res.StatusCode
	return err
}

func (s *state) statusIs(code int) error {
	if s.status != code {
		return fmt.Errorf("want %d got %d body=%s", code, s.status, s.body)
	}
	return nil
}

func (s *state) item(name string) (int64, error) {
	id, ok := s.items[name]
	if !ok {
		return 0, fmt.Errorf("unknown product %q", name)
	}
	return id, nil
}

func (s *state) product(kind string) func(string) error {
	return func(name string) error {
		var id int64
		if err := testutil.Pool(s.t).QueryRow(context.Background(), `
			INSERT INTO items (name, default_unit_id, kind, created_by, updated_by)
			VALUES ($1, $2, $3, 1, 1) RETURNING id`, name, unit, kind).Scan(&id); err != nil {
			return err
		}
		s.cleaner.Item(id)
		s.items[name] = id
		s.last = id
		return nil
	}
}

func (s *state) recordOpening(qty, cost, name string) error {
	id, err := s.item(name)
	if err != nil {
		return err
	}
	return s.send(http.MethodPost, "/stock/opening", stock.OpeningInput{ItemID: id, UnitID: unit, Qty: qty, UnitCost: cost})
}

func (s *state) hasOpening(name, qty, cost string) error {
	if err := s.recordOpening(qty, cost, name); err != nil {
		return err
	}
	return s.statusIs(http.StatusCreated)
}

func (s *state) productWithOpening(name, qty, cost string) error {
	if err := s.product("goods")(name); err != nil {
		return err
	}
	return s.hasOpening(name, qty, cost)
}

// balance reads the ledger sum.
func (s *state) balance(name string) (string, string, error) {
	id, err := s.item(name)
	if err != nil {
		return "", "", err
	}
	var qty, value string
	err = testutil.Pool(s.t).QueryRow(context.Background(), `SELECT COALESCE(SUM(qty), 0)::text,
		COALESCE(SUM(amount), 0)::text FROM stock_movements WHERE item_id = $1 AND unit_id = $2`, id, unit).Scan(&qty, &value)
	return qty, value, err
}

func (s *state) holds(name, qty, value string) error {
	gotQty, gotValue, err := s.balance(name)
	if err != nil {
		return err
	}
	if gotQty != qty || gotValue != value {
		return fmt.Errorf("%s holds %s worth %s, want %s worth %s", name, gotQty, gotValue, qty, value)
	}
	return nil
}

func (s *state) noStock(name string) error {
	return s.holds(name, "0", "0")
}

func (s *state) count(name, counted, expected string, cost *string, reason string) error {
	id, err := s.item(name)
	if err != nil {
		return err
	}
	return s.send(http.MethodPost, "/stock/adjustments", stock.AdjustInput{
		ItemID: id, UnitID: unit, ExpectedQty: expected, CountedQty: counted, Reason: reason, UnitCost: cost,
	})
}

func (s *state) countPlain(name, counted, expected, reason string) error {
	return s.count(name, counted, expected, nil, reason)
}

func (s *state) countWithCost(name, counted, expected, cost, reason string) error {
	return s.count(name, counted, expected, &cost, reason)
}

func (s *state) problem() (problem, error) {
	var p problem
	err := json.Unmarshal(s.body, &p)
	return p, err
}

func (s *state) fieldSays(field, want string) error {
	if err := s.statusIs(http.StatusUnprocessableEntity); err != nil {
		return err
	}
	p, err := s.problem()
	if err != nil {
		return err
	}
	if !strings.Contains(p.Fields[field], want) {
		return fmt.Errorf("%s says %q, want %q", field, p.Fields[field], want)
	}
	return nil
}

func (s *state) problemSays(want string) error {
	p, err := s.problem()
	if err != nil {
		return err
	}
	if !strings.Contains(p.Detail, want) {
		return fmt.Errorf("detail %q lacks %q", p.Detail, want)
	}
	return nil
}

func (s *state) problemCode(want string) error {
	p, err := s.problem()
	if err != nil {
		return err
	}
	if p.Code != want {
		return fmt.Errorf("code %q, want %q", p.Code, want)
	}
	return nil
}

func (s *state) movementAmount(want string) error {
	var m stock.Movement
	if err := json.Unmarshal(s.body, &m); err != nil {
		return err
	}
	if m.Amount != want {
		return fmt.Errorf("amount %s, want %s", m.Amount, want)
	}
	return nil
}

func (s *state) acceptedPO(qty, name string) error {
	ctx, pool := context.Background(), testutil.Pool(s.t)
	_, lines := testutil.AcceptedPO(s.t, ctx, pool, []testutil.POLine{{Name: name, Qty: qty, Price: "2500", Cost: "1500"}}, "")
	var quotation, item int64
	if err := pool.QueryRow(ctx, `SELECT po.quotation_id, pi.offered_item_id FROM purchase_orders po
		JOIN purchase_order_items pi ON pi.po_id = po.id WHERE pi.id = $1`, lines[0]).Scan(&quotation, &item); err != nil {
		return err
	}
	s.cleaner.Quotation(quotation)
	s.cleaner.Item(item)
	s.items[name], s.lines[name] = item, lines[0]
	return nil
}

func (s *state) move(path string) func(string, string) error {
	return func(qty, name string) error {
		line, ok := s.lines[name]
		if !ok {
			return fmt.Errorf("unknown PO line %q", name)
		}
		return s.send(http.MethodPost, path, stock.TakeInput{PoItemID: line, Qty: qty})
	}
}

func (s *state) lineTaken(name, want string) error {
	var got string
	if err := testutil.Pool(s.t).QueryRow(context.Background(), `SELECT trim_scale(taken_qty)::text
		FROM fn_po_line_coverage((SELECT po_id FROM purchase_order_items WHERE id = $1)) WHERE line_id = $1`,
		s.lines[name]).Scan(&got); err != nil {
		return err
	}
	if got != want {
		return fmt.Errorf("%s taken %s, want %s", name, got, want)
	}
	return nil
}

func (s *state) call(method, route string) error {
	route = strings.ReplaceAll(route, "{key}", fmt.Sprintf("%d/%d", s.last, unit))
	var body any
	if method != http.MethodGet {
		body = map[string]any{}
	}
	return s.send(method, route, body)
}

func initScenario(su *suite) func(*godog.ScenarioContext) {
	return func(sc *godog.ScenarioContext) {
		s := &state{suite: su}
		sc.Before(func(ctx context.Context, _ *godog.Scenario) (context.Context, error) {
			s.items, s.lines, s.last, s.status, s.body = map[string]int64{}, map[string]int64{}, 0, 0, nil
			return ctx, nil
		})
		sc.Step(`^I act as (\w+)$`, s.actAs)
		sc.Step(`^a goods product "([^"]+)"$`, s.product("goods"))
		sc.Step(`^a service product "([^"]+)"$`, s.product("service"))
		sc.Step(`^a goods product "([^"]+)" with opening stock of "([^"]+)" at "([^"]+)"$`, s.productWithOpening)
		sc.Step(`^"([^"]+)" has opening stock of "([^"]+)" at "([^"]+)"$`, s.hasOpening)
		sc.Step(`^I record opening stock of "([^"]+)" at "([^"]+)" for "([^"]+)"$`, s.recordOpening)
		sc.Step(`^the response status is (\d+)$`, s.statusIs)
		sc.Step(`^"([^"]+)" holds "([^"]+)" worth "([^"]+)"$`, s.holds)
		sc.Step(`^"([^"]+)" has no stock$`, s.noStock)
		sc.Step(`^the problem says "([^"]+)"$`, s.problemSays)
		sc.Step(`^the problem code is "([^"]+)"$`, s.problemCode)
		sc.Step(`^the field "([^"]+)" says "([^"]+)"$`, s.fieldSays)
		sc.Step(`^I count "([^"]+)" at "([^"]+)" expecting "([^"]+)" because "([^"]+)"$`, s.countPlain)
		sc.Step(`^I count "([^"]+)" at "([^"]+)" expecting "([^"]+)" with unit cost "([^"]+)" because "([^"]+)"$`, s.countWithCost)
		sc.Step(`^the movement amount is "([^"]+)"$`, s.movementAmount)
		sc.Step(`^an accepted PO needing "([^"]+)" of "([^"]+)"$`, s.acceptedPO)
		sc.Step(`^I take "([^"]+)" from stock for "([^"]+)"$`, s.move("/stock/takes"))
		sc.Step(`^I return "([^"]+)" to stock from "([^"]+)"$`, s.move("/stock/returns"))
		sc.Step(`^the PO line "([^"]+)" has taken "([^"]+)"$`, s.lineTaken)
		sc.Step(`^I call (GET|POST) "([^"]+)"$`, s.call)
	}
}

func TestStockFeatures(t *testing.T) {
	testutil.RequireDB(t)
	su := &suite{t: t, cleaner: testutil.NewCleaner(t), users: map[string]users.User{}}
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
