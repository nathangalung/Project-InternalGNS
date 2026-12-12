package acceptance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/cucumber/godog"
	"github.com/shopspring/decimal"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// sameMoney compares two decimal strings.
func sameMoney(got, want string) bool {
	if got == "" {
		got = "0"
	}
	g, err1 := decimal.NewFromString(got)
	w, err2 := decimal.NewFromString(want)
	return err1 == nil && err2 == nil && g.Equal(w)
}

func (s *scenarioState) claimRunsAbout(minutes int) error {
	var lr quotations.LockResponse
	if err := json.Unmarshal(s.body, &lr); err != nil {
		return fmt.Errorf("decode claim %s: %w", s.body, err)
	}
	left := time.Until(lr.ExpiresAt)
	want := time.Duration(minutes) * time.Minute
	if left < want-15*time.Second || left > want+5*time.Second {
		return fmt.Errorf("claim runs out in %s, want about %s", left, want)
	}
	s.hunt.claim = lr
	return nil
}

func (s *scenarioState) renewedNoEarlier() error {
	var lr quotations.LockResponse
	if err := json.Unmarshal(s.body, &lr); err != nil {
		return err
	}
	if lr.ExpiresAt.Before(s.hunt.claim.ExpiresAt) {
		return fmt.Errorf("renewed claim ends %s, before the first %s", lr.ExpiresAt, s.hunt.claim.ExpiresAt)
	}
	return nil
}

// tryClaim sends raw parts.
func (s *scenarioState) tryClaim(part string) error {
	switch part {
	case "{line1}":
		l, err := s.productLine(1)
		if err != nil {
			return err
		}
		part = "line:" + strconv.FormatInt(l.ID, 10)
	case "{shipping}":
		l, err := s.shippingLine()
		if err != nil {
			return err
		}
		part = "line:" + strconv.FormatInt(l.ID, 10)
	case "{other}":
		mine := s.lastID
		if err := s.created(s.buildCreate("0", 1)); err != nil {
			return err
		}
		l, err := s.productLine(1)
		s.lastID = mine
		if err != nil {
			return err
		}
		part = "line:" + strconv.FormatInt(l.ID, 10)
	}
	return s.sendRequest(http.MethodPost, idPath(s.lastID, "/locks"), quotations.LockRequest{Part: part})
}

func (s *scenarioState) saveHeader() error {
	return s.sendRequest(http.MethodPut, idPath(s.lastID, "/header"), quotations.HeaderRequest{
		DiscountPct: "0", ValidityDays: testutil.Validity(),
	})
}

func (s *scenarioState) saveWholeDraft() error {
	return s.putDraft([]quotations.CreateItem{offeredLine("ITEM 1", "1", "10000")})
}

func (s *scenarioState) deleteLineAs(role string, n int) error {
	l, err := s.productLine(n)
	if err != nil {
		return err
	}
	if role == "" {
		return s.sendRequest(http.MethodDelete, s.linePath(l.ID, ""), nil)
	}
	return s.callAs(role, http.MethodDelete, s.linePath(l.ID, ""), nil)
}

func (s *scenarioState) productLineCount(n int) error {
	lines, err := s.productLines(s.lastID)
	if err != nil {
		return err
	}
	if len(lines) != n {
		return fmt.Errorf("quotation has %d product lines, want %d", len(lines), n)
	}
	return nil
}

// secondProduct links another catalog item.
func (s *scenarioState) secondProduct() error {
	ctx := context.Background()
	pool := testutil.Pool(s.t)
	name := "Kunci Pas " + strconv.FormatInt(time.Now().UnixNano(), 36)
	if err := pool.QueryRow(ctx, `
		INSERT INTO items (name, default_unit_id, created_by, updated_by)
		VALUES ($1, $2, 1, 1) RETURNING id`, name, defaultUnit).Scan(&s.hunt.item); err != nil {
		return err
	}
	s.clean.Item(s.hunt.item)
	return pool.QueryRow(ctx, `
		INSERT INTO vendor_products (vendor_id, item_id, cost_price, created_by, updated_by)
		VALUES ($1, $2, 7000, 1, 1) RETURNING id`, testutil.SeedVendorID, s.hunt.item).Scan(&s.hunt.link)
}

func (s *scenarioState) saveOfferingSecond(role string, n int) error {
	item := offeredLine("ITEM 1", "1", "10000")
	cost := "7000"
	item.OfferedItemID, item.VendorProductID, item.CostPrice = &s.hunt.item, &s.hunt.link, &cost
	return s.saveLine(role, n, item)
}

func (s *scenarioState) saveWithCost(role string, n int, cost string) error {
	item := offeredLine("ITEM 1", "1", "10000")
	item.CostPrice = &cost
	return s.saveLine(role, n, item)
}

func (s *scenarioState) saveNoOffer(role string, n int) error {
	item := offeredLine("ITEM 1", "1", "10000")
	item.IsAvailable = boolRef(false)
	return s.saveLine(role, n, item)
}

func (s *scenarioState) saveAtPrice(n int, price string) error {
	return s.saveLine("", n, offeredLine("ITEM", "1", price))
}

func (s *scenarioState) lineOffersSecond(n int, price string) error {
	l, err := s.productLine(n)
	if err != nil {
		return err
	}
	if l.OfferedItemID == nil || *l.OfferedItemID != s.hunt.item || !sameMoney(l.SellingPrice, price) {
		return fmt.Errorf("line %d offers %v at %s, want item %d at %s", n, l.OfferedItemID, l.SellingPrice, s.hunt.item, price)
	}
	return nil
}

func (s *scenarioState) lineSellsCosts(n int, sell, cost string) error {
	l, err := s.productLine(n)
	if err != nil {
		return err
	}
	if !sameMoney(l.SellingPrice, sell) || l.CostPrice == nil || !sameMoney(*l.CostPrice, cost) {
		return fmt.Errorf("line %d sells %s costs %v, want %s and %s", n, l.SellingPrice, l.CostPrice, sell, cost)
	}
	return nil
}

// parseSteps reads "pct:5,nominal:1000".
func parseSteps(spec string) []validate.DiscountStep {
	parts := strings.Split(spec, ",")
	out := make([]validate.DiscountStep, 0, len(parts))
	for _, part := range parts {
		kind, value, _ := strings.Cut(strings.TrimSpace(part), ":")
		out = append(out, validate.DiscountStep{Kind: validate.DiscountKind(kind), Value: value})
	}
	return out
}

// pricedCreate: "-" is unoffered.
func (s *scenarioState) pricedCreate(prices string) quotations.CreateRequest {
	req := s.buildCreate("0", 0)
	for i, p := range strings.Split(prices, ",") {
		name := fmt.Sprintf("ITEM %d", i+1)
		if p == "-" {
			req.Items = append(req.Items, quotations.CreateItem{
				RequestedName: name, Qty: "1", UnitID: defaultUnit, SellingPrice: "0", IsAvailable: boolRef(false),
			})
			continue
		}
		req.Items = append(req.Items, offeredLine(name, "1", p))
	}
	return req
}

func (s *scenarioState) createWithSteps(prices, spec string) error {
	req := s.pricedCreate(prices)
	req.DiscountSteps = parseSteps(spec)
	if err := s.sendRequest(http.MethodPost, "/quotations/", req); err != nil {
		return err
	}
	if s.last.StatusCode == http.StatusCreated {
		if err := s.responseHasID(); err != nil {
			return err
		}
		s.clean.Quotation(s.lastID)
	}
	return nil
}

func (s *scenarioState) createShippedWithSteps(prices, spec string) error {
	req := s.pricedCreate(prices)
	cost, addr := "50000", "Tanjung Priok"
	req.ShippingCost, req.ShippingAddress = &cost, &addr
	req.DiscountSteps = parseSteps(spec)
	return s.sendRequest(http.MethodPost, "/quotations/", req)
}

func (s *scenarioState) keepsFirstClient() error {
	d, err := s.readByID(s.lastID)
	if err != nil {
		return err
	}
	if d.CompanyClientID != defaultCompany {
		return fmt.Errorf("quotation moved to client %d", d.CompanyClientID)
	}
	return nil
}

func (s *scenarioState) createWithNSteps(prices string, n int, value string) error {
	parts := make([]string, n)
	for i := range parts {
		parts[i] = "nominal:" + value
	}
	return s.createWithSteps(prices, strings.Join(parts, ","))
}

func (s *scenarioState) totalDiscountIs(want string) error {
	d, err := s.readByID(s.lastID)
	if err != nil {
		return err
	}
	if !sameMoney(d.TotalDiscount, want) {
		return fmt.Errorf("total discount %q, want %s", d.TotalDiscount, want)
	}
	return nil
}

func (s *scenarioState) stepAmountsAre(want string) error {
	d, err := s.readByID(s.lastID)
	if err != nil {
		return err
	}
	got := make([]string, 0, len(d.DiscountSteps))
	for _, st := range d.DiscountSteps {
		got = append(got, st.Amount)
	}
	if want == "none" {
		if len(got) != 0 {
			return fmt.Errorf("step amounts %v, want none", got)
		}
		return nil
	}
	exp := strings.Split(want, ",")
	if len(got) != len(exp) {
		return fmt.Errorf("step amounts %v, want %v", got, exp)
	}
	for i := range exp {
		if !sameMoney(got[i], exp[i]) {
			return fmt.Errorf("step amounts %v, want %v", got, exp)
		}
	}
	return nil
}

func (s *scenarioState) stepsStill(want string) error {
	d, err := s.readByID(s.lastID)
	if err != nil {
		return err
	}
	exp := parseSteps(want)
	if len(d.DiscountSteps) != len(exp) {
		return fmt.Errorf("steps %+v, want %s", d.DiscountSteps, want)
	}
	for i, st := range d.DiscountSteps {
		if st.Kind != exp[i].Kind || !sameMoney(st.Value, exp[i].Value) {
			return fmt.Errorf("steps %+v, want %s", d.DiscountSteps, want)
		}
	}
	return nil
}

func (s *scenarioState) discountPctIs(want string) error {
	d, err := s.readByID(s.lastID)
	if err != nil {
		return err
	}
	if !sameMoney(d.DiscountPct, want) {
		return fmt.Errorf("discount percent %q, want %s", d.DiscountPct, want)
	}
	return nil
}

func (s *scenarioState) lineDiscountsAre(want string) error {
	lines, err := s.productLines(s.lastID)
	if err != nil {
		return err
	}
	exp := strings.Split(want, ",")
	if len(lines) != len(exp) {
		return fmt.Errorf("%d lines, want %d", len(lines), len(exp))
	}
	got := make([]string, len(lines))
	sum := decimal.Zero
	for i, l := range lines {
		got[i] = l.DiscountAmount
		v, _ := decimal.NewFromString(l.DiscountAmount)
		sum = sum.Add(v)
	}
	for i := range exp {
		if !sameMoney(got[i], exp[i]) {
			return fmt.Errorf("line discounts %v, want %v", got, exp)
		}
	}
	d, err := s.readByID(s.lastID)
	if err != nil {
		return err
	}
	if !sameMoney(sum.String(), d.TotalDiscount) {
		return fmt.Errorf("line discounts add to %s, header says %s", sum, d.TotalDiscount)
	}
	return nil
}

func (s *scenarioState) createTaxed(ppn, shipPPN string) error {
	cost, addr := "50000", "Tanjung Priok"
	req := s.buildCreate("0", 1)
	req.ShippingCost, req.ShippingAddress = &cost, &addr
	req.PPNEnabled, req.ShippingPPN = boolRef(ppn == "on"), boolRef(shipPPN == "on")
	return s.created(req)
}

func (s *scenarioState) storesTax(dpp, ppn, grand string) error {
	d, err := s.readByID(s.lastID)
	if err != nil {
		return err
	}
	if !sameMoney(d.DppNilaiLain, dpp) || !sameMoney(d.PpnAmount, ppn) || !sameMoney(d.GrandTotal, grand) {
		return fmt.Errorf("DPP %q PPN %q grand %q, want %s %s %s", d.DppNilaiLain, d.PpnAmount, d.GrandTotal, dpp, ppn, grand)
	}
	return nil
}

func (s *scenarioState) createWithDays(field string, n int) error {
	req := s.buildCreate("0", 1)
	switch field {
	case "validityDays":
		req.ValidityDays = &n
	case "shippingDays":
		req.ShippingDays = &n
	}
	if err := s.sendRequest(http.MethodPost, "/quotations/", req); err != nil {
		return err
	}
	if s.last.StatusCode == http.StatusCreated {
		if err := s.responseHasID(); err != nil {
			return err
		}
		s.clean.Quotation(s.lastID)
	}
	return nil
}

func (s *scenarioState) daysStored(field string, n int) error {
	d, err := s.readByID(s.lastID)
	if err != nil {
		return err
	}
	var got *int
	if field == "validityDays" {
		got = d.ValidityDays
	} else {
		for _, it := range d.Items {
			if it.ItemType == "shipping" {
				got = it.ShippingDays
			}
		}
	}
	if got == nil || *got != n {
		return fmt.Errorf("%s stored %v, want %d", field, got, n)
	}
	return nil
}

func (s *scenarioState) createWithoutValidity() error {
	req := s.buildCreate("0", 1)
	req.ValidityDays = nil
	return s.created(req)
}

func (s *scenarioState) saveHeaderDays(n int) error {
	return s.sendRequest(http.MethodPut, idPath(s.lastID, "/header"), quotations.HeaderRequest{
		DiscountPct: "0", ValidityDays: &n,
	})
}

func (s *scenarioState) cancelNewRevision() error {
	reason := testReason
	return s.sendRequestWith(http.MethodPatch, idPath(s.newID, "/status"),
		quotations.ChangeStatusRequest{Status: quotations.StatusCancelled, Note: &reason},
		testutil.QuotationIfMatch(s.t, s.newID))
}

func (s *scenarioState) originalHistoryNotes(note string) error {
	d, err := s.readByID(s.origID)
	if err != nil {
		return err
	}
	last := d.History[len(d.History)-1]
	if last.ToStatus != quotations.StatusSent || last.Note == nil || !strings.Contains(*last.Note, note) {
		return fmt.Errorf("latest history %+v, want to sent noting %q", last, note)
	}
	return nil
}

func (s *scenarioState) reviseOriginal() error {
	s.lastID = s.origID
	return s.reviseQuotation()
}

func (s *scenarioState) reviseNewRevision() error {
	s.lastID = s.newID
	return s.reviseQuotation()
}

var revSuffix = regexp.MustCompile(` Rev\.[0-9]+$`)

// newNumbered checks base plus suffix.
func (s *scenarioState) newNumbered(suffix string) error {
	orig, err := s.readByID(s.origID)
	if err != nil {
		return err
	}
	rev, err := s.readByID(s.newID)
	if err != nil {
		return err
	}
	want := revSuffix.ReplaceAllString(orig.QuotationNo, "") + " " + suffix
	if rev.Status != quotations.StatusDraft || rev.QuotationNo != want {
		return fmt.Errorf("new revision %s %q, want draft %q", rev.Status, rev.QuotationNo, want)
	}
	return nil
}

// moveToBadClient seeds the refused target.
func (s *scenarioState) moveToBadClient(target string) error {
	ctx := context.Background()
	pool := testutil.Pool(s.t)
	var client int64
	var contact *int64
	switch target {
	case "an unknown client":
		client = 987654321
	case "an inactive client":
		if err := pool.QueryRow(ctx, `
			INSERT INTO company_client (name, is_active, created_by, updated_by)
			VALUES ('PT Nonaktif QATDD', FALSE, 1, 1) RETURNING id`).Scan(&client); err != nil {
			return err
		}
		s.clean.Client(client)
	case "the sister company with an inactive narahubung":
		client = s.sister
		var id int64
		if err := pool.QueryRow(ctx, `
			INSERT INTO company_contacts (company_id, name, email, is_active, created_by, updated_by)
			VALUES ($1, 'Pak Lama', 'lama@holding.test', FALSE, 1, 1) RETURNING id`, client).Scan(&id); err != nil {
			return err
		}
		contact = &id
	}
	return s.sendRequest(http.MethodPatch, idPath(s.lastID, "/client"),
		quotations.ChangeClientRequest{ClientID: client, ContactID: contact})
}

func (s *scenarioState) noteNumber() error {
	d, err := s.readByID(s.lastID)
	if err != nil {
		return err
	}
	s.hunt.number = d.QuotationNo
	return nil
}

func (s *scenarioState) createRefusedByDB() error {
	vendor := testutil.SeedVendorID
	req := s.buildCreate("0", 0)
	req.Items = []quotations.CreateItem{{
		RequestedName: "TANPA PRODUK", VendorID: &vendor, Qty: "1", UnitID: defaultUnit, SellingPrice: "0",
	}}
	return s.sendRequest(http.MethodPost, "/quotations/", req)
}

func (s *scenarioState) nextFollowsNoted() error {
	if err := s.created(s.buildCreate("0", 1)); err != nil {
		return err
	}
	d, err := s.readByID(s.lastID)
	if err != nil {
		return err
	}
	s.docNos = [2]string{s.hunt.number, d.QuotationNo}
	return s.docNosFollow()
}

// moveWithIfMatch sets the header.
func (s *scenarioState) moveWithIfMatch(action, header string) error {
	h := map[string]string{}
	switch header {
	case "none":
	case "stale":
		v, _ := strconv.Atoi(testutil.QuotationIfMatch(s.t, s.lastID)["If-Match"])
		h["If-Match"] = strconv.Itoa(v + 1)
	default:
		h["If-Match"] = header
	}
	reason := testReason
	switch action {
	case "sends":
		return s.sendRequestWith(http.MethodPost, idPath(s.lastID, "/send"), nil, h)
	case "cancels":
		return s.sendRequestWith(http.MethodPatch, idPath(s.lastID, "/status"),
			quotations.ChangeStatusRequest{Status: quotations.StatusCancelled, Note: &reason}, h)
	case "revises":
		return s.sendRequestWith(http.MethodPost, idPath(s.lastID, "/revise"), nil, h)
	case "saves":
		return s.sendRequestWith(http.MethodPut, idPath(s.lastID, ""), quotations.UpdateRequest{
			ValidityDays: testutil.Validity(), DiscountPct: "0",
			Items: []quotations.CreateItem{offeredLine("ITEM 1", "1", "10000")},
		}, h)
	}
	return fmt.Errorf("unknown action %q", action)
}

func registerLiveRulesSteps(sc *godog.ScenarioContext, s *scenarioState) {
	sc.Step(`^the claim runs out about (\d+) minutes from now$`, s.claimRunsAbout)
	sc.Step(`^the renewed claim runs out no earlier than the first$`, s.renewedNoEarlier)
	sc.Step(`^the user tries to claim part "([^"]*)"$`, s.tryClaim)
	sc.Step(`^the user saves the header$`, s.saveHeader)
	sc.Step(`^the user saves the whole draft$`, s.saveWholeDraft)
	sc.Step(`^the user deletes product line (\d+)$`, func(n int) error { return s.deleteLineAs("", n) })
	sc.Step(`^a "([^"]+)" user deletes product line (\d+)$`, s.deleteLineAs)
	sc.Step(`^the quotation has (\d+) product lines?$`, s.productLineCount)
	sc.Step(`^a second catalog product linked to the vendor$`, s.secondProduct)
	sc.Step(`^a "([^"]+)" user saves product line (\d+) offering the second product$`, s.saveOfferingSecond)
	sc.Step(`^a "([^"]+)" user saves product line (\d+) with harga beli "([^"]+)"$`, s.saveWithCost)
	sc.Step(`^a "([^"]+)" user saves product line (\d+) as Tidak Ditawarkan$`, s.saveNoOffer)
	sc.Step(`^the user saves product line (\d+) at harga jual "([^"]+)"$`, s.saveAtPrice)
	sc.Step(`^product line (\d+) offers the second product at harga jual "([^"]+)"$`, s.lineOffersSecond)
	sc.Step(`^product line (\d+) sells at "([^"]+)" and costs "([^"]+)"$`, s.lineSellsCosts)
	sc.Step(`^the user creates a quotation priced "([^"]+)" with discount steps "([^"]+)"$`, s.createWithSteps)
	sc.Step(`^the user creates a quotation priced "([^"]+)" with (\d+) nominal discount steps of "([^"]+)"$`, s.createWithNSteps)
	sc.Step(`^the user creates a quotation priced "([^"]+)" with shipping 50000 and discount steps "([^"]+)"$`, s.createShippedWithSteps)
	sc.Step(`^the quotation still names the first client$`, s.keepsFirstClient)
	sc.Step(`^the total discount is "([^"]+)"$`, s.totalDiscountIs)
	sc.Step(`^the step amounts are "([^"]+)"$`, s.stepAmountsAre)
	sc.Step(`^the discount steps are still "([^"]+)"$`, s.stepsStill)
	sc.Step(`^the discount percent is "([^"]+)"$`, s.discountPctIs)
	sc.Step(`^the line discounts are "([^"]+)" and add up to the total$`, s.lineDiscountsAre)
	sc.Step(`^the user creates a quotation of one line at 10000 with shipping 50000, PPN (on|off) and shipping PPN (on|off)$`, s.createTaxed)
	sc.Step(`^the quotation stores DPP "([^"]+)", PPN "([^"]+)" and grand total "([^"]+)"$`, s.storesTax)
	sc.Step(`^the user creates a quotation with (validityDays|shippingDays) (-?\d+)$`, s.createWithDays)
	sc.Step(`^the quotation stores (validityDays|shippingDays) (\d+)$`, s.daysStored)
	sc.Step(`^a draft quotation without a validity$`, s.createWithoutValidity)
	sc.Step(`^the user saves the header with validityDays (-?\d+)$`, s.saveHeaderDays)
	sc.Step(`^the user cancels the new revision giving a reason$`, s.cancelNewRevision)
	sc.Step(`^the original quotation history ends moving to sent noting "([^"]+)"$`, s.originalHistoryNotes)
	sc.Step(`^the user revises the original quotation again$`, s.reviseOriginal)
	sc.Step(`^the user revises the new revision$`, s.reviseNewRevision)
	sc.Step(`^the new revision is a draft numbered as the base with "([^"]+)"$`, s.newNumbered)
	sc.Step(`^the user moves the quotation to (an unknown client|an inactive client|the sister company with an inactive narahubung)$`, s.moveToBadClient)
	sc.Step(`^the user notes the quotation number$`, s.noteNumber)
	sc.Step(`^the user creates a quotation the database refuses$`, s.createRefusedByDB)
	sc.Step(`^the next quotation number follows the noted one$`, s.nextFollowsNoted)
	sc.Step(`^the user (sends|cancels|revises|saves) the quotation with If-Match "([^"]+)"$`, s.moveWithIfMatch)
}
