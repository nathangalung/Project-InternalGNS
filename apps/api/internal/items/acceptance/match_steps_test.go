package acceptance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// matchFixture holds one scenario's catalog.
type matchFixture struct {
	s        *scenarioState
	tag      string
	codes    map[string]string
	products map[string]int64
	clients  map[string]int64
	req      items.MatchRowsRequest
	rows     []items.MatchRowResult
	quotes   int
	before   []items.MatchRowResult
	quoteIDs map[string]int64
	gallery  *httptest.Server
	items    *httptest.Server
}

var rePlaceholder = regexp.MustCompile(`\{(T|t|C\d)(/spaced)?\}`)

// expand fills tags and codes.
func (f *matchFixture) expand(text string) string {
	text = rePlaceholder.ReplaceAllStringFunc(text, func(m string) string {
		p := rePlaceholder.FindStringSubmatch(m)
		switch p[1] {
		case "t":
			return strings.ToLower(f.tag)
		case "T":
			return f.tag
		}
		code, ok := f.codes[p[1]]
		if !ok {
			code = testutil.UniqueIMPA(f.s.t)
			f.codes[p[1]] = code
		}
		if p[2] != "" {
			return code[:2] + " " + code[2:4] + " " + code[4:]
		}
		return code
	})
	return strings.ReplaceAll(text, `\n`, "\n")
}

// holds adds a catalog product.
func (f *matchFixture) holds(name, code string) error {
	name = f.expand(name)
	body := items.CreateItemRequest{Name: name}
	if code != "" {
		c := f.expand(code)
		body.IMPACode = &c
	}
	if err := f.s.sendRequest(http.MethodPost, "/items/", body); err != nil {
		return err
	}
	if f.s.last.StatusCode != http.StatusCreated {
		return fmt.Errorf("catalog %q want 201 got %d body=%s", name, f.s.last.StatusCode, f.s.body)
	}
	if err := f.s.captureID(); err != nil {
		return err
	}
	f.products[name] = f.s.itemID
	return nil
}

// priced adds a sold product.
func (f *matchFixture) priced(name string) error {
	if err := f.holds(name, ""); err != nil {
		return err
	}
	return f.s.offerByActiveVendor("100")
}

// product finds a named product.
func (f *matchFixture) product(name string) (int64, error) {
	name = f.expand(name)
	id, ok := f.products[name]
	if !ok {
		return 0, fmt.Errorf("no catalog product %q", name)
	}
	return id, nil
}

// client makes or reuses one.
func (f *matchFixture) client(label string) (int64, error) {
	if id, ok := f.clients[label]; ok {
		return id, nil
	}
	var id int64
	if err := testutil.Pool(f.s.t).QueryRow(context.Background(), `
		INSERT INTO company_client (number, name, country_code, created_by, updated_by)
		VALUES (fn_next_client_number(), $1, 'IDN', 1, 1) RETURNING id`,
		"PT Cocok "+label+" "+f.tag).Scan(&id); err != nil {
		return 0, fmt.Errorf("insert client: %w", err)
	}
	f.s.cleaner.Client(id)
	f.clients[label] = id
	return id, nil
}

// pastLine is one filed request.
type pastLine struct {
	client, status, product, request, code string
	vendor, offered                        bool
}

// quoted files one past line.
func (f *matchFixture) quoted(l pastLine) error {
	ctx := context.Background()
	pool := testutil.Pool(f.s.t)
	clientID, err := f.client(l.client)
	if err != nil {
		return err
	}
	itemID, err := f.product(l.product)
	if err != nil {
		return err
	}
	f.quotes++
	var qid int64
	if err := pool.QueryRow(ctx, `
		INSERT INTO quotations (quotation_no, company_client_id, company_client_name, discount_pct,
		                        total_produk, total, total_discount, status, created_by, updated_by)
		VALUES ($1, $2, 'PT Cocok', 0, 0, 0, 0, $3, 1, 1) RETURNING id`,
		fmt.Sprintf("SQ-COCOK-%s-%d", f.tag, f.quotes), clientID, l.status).Scan(&qid); err != nil {
		return fmt.Errorf("insert quotation: %w", err)
	}
	f.s.cleaner.Quotation(qid)
	var link *int64
	if l.vendor {
		var id int64
		if err := pool.QueryRow(ctx, `
			INSERT INTO vendor_products (vendor_id, item_id, cost_price, created_by, updated_by)
			VALUES (1, $1, 100, 1, 1)
			ON CONFLICT (vendor_id, item_id) DO UPDATE SET cost_price = EXCLUDED.cost_price
			RETURNING id`, itemID).Scan(&id); err != nil {
			return fmt.Errorf("insert vendor product: %w", err)
		}
		link = &id
	}
	var code *string
	if l.code != "" {
		c := f.expand(l.code)
		code = &c
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO quotation_items (quotation_id, line_number, item_type, requested_name, requested_impa,
		                             offered_item_id, vendor_product_id, qty, unit_id, selling_price, cost_price,
		                             is_available, discount_pct, created_by)
		VALUES ($1, 1, 'product', $2, $3, $4, $5, 1, 23, 150, 100, $6, 0, 1)`,
		qid, f.expand(l.request), code, itemID, link, l.offered); err != nil {
		return fmt.Errorf("insert line: %w", err)
	}
	// Leave quotations newest last.
	time.Sleep(2 * time.Millisecond)
	return nil
}

// match posts rows as configured.
func (f *matchFixture) match(rows []items.MatchRowInput) error {
	f.req.Rows = rows
	if err := f.s.sendRequest(http.MethodPost, "/items/match-rows", f.req); err != nil {
		return err
	}
	f.rows = nil
	if f.s.last.StatusCode != http.StatusOK {
		return nil
	}
	var out items.MatchRowsResponse
	if err := json.Unmarshal(f.s.body, &out); err != nil {
		return err
	}
	f.rows = out.Rows
	for _, r := range out.Rows {
		if r.Source == "CREATED" && r.Matched != nil {
			f.s.cleaner.Item(r.Matched.ItemID)
		}
	}
	return nil
}

func (f *matchFixture) matchTable(t *godog.Table) error {
	head := t.Rows[0].Cells
	rows := make([]items.MatchRowInput, 0, len(t.Rows)-1)
	for _, r := range t.Rows[1:] {
		var in items.MatchRowInput
		for i, c := range r.Cells {
			switch head[i].Value {
			case "impaCode":
				in.IMPACode = f.expand(c.Value)
			case "name":
				in.Name = f.expand(c.Value)
			}
		}
		in.Qty = 1
		rows = append(rows, in)
	}
	return f.match(rows)
}

// matchSpread spaces two texts.
func (f *matchFixture) matchSpread(first, second string, gap int) error {
	rows := make([]items.MatchRowInput, gap+1)
	rows[0] = items.MatchRowInput{Name: f.expand(first), Qty: 1}
	rows[gap] = items.MatchRowInput{Name: f.expand(second), Qty: 1}
	return f.match(rows)
}

// matchWithNul breaks one row.
func (f *matchFixture) matchWithNul(n, bad int) error {
	rows := make([]items.MatchRowInput, n)
	for i := range rows {
		rows[i] = items.MatchRowInput{Name: fmt.Sprintf("Produk Baru %s %s", f.tag, testutil.LetterTag(int64(i))), Qty: 1}
	}
	rows[bad-1].Name = "Produk Rusak \x00 " + f.tag
	return f.match(rows)
}

// matchBlank sends empty rows.
func (f *matchFixture) matchBlank(n int) error {
	return f.match(make([]items.MatchRowInput, n))
}

func (f *matchFixture) row(n int) (items.MatchRowResult, error) {
	if f.s.last.StatusCode != http.StatusOK {
		return items.MatchRowResult{}, fmt.Errorf("want 200 got %d body=%s", f.s.last.StatusCode, f.s.body)
	}
	if n < 1 || n > len(f.rows) {
		return items.MatchRowResult{}, fmt.Errorf("no row %d in %d", n, len(f.rows))
	}
	r := f.rows[n-1]
	if r.Index != n-1 {
		return r, fmt.Errorf("row %d carries index %d", n, r.Index)
	}
	return r, nil
}

func (f *matchFixture) takes(n int, name string) error {
	r, err := f.row(n)
	if err != nil {
		return err
	}
	id, err := f.product(name)
	if err != nil {
		return err
	}
	if r.Matched == nil || r.Matched.ItemID != id {
		return fmt.Errorf("row %d: want %q (%d) got %+v matched=%+v", n, f.expand(name), id, r, r.Matched)
	}
	return nil
}

func (f *matchFixture) takesNothing(n int) error {
	r, err := f.row(n)
	if err != nil {
		return err
	}
	if r.Matched != nil || r.Source != "NONE" {
		return fmt.Errorf("row %d: want no product got %s %+v", n, r.Source, r.Matched)
	}
	return nil
}

func (f *matchFixture) avoids(n int, name string) error {
	r, err := f.row(n)
	if err != nil {
		return err
	}
	id, err := f.product(name)
	if err != nil {
		return err
	}
	if r.Matched != nil && r.Matched.ItemID == id {
		return fmt.Errorf("row %d took %q via %s", n, f.expand(name), r.Source)
	}
	return nil
}

func (f *matchFixture) source(n int, want string) error {
	r, err := f.row(n)
	if err != nil {
		return err
	}
	if r.Source != want {
		return fmt.Errorf("row %d: want source %s got %s review=%q", n, want, r.Source, r.Review)
	}
	return nil
}

func (f *matchFixture) reviewed(n int, not string) error {
	r, err := f.row(n)
	if err != nil {
		return err
	}
	if (r.Review == "") != (not != "") {
		return fmt.Errorf("row %d review %q", n, r.Review)
	}
	return nil
}

func (f *matchFixture) reviewSays(n int, text string) error {
	r, err := f.row(n)
	if err != nil {
		return err
	}
	if !strings.Contains(r.Review, f.expand(text)) {
		return fmt.Errorf("row %d review %q lacks %q", n, r.Review, text)
	}
	return nil
}

func (f *matchFixture) created(n int) error {
	r, err := f.row(n)
	if err != nil {
		return err
	}
	if r.Source != "CREATED" || r.Matched == nil {
		return fmt.Errorf("row %d: want a new product got %s", n, r.Source)
	}
	for name, id := range f.products {
		if id == r.Matched.ItemID {
			return fmt.Errorf("row %d reused %q", n, name)
		}
	}
	return nil
}

func (f *matchFixture) sameProduct(a, b int, differ string) error {
	ra, err := f.row(a)
	if err != nil {
		return err
	}
	rb, err := f.row(b)
	if err != nil {
		return err
	}
	if ra.Matched == nil || rb.Matched == nil {
		return fmt.Errorf("rows %d and %d: %s and %s", a, b, ra.Source, rb.Source)
	}
	if same := ra.Matched.ItemID == rb.Matched.ItemID; same == (differ != "") {
		return fmt.Errorf("rows %d and %d hold %d and %d", a, b, ra.Matched.ItemID, rb.Matched.ItemID)
	}
	return nil
}

func (f *matchFixture) createdName(n int, want string) error {
	r, err := f.row(n)
	if err != nil {
		return err
	}
	if r.Matched == nil || r.Matched.ItemName != f.expand(want) {
		return fmt.Errorf("row %d: want product named %q got %+v", n, f.expand(want), r.Matched)
	}
	return nil
}

func (f *matchFixture) createdCode(n int, code string) error {
	r, err := f.row(n)
	if err != nil {
		return err
	}
	if r.Matched == nil || r.Matched.IMPACode == nil || *r.Matched.IMPACode != f.expand(code) {
		return fmt.Errorf("row %d: want product code %q got %+v", n, f.expand(code), r.Matched)
	}
	return nil
}

func (f *matchFixture) newName(n int, want string) error {
	r, err := f.row(n)
	if err != nil {
		return err
	}
	if r.NewName != f.expand(want) {
		return fmt.Errorf("row %d: want newName %q got %q", n, f.expand(want), r.NewName)
	}
	return nil
}

func (f *matchFixture) requested(n int, code, name string) error {
	r, err := f.row(n)
	if err != nil {
		return err
	}
	if r.Requested.IMPACode != f.expand(code) || r.Requested.Name != f.expand(name) {
		return fmt.Errorf("row %d: want request %q %q got %q %q", n, f.expand(code), f.expand(name),
			r.Requested.IMPACode, r.Requested.Name)
	}
	return nil
}

func (f *matchFixture) rowCount(n int) error {
	if f.s.last.StatusCode != http.StatusOK {
		return fmt.Errorf("want 200 got %d body=%s", f.s.last.StatusCode, f.s.body)
	}
	if len(f.rows) != n {
		return fmt.Errorf("want %d rows got %d", n, len(f.rows))
	}
	for i, r := range f.rows {
		if r.Index != i {
			return fmt.Errorf("row %d carries index %d", i+1, r.Index)
		}
	}
	return nil
}

// clipped checks a word-boundary cut.
func (f *matchFixture) clipped(n, max int) error {
	r, err := f.row(n)
	if err != nil {
		return err
	}
	for _, name := range []string{r.NewName, matchedName(r)} {
		if name == "" {
			continue
		}
		if utf8.RuneCountInString(name) > max {
			return fmt.Errorf("row %d: name has %d characters", n, utf8.RuneCountInString(name))
		}
		if !strings.HasPrefix(r.Requested.Name, name) {
			return fmt.Errorf("row %d: %q is not a prefix of the request", n, name)
		}
		if next := r.Requested.Name[len(name):]; next != "" && next[0] != ' ' {
			return fmt.Errorf("row %d: cut inside a word before %q", n, next[:min(10, len(next))])
		}
	}
	return nil
}

func matchedName(r items.MatchRowResult) string {
	if r.Matched == nil {
		return ""
	}
	return r.Matched.ItemName
}

// longRow repeats one word.
func (f *matchFixture) longRow(times int, word string) error {
	text := strings.TrimSpace(strings.Repeat(f.expand(word)+" ", times))
	return f.match([]items.MatchRowInput{{Name: text, Qty: 1}})
}

func (f *matchFixture) noProductLike(text string) error {
	var n int
	if err := testutil.Pool(f.s.t).QueryRow(context.Background(),
		`SELECT count(*) FROM items WHERE name LIKE '%' || $1 || '%'`, f.expand(text)).Scan(&n); err != nil {
		return err
	}
	if n != 0 {
		return fmt.Errorf("%d products name %q", n, f.expand(text))
	}
	return nil
}

func (f *matchFixture) productsNamed(want int, text string) error {
	var n int
	if err := testutil.Pool(f.s.t).QueryRow(context.Background(),
		`SELECT count(*) FROM items WHERE name = $1 AND is_active`, f.expand(text)).Scan(&n); err != nil {
		return err
	}
	if n != want {
		return fmt.Errorf("want %d products named %q got %d", want, f.expand(text), n)
	}
	return nil
}

// deactivate hides a product.
func (f *matchFixture) deactivate(name string) error {
	id, err := f.product(name)
	if err != nil {
		return err
	}
	_, err = testutil.Pool(f.s.t).Exec(context.Background(), `UPDATE items SET is_active = FALSE WHERE id = $1`, id)
	return err
}

func registerMatchSteps(sc *godog.ScenarioContext, s *scenarioState) {
	f := &matchFixture{s: s}
	var floor int64
	sc.Before(func(ctx context.Context, _ *godog.Scenario) (context.Context, error) {
		*f = matchFixture{s: s, tag: testutil.LetterTag(time.Now().UnixNano() % 1_000_000_000),
			codes: map[string]string{}, products: map[string]int64{}, clients: map[string]int64{},
			quoteIDs: map[string]int64{}}
		return ctx, testutil.Pool(s.t).QueryRow(ctx, `SELECT COALESCE(max(id), 0) FROM items`).Scan(&floor)
	})
	// Retire this scenario's products.
	sc.After(func(ctx context.Context, _ *godog.Scenario, _ error) (context.Context, error) {
		_, err := testutil.Pool(s.t).Exec(context.Background(),
			`UPDATE items SET is_active = FALSE WHERE id > $1`, floor)
		return ctx, err
	})

	registerCatalogSteps(sc, f)
	sc.Step(`^the catalog holds "([^"]*)"$`, func(n string) error { return f.holds(n, "") })
	sc.Step(`^the catalog holds "([^"]*)" with IMPA code "([^"]*)"$`, f.holds)
	sc.Step(`^the catalog holds "([^"]*)" sold by a vendor$`, f.priced)
	sc.Step(`^the catalog product "([^"]*)" is deactivated$`, f.deactivate)
	sc.Step(`^client (\w+) had a (draft|sent|accepted) quotation offering "([^"]*)" for "([^"]*)"$`,
		func(c, st, p, r string) error {
			return f.quoted(pastLine{client: c, status: st, product: p, request: r, vendor: true, offered: true})
		})
	sc.Step(`^client (\w+) had a draft quotation offering "([^"]*)" for "([^"]*)" with no vendor yet$`,
		func(c, p, r string) error {
			return f.quoted(pastLine{client: c, status: "draft", product: p, request: r, offered: true})
		})
	sc.Step(`^client (\w+) had a sent quotation marking "([^"]*)" Tidak Ditawarkan for "([^"]*)"$`,
		func(c, p, r string) error {
			return f.quoted(pastLine{client: c, status: "sent", product: p, request: r, vendor: true})
		})
	sc.Step(`^client (\w+) had a sent quotation offering "([^"]*)" for "([^"]*)" with request code "([^"]*)"$`,
		func(c, p, r, code string) error {
			return f.quoted(pastLine{client: c, status: "sent", product: p, request: r, code: code, vendor: true, offered: true})
		})
	sc.Step(`^the import auto-creates$`, func() error { f.req.AutoCreate = true; return nil })
	sc.Step(`^the import is for client (\w+)$`, func(c string) error {
		id, err := f.client(c)
		f.req.ClientID = &id
		return err
	})
	sc.Step(`^the import asks a minimum score of (-?[\d.]+)$`, func(v string) error {
		x, err := strconv.ParseFloat(v, 32)
		score := float32(x)
		f.req.MinScore = &score
		return err
	})
	sc.Step(`^the user matches these rows:$`, f.matchTable)
	sc.Step(`^the user matches the same rows again$`, f.rerun)
	sc.Step(`^the user matches "([^"]*)" coded "([^"]*)" as row 1 and "([^"]*)" coded "([^"]*)" as row (\d+)$`, f.matchSpreadCoded)
	sc.Step(`^each row takes what it took before$`, f.sameAsBefore)
	sc.Step(`^the user matches the row "([^"]*)"$`, func(n string) error {
		return f.match([]items.MatchRowInput{{Name: f.expand(n), Qty: 1}})
	})
	sc.Step(`^the user matches the row "([^"]*)" with IMPA code "([^"]*)"$`, func(n, c string) error {
		return f.match([]items.MatchRowInput{{Name: f.expand(n), IMPACode: f.expand(c), Qty: 1}})
	})
	sc.Step(`^the user matches "([^"]*)" as row 1 and "([^"]*)" as row (\d+)$`,
		func(a, b string, at int) error { return f.matchSpread(a, b, at-1) })
	sc.Step(`^the user matches (\d+) new rows where row (\d+) holds a NUL byte$`, f.matchWithNul)
	sc.Step(`^the user matches (\d+) blank rows$`, f.matchBlank)
	sc.Step(`^the user matches one row repeating "([^"]*)" (\d+) times$`,
		func(w string, n int) error { return f.longRow(n, w) })
	sc.Step(`^row (\d+) takes "([^"]*)"$`, f.takes)
	sc.Step(`^row (\d+) takes no product$`, f.takesNothing)
	sc.Step(`^row (\d+) does not take "([^"]*)"$`, f.avoids)
	sc.Step(`^row (\d+) comes from ([A-Z_]+)$`, f.source)
	sc.Step(`^row (\d+) is (not )?marked for review$`, f.reviewed)
	sc.Step(`^row (\d+) review says "([^"]*)"$`, f.reviewSays)
	sc.Step(`^row (\d+) is a new product$`, f.created)
	sc.Step(`^rows (\d+) and (\d+) take (the same|different) products?$`, func(a, b int, how string) error {
		if how == "different" {
			return f.sameProduct(a, b, "differ")
		}
		return f.sameProduct(a, b, "")
	})
	sc.Step(`^row (\d+) takes a product named "([^"]*)"$`, f.createdName)
	sc.Step(`^row (\d+) takes a product holding code "([^"]*)"$`, f.createdCode)
	sc.Step(`^row (\d+) asks to create "([^"]*)"$`, f.newName)
	sc.Step(`^row (\d+) requests code "([^"]*)" for "([^"]*)"$`, f.requested)
	sc.Step(`^the match answers (\d+) rows in order$`, f.rowCount)
	sc.Step(`^row (\d+) names at most (\d+) characters cut between words$`, f.clipped)
	sc.Step(`^no product names "([^"]*)"$`, f.noProductLike)
	sc.Step(`^(\d+) active products? (?:is|are) named "([^"]*)"$`, f.productsNamed)
}

// rerun resends the last rows.
func (f *matchFixture) rerun() error {
	f.before = f.rows
	return f.match(f.req.Rows)
}

func (f *matchFixture) sameAsBefore() error {
	if len(f.before) != len(f.rows) {
		return fmt.Errorf("first run %d rows, rerun %d", len(f.before), len(f.rows))
	}
	for i := range f.rows {
		a, b := f.before[i], f.rows[i]
		if (a.Matched == nil) != (b.Matched == nil) || a.Matched != nil && a.Matched.ItemID != b.Matched.ItemID {
			return fmt.Errorf("row %d: first %s %+v, rerun %s %+v", i+1, a.Source, a.Matched, b.Source, b.Matched)
		}
	}
	return nil
}

// matchSpreadCoded spaces two coded rows.
func (f *matchFixture) matchSpreadCoded(first, c1, second, c2 string, at int) error {
	rows := make([]items.MatchRowInput, at)
	rows[0] = items.MatchRowInput{Name: f.expand(first), IMPACode: f.expand(c1), Qty: 1}
	rows[at-1] = items.MatchRowInput{Name: f.expand(second), IMPACode: f.expand(c2), Qty: 1}
	return f.match(rows)
}
