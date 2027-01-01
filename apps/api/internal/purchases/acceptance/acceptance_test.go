package acceptance_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/cucumber/godog"
	"github.com/golang-jwt/jwt/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/app"
	"github.com/nathangalung/internalgns/apps/api/internal/auth"
	"github.com/nathangalung/internalgns/apps/api/internal/purchases"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
	"github.com/nathangalung/internalgns/apps/api/internal/users"
)

const (
	jwtSecret = "purchase-acceptance-secret"
	api       = "/api/v1"
)

// suite holds role users, router.
type suite struct {
	t       *testing.T
	cleaner *testutil.Cleaner
	users   map[string]users.User
	srv     *httptest.Server
}

func (s *suite) token(role string) (string, error) {
	u, ok := s.users[role]
	if !ok {
		var err error
		u, err = users.NewRepo(testutil.Pool(s.t), testutil.Store(s.t)).Create(context.Background(), users.CreateUserRequest{
			Email:    fmt.Sprintf("buy-accept-%s-%d@test.local", role, time.Now().UnixNano()),
			Name:     "Beli " + role,
			Password: rand.Text(), // never logs in
			Role:     users.Role(role),
		}, 1)
		if err != nil {
			return "", fmt.Errorf("create %s user: %w", role, err)
		}
		s.cleaner.User(u.ID)
		s.users[role] = u
	}
	now := time.Now()
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, auth.Claims{
		Role:           u.Role,
		SessionVersion: 1,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    "internalgns-api",
			Subject:   strconv.FormatInt(u.ID, 10),
			IssuedAt:  jwt.NewNumericDate(now),
			NotBefore: jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
		},
	}).SignedString([]byte(jwtSecret))
	return "Bearer " + signed, err
}

type problem struct {
	Detail string            `json:"detail"`
	Code   string            `json:"code"`
	Fields map[string]string `json:"fields"`
}

// A scenario's named PO line.
type poLine struct {
	po, line, item int64
}

type state struct {
	*suite
	auth, admin string
	status      int
	body        []byte
	vendors     map[string]int64
	lines       map[string]poLine
	purchases   map[string]*purchases.Purchase
}

func (s *state) actAs(role string) (err error) {
	s.auth, err = s.token(role)
	return err
}

// do sends a request.
func (s *state) do(auth, method, path string, body any, ifMatch int32) (int, []byte, error) {
	var rdr io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return 0, nil, err
		}
		rdr = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, s.srv.URL+api+path, rdr)
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", auth)
	if ifMatch >= 0 {
		req.Header.Set("If-Match", strconv.Itoa(int(ifMatch)))
	}
	res, err := s.srv.Client().Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer res.Body.Close()
	out, err := io.ReadAll(res.Body)
	return res.StatusCode, out, err
}

// send records the response.
func (s *state) send(method, path string, body any, ifMatch int32) (err error) {
	s.status, s.body, err = s.do(s.auth, method, path, body, ifMatch)
	return err
}

// read fetches as superadmin.
func (s *state) read(path string, out any) error {
	code, body, err := s.do(s.admin, http.MethodGet, path, nil, -1)
	if err != nil {
		return err
	}
	if code != http.StatusOK {
		return fmt.Errorf("GET %s: %d %s", path, code, body)
	}
	return json.Unmarshal(body, out)
}

func (s *state) purchase(alias string) (*purchases.Purchase, error) {
	p := s.purchases[alias]
	if p == nil {
		return nil, fmt.Errorf("unknown purchase %q", alias)
	}
	return p, nil
}

// fresh reloads a nota.
func (s *state) fresh(alias string) (*purchases.Purchase, error) {
	p, err := s.purchase(alias)
	if err != nil {
		return nil, err
	}
	var got purchases.Purchase
	if err := s.read("/purchases/"+strconv.FormatInt(p.ID, 10), &got); err != nil {
		return nil, err
	}
	return &got, nil
}

func (s *state) line(name string) (poLine, error) {
	l, ok := s.lines[name]
	if !ok {
		return l, fmt.Errorf("unknown product %q", name)
	}
	return l, nil
}

func sameDec(got, want string) bool {
	g, ok1 := new(big.Rat).SetString(got)
	w, ok2 := new(big.Rat).SetString(want)
	return ok1 && ok2 && g.Cmp(w) == 0
}

func expectDec(what, got, want string) error {
	if !sameDec(got, want) {
		return fmt.Errorf("%s want %s got %s", what, want, got)
	}
	return nil
}

func (s *state) vendorExists(name string) error {
	var id int64
	if err := testutil.Pool(s.t).QueryRow(context.Background(), `
		INSERT INTO vendors (name, phone, created_by, updated_by) VALUES ($1, '081234567890', 1, 1) RETURNING id`,
		fmt.Sprintf("%s %d", name, time.Now().UnixNano())).Scan(&id); err != nil {
		return err
	}
	s.cleaner.Vendor(id)
	s.vendors[name] = id
	return nil
}

func (s *state) poNeeds(qty, name, kind, cost, price string) error {
	ctx := context.Background()
	pool := testutil.Pool(s.t)
	if kind == "" {
		kind = "goods"
	}
	po, ids := testutil.AcceptedPO(s.t, ctx, pool, []testutil.POLine{{
		Name: fmt.Sprintf("%s %d", name, time.Now().UnixNano()), Kind: kind, Qty: qty, Price: price, Cost: cost,
	}}, "")
	var quotation, item int64
	if err := pool.QueryRow(ctx, `
		SELECT po.quotation_id, pi.offered_item_id FROM purchase_order_items pi
		JOIN purchase_orders po ON po.id = pi.po_id WHERE pi.id = $1`, ids[0]).Scan(&quotation, &item); err != nil {
		return err
	}
	s.cleaner.Quotation(quotation)
	s.cleaner.Item(item)
	s.lines[name] = poLine{po: po, line: ids[0], item: item}
	return nil
}

func (s *state) goodsNeeded(qty, name, cost, price string) error {
	return s.poNeeds(qty, name, "", cost, price)
}

func (s *state) serviceNeeded(qty, name, cost, price string) error {
	return s.poNeeds(qty, name, "service", cost, price)
}

// input builds a nota body.
func (s *state) input(vendor, date, receipt, shipping string, tbl *godog.Table) (purchases.Input, error) {
	in := purchases.Input{VendorID: s.vendors[vendor], PurchaseDate: date, ShippingCost: shipping}
	if in.VendorID == 0 {
		return in, fmt.Errorf("unknown vendor %q", vendor)
	}
	if receipt != "" {
		in.ReceiptNo = &receipt
	}
	for _, row := range tbl.Rows[1:] {
		c := row.Cells
		l, err := s.line(c[0].Value)
		if err != nil {
			return in, err
		}
		li := purchases.LineInput{ItemID: l.item, UnitID: testutil.FixtureUnitID, Qty: c[1].Value, UnitPrice: c[2].Value}
		if c[3].Value == "PO" {
			li.PoItemID = &l.line
		}
		in.Lines = append(in.Lines, li)
	}
	return in, nil
}

// remember tracks the answered nota.
func (s *state) remember(alias string) error {
	var p purchases.Purchase
	if err := json.Unmarshal(s.body, &p); err != nil {
		return fmt.Errorf("decode purchase: %w body=%s", err, s.body)
	}
	s.purchases[alias] = &p
	return nil
}

func (s *state) record(receive, alias, vendor, date, receipt, shipping string, tbl *godog.Table) error {
	in, err := s.input(vendor, date, receipt, shipping, tbl)
	if err != nil {
		return err
	}
	if err := s.send(http.MethodPost, "/purchases", in, -1); err != nil || s.status != http.StatusCreated {
		return err
	}
	if err := s.remember(alias); err != nil || receive == "" {
		return err
	}
	if err := s.attach(alias); err != nil {
		return err
	}
	if err := s.receive(alias); err != nil || s.status != http.StatusOK {
		return err
	}
	s.status = http.StatusCreated
	return nil
}

// attach gives a nota its file.
func (s *state) attach(alias string) error {
	p, err := s.purchase(alias)
	if err != nil {
		return err
	}
	return testutil.Pool(s.t).QueryRow(context.Background(), `UPDATE purchases SET receipt_object_key = 'purchases/uji.pdf'
		WHERE id = $1 RETURNING row_version`, p.ID).Scan(&p.RowVersion)
}

func (s *state) expect(code int) error {
	if s.status != code {
		return fmt.Errorf("want %d got %d body=%s", code, s.status, s.body)
	}
	return nil
}

func (s *state) problem() (problem, error) {
	var p problem
	err := json.Unmarshal(s.body, &p)
	return p, err
}

func (s *state) fieldRefused(field string) error {
	if err := s.expect(http.StatusUnprocessableEntity); err != nil {
		return err
	}
	p, err := s.problem()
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
	p, _ := s.problem()
	if p.Fields[field] != msg {
		return fmt.Errorf("want %q got %q", msg, p.Fields[field])
	}
	return nil
}

func (s *state) detailIs(want string) error {
	p, err := s.problem()
	if err != nil {
		return err
	}
	if p.Detail != want {
		return fmt.Errorf("want detail %q got %q", want, p.Detail)
	}
	return nil
}

func (s *state) detailHas(part string) error {
	p, err := s.problem()
	if err != nil {
		return err
	}
	if !strings.Contains(p.Detail, part) {
		return fmt.Errorf("detail %q lacks %q", p.Detail, part)
	}
	return nil
}

func (s *state) problemCode(code string) error {
	p, err := s.problem()
	if err != nil {
		return err
	}
	if p.Code != code {
		return fmt.Errorf("want code %q got %q body=%s", code, p.Code, s.body)
	}
	return nil
}

func (s *state) statusLabel(alias, label string) error {
	p, err := s.fresh(alias)
	if err != nil {
		return err
	}
	if p.StatusLabel != label {
		return fmt.Errorf("want %s got %s", label, p.StatusLabel)
	}
	return nil
}

// edited resends with new ongkir.
func (s *state) edited(alias, shipping string) (purchases.Input, int32, error) {
	p, err := s.fresh(alias)
	if err != nil {
		return purchases.Input{}, 0, err
	}
	in := purchases.Input{
		VendorID: p.VendorID, PurchaseDate: p.PurchaseDate, ReceiptNo: p.ReceiptNo,
		ShippingCost: shipping, Notes: p.Notes,
	}
	for _, l := range p.Lines {
		in.Lines = append(in.Lines, purchases.LineInput{
			ItemID: l.ItemID, UnitID: l.UnitID, Qty: l.Qty, UnitPrice: l.UnitPrice, PoItemID: l.PoItemID,
		})
	}
	return in, p.RowVersion, nil
}

func (s *state) edit(alias, shipping string) error {
	in, version, err := s.edited(alias, shipping)
	if err != nil {
		return err
	}
	if err := s.send(http.MethodPut, "/purchases/"+strconv.FormatInt(s.purchases[alias].ID, 10), in, version); err != nil {
		return err
	}
	if s.status == http.StatusOK {
		return s.remember(alias)
	}
	return nil
}

// othersEdit leaves my version stale.
func (s *state) othersEdit(alias, shipping string) error {
	in, version, err := s.edited(alias, shipping)
	if err != nil {
		return err
	}
	code, body, err := s.do(s.admin, http.MethodPut, "/purchases/"+strconv.FormatInt(s.purchases[alias].ID, 10), in, version)
	if err == nil && code != http.StatusOK {
		err = fmt.Errorf("other edit: %d %s", code, body)
	}
	return err
}

func (s *state) move(alias string, in purchases.StatusInput) error {
	p, err := s.purchase(alias)
	if err != nil {
		return err
	}
	if err := s.send(http.MethodPatch, "/purchases/"+strconv.FormatInt(p.ID, 10)+"/status", in, p.RowVersion); err != nil {
		return err
	}
	if s.status == http.StatusOK {
		return s.remember(alias)
	}
	return nil
}

func (s *state) receive(alias string) error {
	return s.move(alias, purchases.StatusInput{To: purchases.StatusReceived})
}

func (s *state) cancel(alias, reason string) error {
	return s.move(alias, purchases.StatusInput{To: purchases.StatusCancelled, Reason: &reason})
}

func (s *state) nthLine(alias string, n int) (purchases.Line, error) {
	p, err := s.fresh(alias)
	if err != nil {
		return purchases.Line{}, err
	}
	if n < 1 || n > len(p.Lines) {
		return purchases.Line{}, fmt.Errorf("%s has %d lines", alias, len(p.Lines))
	}
	return p.Lines[n-1], nil
}

func (s *state) carries(alias string, n int, share, landed string) error {
	l, err := s.nthLine(alias, n)
	if err != nil {
		return err
	}
	if err := expectDec("ongkir", l.ShippingShare, share); err != nil {
		return err
	}
	return expectDec("harga modal", l.LandedUnitCost, landed)
}

func (s *state) keeps(alias string, n int, po, stock string) error {
	l, err := s.nthLine(alias, n)
	if err != nil {
		return err
	}
	got := "0"
	if l.PoQty != nil {
		got = *l.PoQty
	}
	if err := expectDec("po qty", got, po); err != nil {
		return err
	}
	return expectDec("stock qty", l.StockQty, stock)
}

func (s *state) stockLine(alias string, n int, qty string) error {
	l, err := s.nthLine(alias, n)
	if err != nil {
		return err
	}
	if l.PoItemID != nil {
		return fmt.Errorf("line %d still names a PO", n)
	}
	return expectDec("stock qty", l.StockQty, qty)
}

func (s *state) coverage(name string) (purchases.LineCoverage, error) {
	l, err := s.line(name)
	if err != nil {
		return purchases.LineCoverage{}, err
	}
	var c purchases.PoCoverage
	if err := s.read("/purchases/by-po/"+strconv.FormatInt(l.po, 10), &c); err != nil {
		return purchases.LineCoverage{}, err
	}
	for _, lc := range c.Lines {
		if lc.PoItemID == l.line {
			return lc, nil
		}
	}
	return purchases.LineCoverage{}, fmt.Errorf("PO line of %q missing", name)
}

func (s *state) poLineHas(name, ordered, received, cost string) error {
	c, err := s.coverage(name)
	if err != nil {
		return err
	}
	if err := expectDec("ordered", c.OrderedQty, ordered); err != nil {
		return err
	}
	if err := expectDec("received", c.ReceivedQty, received); err != nil {
		return err
	}
	if cost == "" {
		return nil
	}
	return expectDec("actual cost", c.ActualCost, cost)
}

func (s *state) stockIs(name, qty, value string) error {
	l, err := s.line(name)
	if err != nil {
		return err
	}
	var q, v string
	if err := testutil.Pool(s.t).QueryRow(context.Background(), `
		SELECT COALESCE(SUM(qty), 0)::text, COALESCE(SUM(value), 0)::text
		FROM v_stock_balances WHERE item_id = $1`, l.item).Scan(&q, &v); err != nil {
		return err
	}
	if err := expectDec("stock qty", q, qty); err != nil {
		return err
	}
	return expectDec("stock value", v, value)
}

func (s *state) profitIs(name, want string) error {
	l, err := s.line(name)
	if err != nil {
		return err
	}
	var actual bool
	var profit string
	if err := testutil.Pool(s.t).QueryRow(context.Background(),
		`SELECT is_actual, profit::text FROM fn_po_profit($1)`, l.po).Scan(&actual, &profit); err != nil {
		return err
	}
	if !actual {
		return fmt.Errorf("profit of %q is still an estimate", name)
	}
	return expectDec("profit", profit, want)
}

func (s *state) moveToStock(qty, alias string, n int) error {
	p, err := s.fresh(alias)
	if err != nil {
		return err
	}
	if n < 1 || n > len(p.Lines) {
		return fmt.Errorf("%s has %d lines", alias, len(p.Lines))
	}
	path := fmt.Sprintf("/purchases/%d/lines/%d/to-stock", p.ID, p.Lines[n-1].ID)
	return s.send(http.MethodPost, path, purchases.MoveToStockInput{Qty: qty}, p.RowVersion)
}

func (s *state) stockCount(qty int, name string) error {
	l, err := s.line(name)
	if err != nil {
		return err
	}
	testutil.PostStock(s.t, context.Background(), testutil.Pool(s.t), l.item, "adjust", "-"+strconv.Itoa(qty), nil, nil, nil)
	return nil
}

func (s *state) delivered(name string) error {
	l, err := s.line(name)
	if err != nil {
		return err
	}
	_, err = testutil.Pool(s.t).Exec(context.Background(),
		`UPDATE purchase_orders SET status = 'DELIVERED' WHERE id = $1`, l.po)
	return err
}

func (s *state) listNeeds(name string) error {
	l, err := s.line(name)
	if err != nil {
		return err
	}
	return s.send(http.MethodGet, "/purchases/needs?poId="+strconv.FormatInt(l.po, 10), nil, -1)
}

func (s *state) needs() ([]purchases.Need, error) {
	if err := s.expect(http.StatusOK); err != nil {
		return nil, err
	}
	var out []purchases.Need
	err := json.Unmarshal(s.body, &out)
	return out, err
}

func (s *state) needIs(name, need, ordered, covered, stock string) error {
	rows, err := s.needs()
	if err != nil {
		return err
	}
	l, err := s.line(name)
	if err != nil {
		return err
	}
	for _, r := range rows {
		if r.PoItemID != l.line {
			continue
		}
		for _, c := range [][3]string{
			{"need", r.NeedQty, need}, {"ordered", r.OrderedQty, ordered},
			{"covered", r.CoveredQty, covered}, {"stock", r.StockQty, stock},
		} {
			if err := expectDec(c[0], c[1], c[2]); err != nil {
				return err
			}
		}
		return nil
	}
	return fmt.Errorf("%q not listed in %s", name, s.body)
}

func (s *state) nothingListed() error {
	rows, err := s.needs()
	if err != nil {
		return err
	}
	if len(rows) != 0 {
		return fmt.Errorf("want none got %s", s.body)
	}
	return nil
}

// call fills placeholders and body.
func (s *state) call(method, route string) error {
	p, err := s.fresh("PB 1")
	if err != nil {
		return err
	}
	var po int64
	for _, l := range s.lines {
		po = l.po
	}
	path := strings.NewReplacer("{id}", strconv.FormatInt(p.ID, 10), "{po}", strconv.FormatInt(po, 10)).Replace(route)
	var body any
	version := int32(-1)
	switch method {
	case http.MethodPost:
		in, _, err := s.edited("PB 1", "0")
		if err != nil {
			return err
		}
		in.ReceiptNo = nil
		body = in
	case http.MethodPut:
		in, v, err := s.edited("PB 1", "100")
		if err != nil {
			return err
		}
		body, version = in, v
	case http.MethodPatch:
		body, version = purchases.StatusInput{To: purchases.StatusReceived}, p.RowVersion
	}
	return s.send(method, path, body, version)
}

func initScenario(su *suite) func(*godog.ScenarioContext) {
	return func(sc *godog.ScenarioContext) {
		s := &state{suite: su}
		sc.Before(func(ctx context.Context, _ *godog.Scenario) (context.Context, error) {
			s.vendors, s.lines, s.purchases = map[string]int64{}, map[string]poLine{}, map[string]*purchases.Purchase{}
			s.status, s.body = 0, nil
			var err error
			if s.admin, err = s.token("superadmin"); err != nil {
				return ctx, err
			}
			return ctx, s.actAs("superadmin")
		})
		sc.Step(`^vendor "([^"]*)" exists$`, s.vendorExists)
		sc.Step(`^a PO needs (\d+) "([^"]*)" at cost "([^"]*)" and selling price "([^"]*)"$`, s.goodsNeeded)
		sc.Step(`^a PO needs (\d+) "([^"]*)" as a service at cost "([^"]*)" and selling price "([^"]*)"$`, s.serviceNeeded)
		sc.Step(`^I record( and receive)? purchase "([^"]*)" from "([^"]*)" on "([^"]*)"(?: with receipt "([^"]*)" and| with) shipping "([^"]*)":$`, s.record)
		sc.Step(`^I act as (\w+)$`, s.actAs)
		sc.Step(`^I call (GET|POST|PUT|PATCH) "([^"]*)"$`, s.call)
		sc.Step(`^the response status is (\d+)$`, s.expect)
		sc.Step(`^the field "([^"]+)" is refused$`, s.fieldRefused)
		sc.Step(`^the field "([^"]+)" is refused with "([^"]*)"$`, s.fieldMessage)
		sc.Step(`^the problem detail is "([^"]*)"$`, s.detailIs)
		sc.Step(`^the problem detail contains "([^"]*)"$`, s.detailHas)
		sc.Step(`^the problem code is "([^"]*)"$`, s.problemCode)
		sc.Step(`^purchase "([^"]*)" is (Dipesan|Diterima|Dibatalkan)$`, s.statusLabel)
		sc.Step(`^I edit purchase "([^"]*)" setting shipping to "([^"]*)"$`, s.edit)
		sc.Step(`^someone else edits purchase "([^"]*)" setting shipping to "([^"]*)"$`, s.othersEdit)
		sc.Step(`^I receive purchase "([^"]*)"$`, s.receive)
		sc.Step(`^purchase "([^"]*)" has its receipt file$`, s.attach)
		sc.Step(`^I cancel purchase "([^"]*)" because "([^"]*)"$`, s.cancel)
		sc.Step(`^purchase "([^"]*)" line (\d+) carries shipping "([^"]*)" and unit cost "([^"]*)"$`, s.carries)
		sc.Step(`^purchase "([^"]*)" line (\d+) keeps (\S+) for the PO and (\S+) for stock$`, s.keeps)
		sc.Step(`^purchase "([^"]*)" line (\d+) is (\S+) for stock$`, s.stockLine)
		sc.Step(`^the PO line of "([^"]*)" has (\S+) ordered and (\S+) received(?: at cost "([^"]*)")?$`, s.poLineHas)
		sc.Step(`^stock of "([^"]*)" is (\S+) worth "([^"]*)"$`, s.stockIs)
		sc.Step(`^the PO of "([^"]*)" is actual with profit "([^"]*)"$`, s.profitIs)
		sc.Step(`^I move (\S+) of purchase "([^"]*)" line (\d+) to stock$`, s.moveToStock)
		sc.Step(`^(\d+) "([^"]*)" leave stock by a stock count$`, s.stockCount)
		sc.Step(`^the PO of "([^"]*)" is delivered$`, s.delivered)
		sc.Step(`^I list what the PO of "([^"]*)" still needs$`, s.listNeeds)
		sc.Step(`^"([^"]*)" needs (\S+) with (\S+) ordered, (\S+) covered and (\S+) in stock$`, s.needIs)
		sc.Step(`^nothing is listed$`, s.nothingListed)
	}
}

func TestPurchaseFeatures(t *testing.T) {
	testutil.Pool(t)
	su := &suite{t: t, cleaner: testutil.NewCleaner(t), users: map[string]users.User{}}
	su.srv = httptest.NewServer(app.NewRouter(app.Config{
		Env:                "test",
		HTTPAddr:           ":0",
		DatabaseURL:        "ignored",
		JWTSecret:          jwtSecret,
		JWTExpiry:          time.Hour,
		CORSAllowedOrigins: []string{"http://localhost:5173"},
	}, testutil.Pool(t), testutil.Store(t), nil))
	t.Cleanup(su.srv.Close)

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
