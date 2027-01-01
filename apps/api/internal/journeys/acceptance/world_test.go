package acceptance_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/app"
	"github.com/nathangalung/internalgns/apps/api/internal/auth"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/tz"
	"github.com/nathangalung/internalgns/apps/api/internal/storage"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
	"github.com/nathangalung/internalgns/apps/api/internal/users"
)

const jwtSecret = "journey-acceptance-secret"

type obj = map[string]any

// suite is the real router.
type suite struct {
	t       testing.TB
	srv     *httptest.Server
	cleaner *testutil.Cleaner
	tokens  map[string]string
	seq     atomic.Int64
}

func newSuite(t testing.TB) *suite {
	t.Helper()
	pool := testutil.Pool(t)
	s := &suite{t: t, cleaner: testutil.NewCleaner(t), tokens: map[string]string{}}
	files := httptest.NewServer(http.HandlerFunc(everyObject))
	t.Cleanup(files.Close)
	client, err := storage.New(context.Background(), storage.Config{
		Endpoint: strings.TrimPrefix(files.URL, "http://"), AccessKey: "uji", SecretKey: rand.Text(),
	})
	if err != nil {
		t.Fatalf("storage stub: %v", err)
	}
	s.srv = httptest.NewServer(app.NewRouter(app.Config{
		Env: "test", JWTSecret: jwtSecret, JWTExpiry: time.Hour,
		CORSAllowedOrigins: []string{"http://localhost:5173"},
	}, pool, testutil.Store(t), client))
	t.Cleanup(s.srv.Close)
	for _, role := range []string{roles.Superadmin, roles.Operational, roles.OperationalInput, roles.Finance, roles.FinanceInput} {
		s.tokens[role] = s.token(role)
	}
	return s
}

// everyObject answers any stat.
func everyObject(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("ETag", `"uji"`)
	w.Header().Set("Last-Modified", time.Now().UTC().Format(http.TimeFormat))
	if r.URL.Query().Has("location") {
		_, _ = w.Write([]byte(`<LocationConstraint xmlns="http://s3.amazonaws.com/doc/2006-03-01/"></LocationConstraint>`))
	}
}

func (s *suite) token(role string) string {
	s.t.Helper()
	u, err := users.NewRepo(testutil.Pool(s.t), testutil.Store(s.t)).Create(context.Background(), users.CreateUserRequest{
		Email: fmt.Sprintf("alur-%s-%d@test.local", role, time.Now().UnixNano()),
		Name:  "Alur " + role, Password: rand.Text(), Role: users.Role(role),
	}, 1)
	if err != nil {
		s.t.Fatalf("create %s: %v", role, err)
	}
	s.cleaner.User(u.ID)
	now := time.Now()
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, auth.Claims{
		Role: u.Role, SessionVersion: 1,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer: "internalgns-api", Subject: strconv.FormatInt(u.ID, 10),
			IssuedAt: jwt.NewNumericDate(now), NotBefore: jwt.NewNumericDate(now), ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
		},
	}).SignedString([]byte(jwtSecret))
	if err != nil {
		s.t.Fatalf("sign %s: %v", role, err)
	}
	return "Bearer " + signed
}

type reply struct {
	code int
	body []byte
}

func (r reply) ok() bool { return r.code < 300 }

func (r reply) decode(out any) error { return json.Unmarshal(r.body, out) }

// call sends a request.
func (s *suite) call(role, method, path string, body any, version int) (reply, error) {
	var rdr io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return reply{}, err
		}
		rdr = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, s.srv.URL+"/api/v1"+path, rdr)
	if err != nil {
		return reply{}, err
	}
	req.Header.Set("Authorization", s.tokens[role])
	req.Header.Set("Content-Type", "application/json")
	if version >= 0 {
		req.Header.Set("If-Match", strconv.Itoa(version))
	}
	res, err := s.srv.Client().Do(req)
	if err != nil {
		return reply{}, err
	}
	defer res.Body.Close()
	out, err := io.ReadAll(res.Body)
	return reply{res.StatusCode, out}, err
}

// order is a sale.
type order struct {
	client    string
	quotation int64
	po        int64
}

// world is a scenario's data.
type world struct {
	*suite
	role      string
	clients   map[string]int64
	vendors   map[string]int64
	items     map[string]int64
	orders    map[string]*order
	purchases map[string]int64
	accounts  map[string]int64
	account   int64 // next payment, 0 is default
	all       struct{ quotations, items, vendors []int64 }

	last    reply
	refused bool // refusal nobody has read
	trail   []string
	cash    string              // account balance at start
	figures map[string]*big.Rat // finance totals at start
	years   map[int]*big.Rat    // revenue as the year turned
	crowd   bool                // others are working too
	twice   bool                // every change is double clicked
}

func (s *suite) newWorld() (*world, error) {
	w := &world{
		suite: s, role: roles.Superadmin,
		clients: map[string]int64{}, vendors: map[string]int64{}, items: map[string]int64{},
		orders: map[string]*order{}, purchases: map[string]int64{}, accounts: map[string]int64{},
	}
	var err error
	if w.figures, err = w.reports(); err != nil {
		return nil, err
	}
	return w, w.sql(`SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount ELSE -amount END), 0)::text FROM cash_entries`, nil, &w.cash)
}

func (w *world) sql(q string, args []any, out ...any) error {
	return testutil.Pool(w.t).QueryRow(context.Background(), q, args...).Scan(out...)
}

func (w *world) unique(name string) string {
	return fmt.Sprintf("%s %d%d", name, time.Now().UnixNano(), w.seq.Add(1))
}

// get reads as superadmin.
func (w *world) get(path string, out any) error {
	r, err := w.call(roles.Superadmin, http.MethodGet, path, nil, -1)
	if err != nil {
		return err
	}
	if !r.ok() {
		return fmt.Errorf("GET %s: %d %s", path, r.code, r.body)
	}
	return r.decode(out)
}

// act performs a move of the flow.
func (w *world) act(kind, method, path string, body any, version int) error {
	before, err := w.fingerprint()
	if err != nil {
		return err
	}
	send := w.call
	if w.twice && version >= 0 {
		send = w.callTwice
	}
	w.last, err = send(w.role, method, path, body, version)
	if err != nil {
		return err
	}
	if w.last.code >= 500 {
		return fmt.Errorf("%s: %d %s", kind, w.last.code, w.last.body)
	}
	w.refused = !w.last.ok()
	if !w.refused {
		w.trail = append(w.trail, kind)
		return nil
	}
	w.trail = append(w.trail, kind+" refused")
	if w.reason() == "" {
		return fmt.Errorf("%s: refused with no reason: %s", kind, w.last.body)
	}
	after, err := w.fingerprint()
	if err == nil && after != before {
		err = fmt.Errorf("%s: a refused move changed data", kind)
	}
	return err
}

// callTwice sends the same request twice.
func (w *world) callTwice(role, method, path string, body any, version int) (reply, error) {
	var got [2]reply
	var errs [2]error
	var wg sync.WaitGroup
	for i := range got {
		wg.Go(func() { got[i], errs[i] = w.call(role, method, path, body, version) })
	}
	wg.Wait()
	if got[0].code >= 500 || !got[0].ok() && got[1].ok() {
		got[0], got[1] = got[1], got[0]
	}
	if got[1].code >= 500 {
		return got[1], errors.Join(errs[:]...)
	}
	return got[0], errors.Join(errs[:]...)
}

// must is a setup call.
func (w *world) must(method, path string, body any, version int, out any) error {
	r, err := w.call(roles.Superadmin, method, path, body, version)
	if err != nil {
		return err
	}
	if !r.ok() {
		return fmt.Errorf("%s %s: %d %s", method, path, r.code, r.body)
	}
	if out == nil {
		return nil
	}
	return r.decode(out)
}

// reason joins what the refusal says.
func (w *world) reason() string {
	var p struct {
		Detail string            `json:"detail"`
		Fields map[string]string `json:"fields"`
		Issues []struct {
			Name    string `json:"name"`
			Missing []struct {
				Label string `json:"label"`
			} `json:"missing"`
		} `json:"issues"`
	}
	if err := w.last.decode(&p); err != nil {
		return ""
	}
	parts := []string{p.Detail}
	for _, f := range p.Fields {
		parts = append(parts, f)
	}
	for _, i := range p.Issues {
		for _, g := range i.Missing {
			parts = append(parts, i.Name+" "+g.Label)
		}
	}
	return strings.TrimSpace(strings.Join(parts, " "))
}

func (w *world) isRefused(why string) error {
	if !w.refused {
		return fmt.Errorf("the move went through: %d %s", w.last.code, w.last.body)
	}
	w.refused = false
	if !strings.Contains(w.reason(), why) {
		return fmt.Errorf("want %q got %q", why, w.reason())
	}
	return nil
}

func (w *world) client(name string) error {
	if w.clients[name] != 0 {
		return nil
	}
	var c struct {
		ID int64 `json:"id"`
	}
	if err := w.must(http.MethodPost, "/clients", obj{
		"name": w.unique("PT " + name), "countryCode": "IDN", "npwp": "0123456789012345",
		"address": "Jl. Pelabuhan Raya No. 12, Jakarta", "email": "klien@example.com",
	}, -1, &c); err != nil {
		return err
	}
	w.cleaner.Client(c.ID)
	w.clients[name] = c.ID
	return w.must(http.MethodPost, fmt.Sprintf("/clients/%d/contacts", c.ID), obj{
		"name": "Narahubung " + name, "email": fmt.Sprintf("pic%d@example.com", c.ID), "countryCode": "IDN",
	}, -1, nil)
}

func (w *world) contact(client string) (int64, error) {
	var id int64
	err := w.sql(`SELECT id FROM company_contacts WHERE company_id = $1 ORDER BY id LIMIT 1`, []any{w.clients[client]}, &id)
	return id, err
}

func (w *world) vendor(name string) (int64, error) {
	if id := w.vendors[name]; id != 0 {
		return id, nil
	}
	var v struct {
		ID int64 `json:"id"`
	}
	if err := w.must(http.MethodPost, "/vendors", obj{"name": w.unique("Toko " + name), "phone": "081298765432"}, -1, &v); err != nil {
		return 0, err
	}
	w.cleaner.Vendor(v.ID)
	w.vendors[name], w.all.vendors = v.ID, append(w.all.vendors, v.ID)
	return v.ID, nil
}

func (w *world) item(name, kind string) (int64, error) {
	if id := w.items[name]; id != 0 {
		return id, nil
	}
	if kind == "" {
		kind = "goods"
	}
	var i struct {
		ID int64 `json:"id"`
	}
	if err := w.must(http.MethodPost, "/items", obj{
		"name": w.unique(name), "defaultUnitId": testutil.FixtureUnitID, "kind": kind,
	}, -1, &i); err != nil {
		return 0, err
	}
	w.cleaner.Item(i.ID)
	w.items[name], w.all.items = i.ID, append(w.all.items, i.ID)
	return i.ID, nil
}

func (w *world) order(alias string) (*order, error) {
	if o := w.orders[alias]; o != nil {
		return o, nil
	}
	return nil, fmt.Errorf("unknown order %q", alias)
}

type poRow struct {
	ID         int64  `json:"id"`
	RowVersion int    `json:"rowVersion"`
	Status     string `json:"status"`
	PoDate     string `json:"poDate"`
}

func (w *world) po(alias string) (poRow, error) {
	var p poRow
	o, err := w.order(alias)
	if err != nil {
		return p, err
	}
	if o.po == 0 {
		return p, fmt.Errorf("%s has no PO yet", alias)
	}
	err = w.get(fmt.Sprintf("/purchase-orders/%d", o.po), &p)
	return p, err
}

type invoiceRow struct {
	ID          int64  `json:"id"`
	InvoiceNo   string `json:"invoiceNo"`
	RowVersion  int    `json:"rowVersion"`
	Status      string `json:"status"`
	CompanyName string `json:"companyName"`
	Total       string `json:"total"`
}

func (w *world) invoice(alias string) (invoiceRow, error) {
	var i invoiceRow
	o, err := w.order(alias)
	if err != nil {
		return i, err
	}
	err = w.get(fmt.Sprintf("/invoices/by-quotation/%d", o.quotation), &i)
	return i, err
}

type purchaseRow struct {
	ID          int64  `json:"id"`
	RowVersion  int    `json:"rowVersion"`
	Status      string `json:"status"`
	StatusLabel string `json:"statusLabel"`
	VendorID    int64  `json:"vendorId"`
	Lines       []obj  `json:"lines"`
	Shipping    string `json:"shippingCost"`
	Date        string `json:"purchaseDate"`
	Total       string `json:"total"`
	PpnAmount   string `json:"ppnAmount"`
}

func (w *world) purchase(alias string) (purchaseRow, error) {
	var n purchaseRow
	id := w.purchases[alias]
	if id == 0 {
		return n, fmt.Errorf("unknown purchase %q", alias)
	}
	err := w.get(fmt.Sprintf("/purchases/%d", id), &n)
	return n, err
}

// poLine finds a PO line by product.
func (w *world) poLine(alias, item string) (int64, error) {
	o, err := w.order(alias)
	if err != nil {
		return 0, err
	}
	var id int64
	err = w.sql(`SELECT id FROM purchase_order_items WHERE po_id = $1 AND offered_item_id = $2 ORDER BY line_number LIMIT 1`,
		[]any{o.po, w.items[item]}, &id)
	if err != nil {
		err = fmt.Errorf("PO line %q of %s: %w", item, alias, err)
	}
	return id, err
}

func today() string { return tz.Now().Format(time.DateOnly) }
