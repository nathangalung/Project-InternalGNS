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
	"github.com/shopspring/decimal"
	"github.com/xuri/excelize/v2"

	"github.com/nathangalung/internalgns/apps/api/internal/app"
	"github.com/nathangalung/internalgns/apps/api/internal/auth"
	"github.com/nathangalung/internalgns/apps/api/internal/profit"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
	"github.com/nathangalung/internalgns/apps/api/internal/users"
)

const (
	jwtSecret     = "profit-acceptance-secret"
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
		Email:    fmt.Sprintf("profit-accept-%s-%d@test.local", role, time.Now().UnixNano()),
		Name:     "Laba " + role,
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

type state struct {
	*suite
	auth    string
	status  int
	body    []byte
	header  http.Header
	po      int64
	lines   []int64
	clients map[string]int64
	refs    map[int64]string // po id to ref
	rows    []profit.ReportRow
}

func (s *state) actAs(role string) error {
	u, err := s.user(role)
	if err != nil {
		return err
	}
	s.auth, err = bearer(u.ID, users.Role(role))
	return err
}

func (s *state) get(path string) error {
	req, err := http.NewRequest(http.MethodGet, s.server().URL+api+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", s.auth)
	res, err := s.server().Client().Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	s.status, s.header = res.StatusCode, res.Header
	s.body, err = io.ReadAll(res.Body)
	return err
}

func (s *state) statusIs(want int) error {
	if s.status != want {
		return fmt.Errorf("status want %d got %d: %s", want, s.status, s.body)
	}
	return nil
}

// cell reads a named column.
func cell(tbl *godog.Table, row int, name string) string {
	for i, c := range tbl.Rows[0].Cells {
		if c.Value == name {
			return strings.TrimSpace(tbl.Rows[row].Cells[i].Value)
		}
	}
	return ""
}

// place accepts and tracks PO.
func (s *state) place(lines []testutil.POLine) (int64, []int64) {
	ctx := context.Background()
	pool := testutil.Pool(s.t)
	po, ids := testutil.AcceptedPO(s.t, ctx, pool, lines, "")
	var quotation int64
	if err := pool.QueryRow(ctx, `SELECT quotation_id FROM purchase_orders WHERE id = $1`, po).Scan(&quotation); err != nil {
		s.t.Fatalf("read quotation: %v", err)
	}
	s.cleaner.Quotation(quotation)
	rows, err := pool.Query(ctx, `SELECT offered_item_id FROM purchase_order_items WHERE po_id = $1 AND offered_item_id IS NOT NULL`, po)
	if err != nil {
		s.t.Fatalf("read items: %v", err)
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			s.t.Fatalf("scan item: %v", err)
		}
		s.cleaner.Item(id)
	}
	return po, ids
}

func (s *state) poWith(tracked bool) func(*godog.Table) error {
	return func(table *godog.Table) error {
		var lines []testutil.POLine
		for r := 1; r < len(table.Rows); r++ {
			lines = append(lines, testutil.POLine{
				Name: cell(table, r, "name"), Kind: cell(table, r, "kind"),
				Qty: cell(table, r, "qty"), Price: cell(table, r, "price"), Cost: cell(table, r, "cost"),
			})
		}
		s.po, s.lines = s.place(lines)
		if tracked {
			return nil
		}
		_, err := testutil.Pool(s.t).Exec(context.Background(),
			`UPDATE purchase_orders SET purchase_tracked = FALSE WHERE id = $1`, s.po)
		return err
	}
}

// receive records a received nota.
func (s *state) receive(line int64, qty, price, shipping string) {
	ctx := context.Background()
	pool := testutil.Pool(s.t)
	var item int64
	if err := pool.QueryRow(ctx, `SELECT offered_item_id FROM purchase_order_items WHERE id = $1`, line).Scan(&item); err != nil {
		s.t.Fatalf("read line item: %v", err)
	}
	if shipping == "" {
		shipping = "0"
	}
	testutil.RecordPurchase(s.t, ctx, pool, "received", []testutil.PurchaseLine{{
		ItemID: item, Qty: qty, Price: price, ShippingShare: shipping, PoItemID: line, PoQty: qty,
	}})
}

func (s *state) lineReceived(n int, qty, price, shipping string) error {
	if n < 1 || n > len(s.lines) {
		return fmt.Errorf("no line %d", n)
	}
	s.receive(s.lines[n-1], qty, price, shipping)
	return nil
}

func (s *state) readPO() error {
	return s.get("/profit/purchase-orders/" + strconv.FormatInt(s.po, 10))
}

func (s *state) poProfit() (profit.POProfit, error) {
	var p profit.POProfit
	if err := s.statusIs(http.StatusOK); err != nil {
		return p, err
	}
	return p, json.Unmarshal(s.body, &p)
}

func (s *state) profitIs(label string, covered, total int) error {
	p, err := s.poProfit()
	if err != nil {
		return err
	}
	if got := profit.LabelOf(p.IsActual); got != label || p.LinesCovered != covered || p.LinesTotal != total {
		return fmt.Errorf("want %s %d of %d got %s %d of %d", label, covered, total, got, p.LinesCovered, p.LinesTotal)
	}
	return nil
}

// sameMoney compares decimal strings.
func sameMoney(name, want, got string) error {
	w, err := decimal.NewFromString(want)
	if err != nil {
		return err
	}
	g, err := decimal.NewFromString(got)
	if err != nil {
		return fmt.Errorf("%s %q: %w", name, got, err)
	}
	if !w.Equal(g) {
		return fmt.Errorf("%s want %s got %s", name, want, got)
	}
	return nil
}

func (s *state) profitReads(sales, cost, prof, margin string) error {
	p, err := s.poProfit()
	if err != nil {
		return err
	}
	if p.MarginPct == nil {
		return fmt.Errorf("no margin")
	}
	for _, c := range [][3]string{
		{"sales", sales, p.SalesValue}, {"cost", cost, p.Cost}, {"profit", prof, p.Profit}, {"margin", margin, *p.MarginPct},
	} {
		if err := sameMoney(c[0], c[1], c[2]); err != nil {
			return err
		}
	}
	return nil
}

// client adds a scenario client.
func (s *state) client(name string) (int64, error) {
	if id, ok := s.clients[name]; ok {
		return id, nil
	}
	var id int64
	err := testutil.Pool(s.t).QueryRow(context.Background(), `
		INSERT INTO company_client (number, name, country_code, created_by, updated_by)
		VALUES (fn_next_client_number(), $1, 'IDN', 1, 1) RETURNING id`,
		fmt.Sprintf("Laba %s %d", name, time.Now().UnixNano())).Scan(&id)
	if err != nil {
		return 0, err
	}
	s.cleaner.Client(id)
	s.clients[name] = id
	return id, nil
}

func (s *state) posExist(table *godog.Table) error {
	for r := 1; r < len(table.Rows); r++ {
		ref := cell(table, r, "ref")
		k, err := s.client(cell(table, r, "client"))
		if err != nil {
			return err
		}
		po, lines := s.place([]testutil.POLine{{Name: "Laba Laporan " + ref, Qty: "10", Price: "10000", Cost: "5000"}})
		if _, err := testutil.Pool(s.t).Exec(context.Background(), `
			UPDATE purchase_orders SET company_client_id = $2, po_date = $3::date, status = $4, po_number = $5
			 WHERE id = $1`, po, k, cell(table, r, "date"), cell(table, r, "status"),
			fmt.Sprintf("LABA-%s-%d", ref, po)); err != nil {
			return err
		}
		if price := cell(table, r, "received"); price != "" {
			s.receive(lines[0], "10", price, cell(table, r, "shipping"))
		}
		s.refs[po] = ref
	}
	return nil
}

func (s *state) reportPath(path, name, query string) error {
	k, ok := s.clients[name]
	if !ok {
		return fmt.Errorf("no client %s", name)
	}
	q := "clientId=" + strconv.FormatInt(k, 10)
	if query != "" {
		q += "&" + query
	}
	return s.get(path + "?" + q)
}

func (s *state) report(name, query string) error {
	if err := s.reportPath("/profit/report", name, query); err != nil {
		return err
	}
	if err := s.statusIs(http.StatusOK); err != nil {
		return err
	}
	s.rows = nil
	return json.Unmarshal(s.body, &s.rows)
}

func (s *state) reportShows(want string) error {
	got := make([]string, len(s.rows))
	for i, r := range s.rows {
		got[i] = s.refs[r.PoID]
	}
	var refs []string
	for p := range strings.SplitSeq(want, ",") {
		if p = strings.TrimSpace(p); p != "" {
			refs = append(refs, p)
		}
	}
	if strings.Join(got, ", ") != strings.Join(refs, ", ") {
		return fmt.Errorf("want [%s] got [%s]", strings.Join(refs, ", "), strings.Join(got, ", "))
	}
	return nil
}

func (s *state) totalIs(want string) error {
	if got := s.header.Get("X-Total-Count"); got != want {
		return fmt.Errorf("X-Total-Count want %s got %s", want, got)
	}
	return nil
}

func (s *state) summaryOf() (profit.ReportSummary, error) {
	var sum profit.ReportSummary
	if err := s.statusIs(http.StatusOK); err != nil {
		return sum, err
	}
	return sum, json.Unmarshal(s.body, &sum)
}

func (s *state) totalsMatch() error {
	sum, err := s.summaryOf()
	if err != nil {
		return err
	}
	var sales, prof decimal.Decimal
	var actual int64
	for _, r := range s.rows {
		for _, add := range []struct {
			into *decimal.Decimal
			v    string
		}{{&sales, r.SalesValue}, {&prof, r.Profit}} {
			*add.into = add.into.Add(decimal.RequireFromString(add.v))
		}
		if r.IsActual {
			actual++
		}
	}
	for _, c := range []struct {
		name string
		want decimal.Decimal
		got  string
	}{
		{"sales", sales, sum.SalesValue}, {"profit", prof, sum.Profit},
	} {
		if err := sameMoney(c.name, c.want.String(), c.got); err != nil {
			return err
		}
	}
	if sum.ActualCount != actual || sum.EstimateCount != int64(len(s.rows))-actual {
		return fmt.Errorf("counts want %d and %d got %d and %d", actual, int64(len(s.rows))-actual, sum.ActualCount, sum.EstimateCount)
	}
	return nil
}

func (s *state) summaryReads(sales, prof, margin string, actual, estimate int64) error {
	sum, err := s.summaryOf()
	if err != nil {
		return err
	}
	if sum.MarginPct == nil || *sum.MarginPct != margin || sum.SalesValue != sales || sum.Profit != prof {
		return fmt.Errorf("summary got %+v", sum)
	}
	if sum.ActualCount != actual || sum.EstimateCount != estimate {
		return fmt.Errorf("counts got %d Aktual %d Estimasi", sum.ActualCount, sum.EstimateCount)
	}
	return nil
}

func (s *state) exportCarries() error {
	if err := s.statusIs(http.StatusOK); err != nil {
		return err
	}
	book, err := excelize.OpenReader(bytes.NewReader(s.body))
	if err != nil {
		return err
	}
	defer func() { _ = book.Close() }()
	sheet, err := book.GetRows("Laporan Laba", excelize.Options{RawCellValue: true})
	if err != nil {
		return err
	}
	if len(sheet) != len(s.rows)+1 {
		return fmt.Errorf("export rows want %d got %d", len(s.rows), len(sheet)-1)
	}
	for i, r := range s.rows {
		got := sheet[i+1]
		if got[0] != *r.PoNumber || got[11] != profit.LabelOf(r.IsActual) {
			return fmt.Errorf("export row %d got %v for %s", i, got, *r.PoNumber)
		}
		if err := sameMoney("Laba Terkini", r.Profit, got[9]); err != nil {
			return err
		}
	}
	return nil
}

func initScenario(su *suite) func(*godog.ScenarioContext) {
	return func(sc *godog.ScenarioContext) {
		s := &state{suite: su}
		sc.Before(func(ctx context.Context, _ *godog.Scenario) (context.Context, error) {
			s.po, s.lines, s.rows = 0, nil, nil
			s.clients, s.refs = map[string]int64{}, map[int64]string{}
			s.status, s.body, s.header = 0, nil, nil
			return ctx, s.actAs("superadmin")
		})
		sc.Step(`^I act as (\w+)$`, s.actAs)
		sc.Step(`^an old PO with these lines:$`, s.poWith(false))
		sc.Step(`^a PO with these lines:$`, s.poWith(true))
		sc.Step(`^line (\d+) is received ([\d.]+) at "([^"]*)" with shipping "([^"]*)"$`, s.lineReceived)
		sc.Step(`^I read the profit of the PO$`, s.readPO)
		sc.Step(`^the response status is (\d+)$`, s.statusIs)
		sc.Step(`^the profit is "(Aktual|Estimasi)" with (\d+) of (\d+) lines covered$`, s.profitIs)
		sc.Step(`^the profit reads sales "([^"]*)" cost "([^"]*)" profit "([^"]*)" margin "([^"]*)"$`, s.profitReads)
		sc.Step(`^I call GET "([^"]*)"$`, s.get)
		sc.Step(`^these POs exist:$`, s.posExist)
		sc.Step(`^I read the report for "(\w+)" with "([^"]*)"$`, s.report)
		sc.Step(`^I read the report summary for "(\w+)" with "([^"]*)"$`, func(name, query string) error {
			return s.reportPath("/profit/report/summary", name, query)
		})
		sc.Step(`^I export the report for "(\w+)" with "([^"]*)"$`, func(name, query string) error {
			return s.reportPath("/profit/report/export.xlsx", name, query)
		})
		sc.Step(`^the report shows "([^"]*)"$`, s.reportShows)
		sc.Step(`^X-Total-Count is (\d+)$`, s.totalIs)
		sc.Step(`^the summary totals match the rows$`, s.totalsMatch)
		sc.Step(`^the summary reads sales "([^"]*)" profit "([^"]*)" margin "([^"]*)" with (\d+) actual and (\d+) estimated$`, s.summaryReads)
		sc.Step(`^the export carries the same rows$`, s.exportCarries)
	}
}

func TestProfitFeatures(t *testing.T) {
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
