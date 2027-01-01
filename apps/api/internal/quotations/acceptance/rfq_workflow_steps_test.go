package acceptance_test

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// The client's last deal.
const (
	lastDealCost = "80000.00"
	lastDealSell = "120000.00"
)

// rfqFlow is an RFQ.
type rfqFlow struct {
	part    int
	brand   string
	stocked int64
	unknown string
	matched []items.MatchRowResult
}

// randomWord matches no fixture.
func randomWord() string {
	b := make([]byte, 10)
	for i := range b {
		b[i] = byte('A' + rand.IntN(26))
	}
	return string(b)
}

// bearingLine writes ship wording.
func (f rfqFlow) bearingLine(part int) string {
	return fmt.Sprintf("Series 6200ZZ\nBALL BEARING SINGLE ROW, DEEP GROOVE NO.%dZZ C3\nBEARING %s %dZZ C3", part, f.brand, part)
}

// createdFor returns the id.
func (s *scenarioState) createdFor(req quotations.CreateRequest) (int64, error) {
	if err := s.sendRequest(http.MethodPost, "/quotations/", req); err != nil {
		return 0, err
	}
	if s.last.StatusCode != http.StatusCreated {
		return 0, fmt.Errorf("create want 201 got %d body=%s", s.last.StatusCode, s.body)
	}
	if err := s.responseHasID(); err != nil {
		return 0, err
	}
	s.clean.Quotation(s.lastID)
	return s.lastID, nil
}

func (s *scenarioState) lastDealSoldBearing() error {
	ctx := context.Background()
	pool := testutil.Pool(s.t)
	tag := time.Now().UnixNano()
	// Unshared 5 digit parts.
	s.flow = rfqFlow{
		part:    rand.IntN(80000) + 10000,
		brand:   "SKF" + testutil.LetterTag(tag),
		unknown: randomWord() + " " + randomWord(),
	}
	if err := pool.QueryRow(ctx, `
		INSERT INTO items (name, default_unit_id, created_by, updated_by)
		VALUES ($1, $2, 1, 1) RETURNING id`,
		fmt.Sprintf("BALL BEARING %d ZZ %s", s.flow.part, s.flow.brand), defaultUnit).Scan(&s.flow.stocked); err != nil {
		return fmt.Errorf("insert item: %w", err)
	}
	s.clean.Item(s.flow.stocked)
	var link int64
	if err := pool.QueryRow(ctx, `
		INSERT INTO vendor_products (vendor_id, item_id, cost_price, last_quoted_at, created_by, updated_by)
		VALUES ($1, $2, $3, NOW(), 1, 1) RETURNING id`, testutil.SeedVendorID, s.flow.stocked, lastDealCost).Scan(&link); err != nil {
		return fmt.Errorf("link vendor: %w", err)
	}
	cost := lastDealCost
	req := s.buildCreate("0", 0)
	req.Items = []quotations.CreateItem{{
		RequestedName: "Bearing " + strconv.Itoa(s.flow.part), OfferedItemID: &s.flow.stocked,
		VendorProductID: &link, Qty: "1", UnitID: defaultUnit, SellingPrice: lastDealSell, CostPrice: &cost,
	}}
	if _, err := s.createdFor(req); err != nil {
		return err
	}
	if err := s.sendAction(); err != nil {
		return err
	}
	return s.statusEquals(http.StatusNoContent)
}

func (s *scenarioState) uploadClientRFQ() error {
	other := s.flow.bearingLine(s.flow.part + 1)
	data, err := workbookOf([][]any{
		{nil, s.flow.bearingLine(s.flow.part), 2, "SET"},
		{nil, other, 1, "SET"},
		{nil, other, 3, "SET"},
		{nil, s.flow.unknown, 1, "SET"},
	})
	if err != nil {
		return err
	}
	if err := s.uploadRFQ("permintaan.xlsx", data); err != nil {
		return err
	}
	if err := s.statusEquals(http.StatusOK); err != nil {
		return err
	}
	var got quotations.RFQRows
	if err := json.Unmarshal(s.body, &got); err != nil {
		return err
	}
	if len(got.Rows) != 4 {
		return fmt.Errorf("want 4 product rows got %+v", got.Rows)
	}
	s.rfq.rows = got.Rows
	return nil
}

// matchForClient runs the import.
func (s *scenarioState) matchForClient(rows []items.MatchRowInput) ([]items.MatchRowResult, error) {
	client := defaultCompany
	if err := s.sendRequest(http.MethodPost, "/items/match-rows", items.MatchRowsRequest{
		Rows: rows, ClientID: &client,
	}); err != nil {
		return nil, err
	}
	if err := s.statusEquals(http.StatusOK); err != nil {
		return nil, err
	}
	var got items.MatchRowsResponse
	if err := json.Unmarshal(s.body, &got); err != nil {
		return nil, err
	}
	if len(got.Rows) != len(rows) {
		return nil, fmt.Errorf("want %d match rows got %d", len(rows), len(got.Rows))
	}
	return got.Rows, nil
}

func (s *scenarioState) matchClientRows() error {
	var err error
	s.flow.matched, err = s.matchForClient(s.rfq.rows)
	return err
}

func (s *scenarioState) bearingTakesStocked() error {
	r := s.flow.matched[0]
	if r.Source != "CATALOG_SIMILAR" || r.Matched == nil || r.Matched.ItemID != s.flow.stocked {
		return fmt.Errorf("bearing row = %s %+v, want the stocked bearing %d", r.Source, r.Matched, s.flow.stocked)
	}
	if want := "Kode C3 di request tidak ada di nama offer. Periksa lagi sebelum dikirim."; r.Review != want {
		return fmt.Errorf("review %q, want %q", r.Review, want)
	}
	return nil
}

func (s *scenarioState) unmatchedRowsNamed() error {
	m := s.flow.matched
	for _, r := range m[1:] {
		if r.Source != "NONE" || r.Matched != nil {
			return fmt.Errorf("row %d = %s %+v, want no match", r.Index, r.Source, r.Matched)
		}
	}
	want := fmt.Sprintf("BALL BEARING SINGLE ROW, DEEP GROOVE NO.%dZZ C3 BEARING %s %dZZ C3", s.flow.part+1, s.flow.brand, s.flow.part+1)
	if m[1].NewName != want || m[2].NewName != want {
		return fmt.Errorf("part rows named %q and %q, want %q", m[1].NewName, m[2].NewName, want)
	}
	if m[3].NewName != s.flow.unknown {
		return fmt.Errorf("unknown row named %q, want %q", m[3].NewName, s.flow.unknown)
	}
	return nil
}

// recommend reads line defaults.
func (s *scenarioState) recommend(ids []int64) (map[int64]items.Recommendation, error) {
	parts := make([]string, len(ids))
	for i, id := range ids {
		parts[i] = strconv.FormatInt(id, 10)
	}
	path := fmt.Sprintf("/items/recommendations?clientId=%d&itemIds=%s", defaultCompany, strings.Join(parts, ","))
	if err := s.sendRequest(http.MethodGet, path, nil); err != nil {
		return nil, err
	}
	if err := s.statusEquals(http.StatusOK); err != nil {
		return nil, err
	}
	var recs []items.Recommendation
	if err := json.Unmarshal(s.body, &recs); err != nil {
		return nil, err
	}
	out := make(map[int64]items.Recommendation, len(recs))
	for _, r := range recs {
		out[r.ItemID] = r
	}
	return out, nil
}

func (s *scenarioState) draftFromMatches() error {
	ids := make([]int64, 0, len(s.flow.matched))
	for _, r := range s.flow.matched {
		if r.Matched != nil {
			ids = append(ids, r.Matched.ItemID)
		}
	}
	recs, err := s.recommend(ids)
	if err != nil {
		return err
	}
	req := s.buildCreate("0", 0)
	unchecked := false
	for _, r := range s.flow.matched {
		line := quotations.CreateItem{
			RequestedName: r.Requested.Name, IsChecked: &unchecked,
			Qty: strconv.FormatFloat(r.Requested.Qty, 'f', -1, 64), UnitID: defaultUnit, SellingPrice: "0",
		}
		if r.Matched == nil {
			req.Items = append(req.Items, line)
			continue
		}
		offered := r.Matched.ItemID
		line.OfferedItemID = &offered
		if rec, ok := recs[offered]; ok {
			line.VendorProductID, line.CostPrice = rec.VendorProductID, rec.CostPrice
			if rec.SellingPrice != nil {
				line.SellingPrice = *rec.SellingPrice
			}
		}
		req.Items = append(req.Items, line)
	}
	_, err = s.createdFor(req)
	return err
}

// draftLines reads the product lines.
func (s *scenarioState) draftLines() ([]quotations.QuotationItem, error) {
	if err := s.readDetail(); err != nil {
		return nil, err
	}
	var d quotations.QuotationDetail
	if err := json.Unmarshal(s.body, &d); err != nil {
		return nil, err
	}
	return slices.DeleteFunc(d.Items, func(l quotations.QuotationItem) bool { return l.ItemType != "product" }), nil
}

func (s *scenarioState) bearingStartsFromLastDeal() error {
	lines, err := s.draftLines()
	if err != nil {
		return err
	}
	for _, l := range lines {
		if l.IsChecked {
			return fmt.Errorf("line %d starts checked", l.LineNumber)
		}
	}
	b := lines[0]
	if b.VendorID == nil || *b.VendorID != testutil.SeedVendorID || b.CostPrice == nil ||
		*b.CostPrice != lastDealCost || b.SellingPrice != lastDealSell {
		return fmt.Errorf("bearing line %v %v %s, want the last deal", b.VendorID, b.CostPrice, b.SellingPrice)
	}
	for _, l := range lines[1:] {
		if l.OfferedItemID != nil || l.VendorID != nil || l.SellingPrice != "0.00" {
			return fmt.Errorf("unmatched line %d starts with %v %v %s", l.LineNumber, l.OfferedItemID, l.VendorID, l.SellingPrice)
		}
	}
	return nil
}

func (s *scenarioState) sendRefusedFor(n int, what string) error {
	if err := s.sendAction(); err != nil {
		return err
	}
	if err := s.statusEquals(http.StatusUnprocessableEntity); err != nil {
		return err
	}
	want := fmt.Sprintf("Ada %d baris produk belum lengkap", n)
	if what == "unchecked" {
		want = fmt.Sprintf("Ada %d produk belum dicek", n)
	}
	if !strings.Contains(string(s.body), want) {
		return fmt.Errorf("refusal %s does not say %q", s.body, want)
	}
	return nil
}

// priceLine claims then saves.
func (s *scenarioState) priceLine(l quotations.QuotationItem, product int64) error {
	base := "/quotations/" + strconv.FormatInt(s.lastID, 10)
	part := "line:" + strconv.FormatInt(l.ID, 10)
	if err := s.sendRequest(http.MethodPost, base+"/locks", quotations.LockRequest{Part: part}); err != nil {
		return err
	}
	if err := s.statusEquals(http.StatusOK); err != nil {
		return err
	}
	vendor, cost := testutil.SeedVendorID, "30000"
	if err := s.sendRequest(http.MethodPut, base+"/lines/"+strconv.FormatInt(l.ID, 10), quotations.CreateItem{
		RequestedName: l.RequestedName, OfferedItemID: &product, VendorID: &vendor,
		Qty: l.Qty, UnitID: defaultUnit, SellingPrice: "45000", CostPrice: &cost,
	}); err != nil {
		return err
	}
	return s.statusEquals(http.StatusNoContent)
}

// productFor matches, else creates.
func (s *scenarioState) productFor(i int) (int64, error) {
	r := s.flow.matched[i]
	again, err := s.matchForClient([]items.MatchRowInput{r.Requested})
	if err != nil {
		return 0, err
	}
	if m := again[0].Matched; m != nil {
		return m.ItemID, nil
	}
	// The import named it with its group.
	name := cmp.Or(r.NewName, again[0].NewName)
	if err := s.sendRequest(http.MethodPost, "/items", items.CreateItemRequest{Name: name}); err != nil {
		return 0, err
	}
	if err := s.statusEquals(http.StatusCreated); err != nil {
		return 0, err
	}
	var it items.Item
	if err := json.Unmarshal(s.body, &it); err != nil {
		return 0, err
	}
	s.clean.Item(it.ID)
	return it.ID, nil
}

// openUnmatchedLines works as the dialog.
func (s *scenarioState) openUnmatchedLines() error {
	lines, err := s.draftLines()
	if err != nil {
		return err
	}
	for i, l := range lines {
		if l.OfferedItemID != nil {
			continue
		}
		product, err := s.productFor(i)
		if err != nil {
			return fmt.Errorf("line %d: %w", l.LineNumber, err)
		}
		if err := s.priceLine(l, product); err != nil {
			return fmt.Errorf("line %d: %w", l.LineNumber, err)
		}
		s.flow.matched[i].Matched = &items.MatchedItemWithVendor{ItemID: product, ItemName: s.flow.matched[i].NewName}
	}
	return nil
}

func (s *scenarioState) newProductsMadeOnce() error {
	m := s.flow.matched
	part, again, unknown := m[1].Matched.ItemID, m[2].Matched.ItemID, m[3].Matched.ItemID
	if part != again {
		return fmt.Errorf("the same part number made 2 products %d and %d", part, again)
	}
	if part == s.flow.stocked || unknown == s.flow.stocked || unknown == part {
		return fmt.Errorf("new products %d and %d reuse another row's product", part, unknown)
	}
	return nil
}

// checkEveryLine ticks Sudah Dicek.
func (s *scenarioState) checkEveryLine() error {
	lines, err := s.draftLines()
	if err != nil {
		return err
	}
	base := "/quotations/" + strconv.FormatInt(s.lastID, 10) + "/lines/"
	for _, l := range lines {
		if err := s.sendRequest(http.MethodPatch, base+strconv.FormatInt(l.ID, 10)+"/check",
			quotations.LineCheckRequest{IsChecked: true}); err != nil {
			return err
		}
		if err := s.statusEquals(http.StatusNoContent); err != nil {
			return fmt.Errorf("line %d: %w", l.LineNumber, err)
		}
	}
	return nil
}

func (s *scenarioState) acceptQuotation() error {
	if err := s.transitionTo(string(quotations.StatusAccepted)); err != nil {
		return err
	}
	return s.statusEquals(http.StatusNoContent)
}

func (s *scenarioState) poOrdersEveryLine() error {
	ctx := context.Background()
	repo := purchaseorders.NewRepo(testutil.Pool(s.t), testutil.Store(s.t))
	po, err := repo.GetByQuotation(ctx, s.lastID)
	if err != nil {
		return err
	}
	lines, err := repo.ListItems(ctx, po.ID)
	if err != nil {
		return err
	}
	lines = slices.DeleteFunc(lines, func(l purchaseorders.PurchaseOrderItem) bool { return l.ItemType != "product" })
	if len(lines) != len(s.flow.matched) {
		return fmt.Errorf("PO has %d product lines, want %d", len(lines), len(s.flow.matched))
	}
	for i, l := range lines {
		m := s.flow.matched[i].Matched
		if l.OfferedItemID == nil || *l.OfferedItemID != m.ItemID || l.ItemName != m.ItemName {
			return fmt.Errorf("PO line %d = %v %q, want %d %q", i+1, l.OfferedItemID, l.ItemName, m.ItemID, m.ItemName)
		}
		if l.VendorID == nil || l.CostPrice == nil || l.SellingPrice == "0.00" {
			return fmt.Errorf("PO line %d lacks vendor or price: %v %v %s", i+1, l.VendorID, l.CostPrice, l.SellingPrice)
		}
	}
	return nil
}

func (s *scenarioState) sameRFQReordered() error {
	rows := slices.Clone(s.rfq.rows)
	slices.Reverse(rows)
	again, err := s.matchForClient(rows)
	if err != nil {
		return err
	}
	offered := make(map[string]int64, len(s.flow.matched))
	for _, r := range s.flow.matched {
		offered[r.Requested.Name] = r.Matched.ItemID
	}
	for _, r := range again {
		want := offered[r.Requested.Name]
		if r.Source != "HISTORY" || r.Matched == nil || r.Matched.ItemID != want {
			return fmt.Errorf("row %q = %s %+v, want the past offer %d", r.Requested.Name, r.Source, r.Matched, want)
		}
	}
	return nil
}

func registerRFQWorkflowSteps(sc *godog.ScenarioContext, s *scenarioState) {
	sc.Step(`^the client's last deal sold a stocked bearing$`, s.lastDealSoldBearing)
	sc.Step(`^the user uploads the client's RFQ asking for that bearing its own way, another part number twice and a product nothing resembles$`, s.uploadClientRFQ)
	sc.Step(`^the user matches the rows for that client$`, s.matchClientRows)
	sc.Step(`^the bearing takes the stocked product, flagged for the clearance it lacks and not for the group header$`, s.bearingTakesStocked)
	sc.Step(`^the other part number and the unknown request match nothing, each named for a new product on a single line without the group header$`, s.unmatchedRowsNamed)
	sc.Step(`^the user drafts the quotation from the matched rows as the wizard does$`, s.draftFromMatches)
	sc.Step(`^every line waits for a check, the bearing line starts from the client's last deal and the unmatched lines start without a product$`, s.bearingStartsFromLastDeal)
	sc.Step(`^sending is refused for (\d+) (incomplete|unchecked) lines$`, s.sendRefusedFor)
	sc.Step(`^the user opens each unmatched line, creating the product the match names when none matches, and gives it a vendor and prices$`, s.openUnmatchedLines)
	sc.Step(`^the part number's 2 lines share a new product and the unknown request has another$`, s.newProductsMadeOnce)
	sc.Step(`^the user checks every line$`, s.checkEveryLine)
	sc.Step(`^the user accepts the quotation$`, s.acceptQuotation)
	sc.Step(`^the purchase order orders every line as offered, with its vendor and price$`, s.poOrdersEveryLine)
	sc.Step(`^the client's next RFQ lists the same rows in another order, each takes the product offered before$`, s.sameRFQReordered)
}
