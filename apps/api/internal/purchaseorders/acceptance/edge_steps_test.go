package acceptance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// storedLines reads lines, unredacted, as superadmin.
func (s *scenarioState) storedLines() ([]purchaseorders.PurchaseOrderItem, error) {
	if err := s.listPOItems(); err != nil {
		return nil, err
	}
	if s.last.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("items want 200 got %d body=%s", s.last.StatusCode, s.body)
	}
	var rows []purchaseorders.PurchaseOrderItem
	return rows, json.Unmarshal(s.body, &rows)
}

// storedEdit rebuilds Ubah PO as stored.
func (s *scenarioState) storedEdit() (purchaseorders.UpdateItemsRequest, string, error) {
	rows, err := s.storedLines()
	if err != nil {
		return purchaseorders.UpdateItemsRequest{}, "", err
	}
	version, err := s.currentVersion()
	if err != nil {
		return purchaseorders.UpdateItemsRequest{}, "", err
	}
	po, err := s.readPO()
	if err != nil {
		return purchaseorders.UpdateItemsRequest{}, "", err
	}
	req := purchaseorders.UpdateItemsRequest{DiscountPct: po.DiscountPct, DiscountSteps: po.DiscountSteps, Notes: po.Notes}
	for _, r := range rows {
		if r.ItemType == "shipping" {
			price := r.SellingPrice
			req.ShippingAddress, req.ShippingDays, req.ShippingCost = r.ShipDestination, r.ShippingDays, &price
			continue
		}
		id, available := r.ID, r.IsAvailable
		req.Items = append(req.Items, purchaseorders.UpdateItemsLine{
			ID: &id, QuotationItemID: r.QuotationItemID, OfferedItemID: r.OfferedItemID,
			ItemName: r.ItemName, ItemCode: r.ItemCode, Qty: r.Qty, UnitID: r.UnitID,
			SellingPrice: r.SellingPrice, CostPrice: r.CostPrice, IsAvailable: &available,
			ShipDestination: r.ShipDestination, VendorProductID: r.VendorProductID,
		})
	}
	return req, version, nil
}

// resend saves the stored PO, edited.
func (s *scenarioState) resend(edit func(*purchaseorders.UpdateItemsRequest)) error {
	req, version, err := s.storedEdit()
	if err != nil {
		return err
	}
	edit(&req)
	return s.sendRequestWithHeaders(http.MethodPut, s.poPath("/items"), req, map[string]string{"If-Match": version})
}

func (s *scenarioState) resendAsStored() error {
	return s.resend(func(*purchaseorders.UpdateItemsRequest) {})
}

func (s *scenarioState) resendWithoutIDs() error {
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) {
		for i := range req.Items {
			req.Items[i].ID = nil
		}
	})
}

func (s *scenarioState) resendQty(qty string) error {
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) {
		for i := range req.Items {
			req.Items[i].Qty = qty
		}
	})
}

func (s *scenarioState) resendCost(cost string) error {
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) {
		req.Items[0].CostPrice = &cost
	})
}

func (s *scenarioState) resendWithoutVendor() error {
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) {
		req.Items[0].VendorProductID, req.Items[0].CostPrice = nil, nil
	})
}

// Neither shipping line nor destinations.
func (s *scenarioState) resendNoAddress() error {
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) {
		req.ShippingAddress, req.ShippingDays, req.ShippingCost = nil, nil, nil
		for i := range req.Items {
			req.Items[i].ShipDestination = nil
		}
	})
}

// Only the shipping line is addressed.
func (s *scenarioState) resendShippingOnly() error {
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) {
		req.ShippingAddress = &testShipDestination
		for i := range req.Items {
			req.Items[i].ShipDestination = nil
		}
	})
}

func (s *scenarioState) resendShippingDays(days int) error {
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) { req.ShippingDays = &days })
}

func (s *scenarioState) resendTermsAndRef(terms, ref string) error {
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) {
		req.PaymentTerms, req.ClientRefNo = &terms, &ref
	})
}

// Percent mode replaces the steps.
func (s *scenarioState) resendPercent(pct string) error {
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) {
		req.DiscountPct, req.DiscountSteps = pct, nil
	})
}

func (s *scenarioState) resendNominalStep(amount string) error {
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) {
		req.DiscountPct = "0"
		req.DiscountSteps = []validate.DiscountStep{{Kind: validate.DiscountNominal, Value: amount}}
	})
}

func (s *scenarioState) resendSellingPrice(price string) error {
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) {
		for i := range req.Items {
			req.Items[i].SellingPrice = price
		}
	})
}

// roleResend sends the input role's edit.
func (s *scenarioState) roleResend(change string) error {
	req, version, err := s.storedEdit()
	if err != nil {
		return err
	}
	switch change {
	case "with harga beli \"75000\" and a new sale":
		cost, terms := "75000", "Net 99"
		req.DiscountPct, req.PaymentTerms = "50", &terms
		for i := range req.Items {
			req.Items[i].CostPrice = &cost
			req.Items[i].SellingPrice, req.Items[i].Qty, req.Items[i].ItemName = "999999", "9", "Diubah Input"
		}
	case "plus a new line":
		extra := req.Items[0]
		extra.ID = nil
		req.Items = append(req.Items, extra)
	case "without the last line":
		req.Items = req.Items[:len(req.Items)-1]
	case "with a line missing its id":
		req.Items[0].ID = nil
	case "with one line sent twice":
		req.Items[len(req.Items)-1] = req.Items[0]
	default:
		return fmt.Errorf("unknown change %q", change)
	}
	return s.sendAsRoleWithHeaders(http.MethodPut, "/api/v1"+s.poPath("/items"), req,
		map[string]string{"If-Match": version})
}

func (s *scenarioState) productLineKeepsSale(n int, price, qty string) error {
	line, err := s.productLine(n)
	if err != nil {
		return err
	}
	if !numericEquals(line.SellingPrice, price) || !numericEquals(line.Qty, qty) {
		return fmt.Errorf("line %d sells %s x %s, want %s x %s", n, line.Qty, line.SellingPrice, qty, price)
	}
	return nil
}

func (s *scenarioState) productLineCosts(n int, cost string) error {
	line, err := s.productLine(n)
	if err != nil {
		return err
	}
	if line.CostPrice == nil || !numericEquals(*line.CostPrice, cost) {
		return fmt.Errorf("line %d costs %v, want %s", n, line.CostPrice, cost)
	}
	return nil
}

func (s *scenarioState) productLineNamed(n int, name string) error {
	line, err := s.productLine(n)
	if err != nil {
		return err
	}
	if line.ItemName != name {
		return fmt.Errorf("line %d is named %q, want %q", n, line.ItemName, name)
	}
	return nil
}

// The vendor link's catalog price.
func (s *scenarioState) catalogPriceOfLine(n int, want string) error {
	line, err := s.productLine(n)
	if err != nil {
		return err
	}
	if line.VendorProductID == nil {
		return fmt.Errorf("line %d has no vendor link", n)
	}
	var got string
	if err := testutil.Pool(s.t).QueryRow(context.Background(),
		`SELECT cost_price::text FROM vendor_products WHERE id = $1`, *line.VendorProductID).Scan(&got); err != nil {
		return err
	}
	if !numericEquals(got, want) {
		return fmt.Errorf("catalog price %s, want %s", got, want)
	}
	return nil
}

func (s *scenarioState) readPOFresh() (purchaseorders.PurchaseOrder, error) {
	if err := s.readPOByQuotation(); err != nil {
		return purchaseorders.PurchaseOrder{}, err
	}
	return s.readPO()
}

func optText(p *string) string {
	if p == nil {
		return "<none>"
	}
	return *p
}

func (s *scenarioState) poTermsAndRef(terms, ref string) error {
	po, err := s.readPOFresh()
	if err != nil {
		return err
	}
	if optText(po.PaymentTerms) != terms || optText(po.ClientRefNo) != ref {
		return fmt.Errorf("want terms %q ref %q got %q %q", terms, ref, optText(po.PaymentTerms), optText(po.ClientRefNo))
	}
	return nil
}

func (s *scenarioState) poDiscountReads(pct string) error {
	if _, err := s.readPOFresh(); err != nil {
		return err
	}
	return s.poDiscountEquals(pct)
}

// "pct 5 10000" per step.
func (s *scenarioState) poDiscountSteps(csv string) error {
	po, err := s.readPOFresh()
	if err != nil {
		return err
	}
	got := make([]string, 0, len(po.DiscountSteps))
	for _, st := range po.DiscountSteps {
		got = append(got, fmt.Sprintf("%s %s %s", st.Kind, trimNumeric(st.Value), trimNumeric(st.Amount)))
	}
	want := []string{}
	for _, w := range strings.Split(csv, ",") {
		if w = strings.TrimSpace(w); w != "" {
			want = append(want, w)
		}
	}
	if !slices.Equal(got, want) {
		return fmt.Errorf("want steps %v got %v", want, got)
	}
	return nil
}

func (s *scenarioState) poTotalDiscount(want string) error {
	po, err := s.readPOFresh()
	if err != nil {
		return err
	}
	if !numericEquals(po.PoTotalDiscount, want) {
		return fmt.Errorf("total discount %s, want %s", po.PoTotalDiscount, want)
	}
	return nil
}

// Steps read "pct 5, nominal 1000".
func (s *scenarioState) acceptedQuotationWithSteps(csv string) error {
	var steps []validate.DiscountStep
	for _, part := range strings.Split(csv, ",") {
		f := strings.Fields(part)
		if len(f) != 2 {
			return fmt.Errorf("bad step %q", part)
		}
		steps = append(steps, validate.DiscountStep{Kind: validate.DiscountKind(f[0]), Value: f[1]})
	}
	return s.acceptedQuotationFrom(quotations.CreateRequest{
		ValidityDays: testutil.Validity(), CompanyClientID: defaultCompany, DiscountPct: "0", DiscountSteps: steps,
		Items: []quotations.CreateItem{{
			RequestedName: "Tali Diskon", Qty: "2", UnitID: defaultUnit, SellingPrice: "100000",
			ShipDestination: &testShipDestination,
		}},
	})
}

func (s *scenarioState) acceptedQuotationWithTerms(terms, ref string) error {
	return s.acceptedQuotationFrom(quotations.CreateRequest{
		ValidityDays: testutil.Validity(), CompanyClientID: defaultCompany, DiscountPct: "0",
		PaymentTerms: &terms, ClientRefNo: &ref,
		Items: []quotations.CreateItem{{
			RequestedName: "Tali Syarat", Qty: "2", UnitID: defaultUnit, SellingPrice: "100000",
			ShipDestination: &testShipDestination,
		}},
	})
}

func (s *scenarioState) readInvoiceDetail() (invoices.InvoiceDetail, error) {
	var inv invoices.InvoiceDetail
	if err := s.readInvoiceByQuotation(); err != nil {
		return inv, err
	}
	if s.last.StatusCode != http.StatusOK {
		return inv, fmt.Errorf("invoice want 200 got %d body=%s", s.last.StatusCode, s.body)
	}
	return inv, json.Unmarshal(s.body, &inv)
}

func (s *scenarioState) invoiceTermsAndRef(terms, ref string) error {
	inv, err := s.readInvoiceDetail()
	if err != nil {
		return err
	}
	if optText(inv.PaymentTerms) != terms || optText(inv.ClientRefNo) != ref {
		return fmt.Errorf("invoice terms %q ref %q, want %q %q", optText(inv.PaymentTerms), optText(inv.ClientRefNo), terms, ref)
	}
	return nil
}

func (s *scenarioState) invoiceDueAfter(days int) error {
	inv, err := s.readInvoiceDetail()
	if err != nil {
		return err
	}
	if inv.DueDate == nil {
		return fmt.Errorf("invoice has no due date")
	}
	if got := int(inv.DueDate.Sub(inv.InvoiceDate).Hours() / 24); got != days {
		return fmt.Errorf("due %d days after the invoice date, want %d", got, days)
	}
	return nil
}

// askDeliveryNoteNumber issues or reads it.
func (s *scenarioState) askDeliveryNoteNumber() error {
	return s.sendRequest(http.MethodGet, s.poPath("/delivery-note/number"), nil)
}

func (s *scenarioState) answeredNumber() (string, error) {
	if s.last.StatusCode != http.StatusOK {
		return "", fmt.Errorf("number want 200 got %d body=%s", s.last.StatusCode, s.body)
	}
	var resp purchaseorders.DeliveryNoteNumberResponse
	if err := json.Unmarshal(s.body, &resp); err != nil {
		return "", err
	}
	if !strings.HasPrefix(resp.DeliveryNoteNumber, "DN-") {
		return "", fmt.Errorf("not a delivery note number: %s", s.body)
	}
	return resp.DeliveryNoteNumber, nil
}

func (s *scenarioState) issueDeliveryNote() error {
	if err := s.askDeliveryNoteNumber(); err != nil {
		return err
	}
	dn, err := s.answeredNumber()
	s.dnNumber = dn
	return err
}

// First answer noted, later ones compared.
func (s *scenarioState) answerCarriesIssuedNumber() error {
	dn, err := s.answeredNumber()
	if err != nil {
		return err
	}
	if s.dnNumber == "" {
		s.dnNumber = dn
		return nil
	}
	if dn != s.dnNumber {
		return fmt.Errorf("number changed from %s to %s", s.dnNumber, dn)
	}
	return nil
}

func (s *scenarioState) answerCarriesANumber() error {
	_, err := s.answeredNumber()
	return err
}

func (s *scenarioState) roleAsksNumber() error {
	return s.sendAsRole(http.MethodGet, "/api/v1"+s.poPath("/delivery-note/number"), nil)
}

func (s *scenarioState) historyNotesOnce(note string) error {
	rows, err := s.poHistory()
	if err != nil {
		return err
	}
	n := 0
	for _, r := range rows {
		if r.Note != nil && *r.Note == note {
			n++
		}
	}
	if n != 1 {
		return fmt.Errorf("history notes %q %d times, want once", note, n)
	}
	return nil
}

func (s *scenarioState) historyNotesIssueOnce() error {
	return s.historyNotesOnce("Nomor Surat Jalan " + s.dnNumber + " diterbitkan")
}

// historyMovesTo counts moves into status.
func (s *scenarioState) historyMovesTo(to string, want int) error {
	rows, err := s.poHistory()
	if err != nil {
		return err
	}
	n := 0
	for _, r := range rows {
		if string(r.ToStatus) == to && (r.FromStatus == nil || string(*r.FromStatus) != to) {
			n++
		}
	}
	if n != want {
		return fmt.Errorf("history moves to %s %d times, want %d", to, n, want)
	}
	return nil
}

func (s *scenarioState) invoiceNumberFollowsNote() error {
	po, err := s.readPOFresh()
	if err != nil {
		return err
	}
	if po.DeliveryNoteNumber == nil {
		return fmt.Errorf("delivered PO has no note number: %s", s.body)
	}
	inv, err := s.readInvoiceDetail()
	if err != nil {
		return err
	}
	if want := "INV-" + strings.TrimPrefix(*po.DeliveryNoteNumber, "DN-"); inv.InvoiceNo != want {
		return fmt.Errorf("invoice %s, want %s", inv.InvoiceNo, want)
	}
	return nil
}

// twoPOsInWork keeps the second current.
func (s *scenarioState) twoPOsInWork() error {
	for i := range s.pair {
		if err := s.acceptedQuotation(); err != nil {
			return err
		}
		if err := s.reachPOStatus("ON_PROGRESS"); err != nil {
			return err
		}
		s.pair[i] = s.poID
	}
	return nil
}

// runningNo reads DN-00007/GNS/X/2026.
var runningNo = regexp.MustCompile(`^DN-(\d+)/`)

func (s *scenarioState) numberOf(poID int64) (int, error) {
	s.poID = poID
	if err := s.issueDeliveryNote(); err != nil {
		return 0, err
	}
	m := runningNo.FindStringSubmatch(s.dnNumber)
	if m == nil {
		return 0, fmt.Errorf("unexpected number %s", s.dnNumber)
	}
	return strconv.Atoi(m[1])
}

// Second downloads first, so runs first.
func (s *scenarioState) notesFollowDownloadOrder() error {
	second, err := s.numberOf(s.pair[1])
	if err != nil {
		return err
	}
	first, err := s.numberOf(s.pair[0])
	if err != nil {
		return err
	}
	if second+1 != first {
		return fmt.Errorf("second PO took %d, first %d, want first = second + 1", second, first)
	}
	return nil
}

func (s *scenarioState) otherPOTakesNewNumber() error {
	issued := s.dnNumber
	if err := s.acceptedQuotation(); err != nil {
		return err
	}
	if err := s.reachPOStatus("ON_PROGRESS"); err != nil {
		return err
	}
	if err := s.issueDeliveryNote(); err != nil {
		return err
	}
	if s.dnNumber == issued {
		return fmt.Errorf("number %s issued twice", issued)
	}
	return nil
}

// Notes outside the PO's own lines.
func (s *scenarioState) saveNoteOnLine(lineID int64, note string) error {
	version, err := s.currentVersion()
	if err != nil {
		return err
	}
	body := purchaseorders.UpdateDeliveryNoteRequest{Notes: []purchaseorders.DeliveryNoteLineNote{{LineID: lineID, Note: note}}}
	return s.sendRequestWithHeaders(http.MethodPatch, s.poPath("/delivery-note"), body,
		map[string]string{"If-Match": version})
}

func (s *scenarioState) saveRepeatedNote(n int, ch string, line int) error {
	return s.saveNote(strings.Repeat(ch, n), line)
}

func (s *scenarioState) saveNoteOnOtherPO() error {
	otherID, err := s.otherPOID()
	if err != nil {
		return err
	}
	keep := s.poID
	s.poID = otherID
	rows, err := s.storedLines()
	s.poID = keep
	if err != nil {
		return err
	}
	return s.saveNoteOnLine(rows[0].ID, "Baris PO lain")
}

func (s *scenarioState) saveNoteOnShippingLine() error {
	rows, err := s.storedLines()
	if err != nil {
		return err
	}
	for _, r := range rows {
		if r.ItemType == "shipping" {
			return s.saveNoteOnLine(r.ID, "Ongkir")
		}
	}
	return fmt.Errorf("no shipping line: %s", s.body)
}

func (s *scenarioState) saveNotes(notes []purchaseorders.DeliveryNoteLineNote) error {
	version, err := s.currentVersion()
	if err != nil {
		return err
	}
	return s.sendRequestWithHeaders(http.MethodPatch, s.poPath("/delivery-note"),
		purchaseorders.UpdateDeliveryNoteRequest{Notes: notes}, map[string]string{"If-Match": version})
}

func (s *scenarioState) saveLineTwice() error {
	line, err := s.productLine(1)
	if err != nil {
		return err
	}
	return s.saveNotes([]purchaseorders.DeliveryNoteLineNote{{LineID: line.ID, Note: "a"}, {LineID: line.ID, Note: "b"}})
}

func (s *scenarioState) saveEmptyNoteList() error {
	return s.saveNotes([]purchaseorders.DeliveryNoteLineNote{})
}

func (s *scenarioState) lineNoteOfLength(n, want int) error {
	line, err := s.productLine(n)
	if err != nil {
		return err
	}
	if line.DnNote == nil || utf8.RuneCountInString(*line.DnNote) != want {
		return fmt.Errorf("line %d note %v, want %d characters", n, line.DnNote, want)
	}
	return nil
}

func (s *scenarioState) lineHasEmptyNote(n int) error {
	line, err := s.productLine(n)
	if err != nil {
		return err
	}
	if line.DnNote == nil || *line.DnNote != "" {
		return fmt.Errorf("line %d note %v, want saved empty", n, line.DnNote)
	}
	return nil
}

func (s *scenarioState) lineHasNoSavedNote(n int) error {
	line, err := s.productLine(n)
	if err != nil {
		return err
	}
	if line.DnNote != nil {
		return fmt.Errorf("line %d has note %q, want none", n, *line.DnNote)
	}
	return nil
}

func (s *scenarioState) linesAre(state string) error {
	po, err := s.readPOFresh()
	if err != nil {
		return err
	}
	if po.LinesLocked != (state == "locked") {
		return fmt.Errorf("linesLocked=%v, want %s", po.LinesLocked, state)
	}
	return nil
}

// Any issue carrying the gap.
func (s *scenarioState) gateRefusesWith(code string) error {
	if s.last.StatusCode != http.StatusUnprocessableEntity {
		return fmt.Errorf("want 422 got %d body=%s", s.last.StatusCode, s.body)
	}
	var problem purchaseorders.IncompleteProblem
	if err := json.Unmarshal(s.body, &problem); err != nil {
		return err
	}
	if problem.Code != purchaseorders.IncompleteCode {
		return fmt.Errorf("want code %s got %s", purchaseorders.IncompleteCode, s.body)
	}
	if !slices.Contains(gapCodes(problem.Issues), code) {
		return fmt.Errorf("want gap %s got %s", code, s.body)
	}
	return nil
}

func gapCodes(issues []purchaseorders.CompletenessIssue) []string {
	out := []string{}
	for _, is := range issues {
		for _, g := range is.Missing {
			out = append(out, string(g.Code))
		}
	}
	sort.Strings(out)
	return out
}

func (s *scenarioState) readReadiness() error {
	return s.sendRequest(http.MethodGet, s.poPath("/readiness"), nil)
}

func (s *scenarioState) readinessLists(csv string) error {
	if s.last.StatusCode != http.StatusOK {
		return fmt.Errorf("readiness want 200 got %d body=%s", s.last.StatusCode, s.body)
	}
	var resp purchaseorders.ReadinessResponse
	if err := json.Unmarshal(s.body, &resp); err != nil {
		return err
	}
	if resp.Issues == nil {
		return fmt.Errorf("issues must be a list, body=%s", s.body)
	}
	want := []string{}
	for _, c := range strings.Split(csv, ",") {
		if c = strings.TrimSpace(c); c != "" {
			want = append(want, c)
		}
	}
	sort.Strings(want)
	if got := gapCodes(resp.Issues); !slices.Equal(got, want) {
		return fmt.Errorf("want gaps %v got %v", want, got)
	}
	return nil
}

// NPWP "" stores none.
func (s *scenarioState) clientNPWP(npwp, country string) error {
	var v *string
	if npwp != "" {
		v = &npwp
	}
	return s.execFixture(`UPDATE company_client SET npwp = $2, country_code = $3 WHERE id = $1`,
		s.gate.clientID, v, country)
}

func (s *scenarioState) poPredatesVendorRule() error {
	return s.execFixture(`UPDATE purchase_orders SET vendor_reach_gated = FALSE WHERE id = $1`, s.poID)
}

func (s *scenarioState) sisterNPWP(npwp string) error {
	return s.execFixture(`UPDATE company_client SET npwp = $2 WHERE id = $1`, s.sister.id, npwp)
}

func (s *scenarioState) sisterDeactivated() error {
	return s.execFixture(`UPDATE company_client SET is_active = FALSE WHERE id = $1`, s.sister.id)
}

func (s *scenarioState) sisterNumberedPOCancelled() error {
	qID, poID, number := s.quotationID, s.poID, s.poNumber
	defer func() { s.quotationID, s.poID, s.poNumber = qID, poID, number }()
	if err := s.acceptedQuotationForCompany(s.sister.id); err != nil {
		return err
	}
	if err := s.editPODetails(number); err != nil {
		return err
	}
	if err := s.statusEquals(http.StatusNoContent); err != nil {
		return err
	}
	return s.reachPOStatus("CANCELLED")
}

func (s *scenarioState) clearContact() error {
	version, err := s.currentVersion()
	if err != nil {
		return err
	}
	body := purchaseorders.ChangeClientRequest{ClientID: s.gate.clientID}
	return s.sendRequestWithHeaders(http.MethodPatch, s.poPath("/client"), body, map[string]string{"If-Match": version})
}

func (s *scenarioState) poHasNoContact() error {
	po, err := s.readPOFresh()
	if err != nil {
		return err
	}
	if po.ContactID != nil || po.ContactName != nil {
		return fmt.Errorf("want no narahubung got %s", s.body)
	}
	return nil
}

func (s *scenarioState) noteVersion() error {
	v, err := s.currentVersion()
	s.version = v
	return err
}

func (s *scenarioState) versionUnchanged() error {
	v, err := s.currentVersion()
	if err != nil {
		return err
	}
	if v != s.version {
		return fmt.Errorf("row version moved from %s to %s", s.version, v)
	}
	return nil
}

// writeWithIfMatch sends one guarded write.
func (s *scenarioState) writeWithIfMatch(write, header string) error {
	rows, err := s.storedLines()
	if err != nil {
		return err
	}
	if err := s.noteVersion(); err != nil {
		return err
	}
	var method, path string
	var body any
	switch write {
	case "items":
		req, _, err := s.storedEdit()
		if err != nil {
			return err
		}
		method, path, body = http.MethodPut, "/items", req
	case "details":
		method, path, body = http.MethodPatch, "/details", purchaseorders.UpdateDetailsRequest{PoNumber: "PO/IFMATCH", PoDate: "2026-02-01"}
	case "notes":
		method, path, body = http.MethodPatch, "/notes", purchaseorders.UpdateNotesRequest{Notes: "Catatan"}
	case "delivery note":
		method, path = http.MethodPatch, "/delivery-note"
		body = purchaseorders.UpdateDeliveryNoteRequest{Notes: []purchaseorders.DeliveryNoteLineNote{{LineID: rows[0].ID, Note: "x"}}}
	case "client":
		contact := int64(1)
		method, path, body = http.MethodPatch, "/client", purchaseorders.ChangeClientRequest{ClientID: defaultCompany, ContactID: &contact}
	default:
		return fmt.Errorf("unknown write %q", write)
	}
	headers := map[string]string{}
	if header != "none" {
		headers["If-Match"] = header
	}
	return s.sendRequestWithHeaders(method, s.poPath(path), body, headers)
}

func (s *scenarioState) problemCode(code string) error {
	var problem struct {
		Code string `json:"code"`
	}
	if err := json.Unmarshal(s.body, &problem); err != nil {
		return fmt.Errorf("decode problem: %w body=%s", err, s.body)
	}
	if problem.Code != code {
		return fmt.Errorf("want code %q got %s", code, s.body)
	}
	return nil
}

func registerEdgeSteps(sc *godog.ScenarioContext, s *scenarioState) {
	sc.Step(`^the user resends the stored lines$`, s.resendAsStored)
	sc.Step(`^the user resends the stored lines without their ids$`, s.resendWithoutIDs)
	sc.Step(`^the user resends the stored lines with qty "([^"]+)"$`, s.resendQty)
	sc.Step(`^the user resends the stored lines with harga beli "([^"]+)"$`, s.resendCost)
	sc.Step(`^the user resends the stored lines without a vendor$`, s.resendWithoutVendor)
	sc.Step(`^the user resends the stored lines with no address anywhere$`, s.resendNoAddress)
	sc.Step(`^the user resends the stored lines addressed only on the shipping line$`, s.resendShippingOnly)
	sc.Step(`^the user resends the stored lines with shipping days (-?\d+)$`, s.resendShippingDays)
	sc.Step(`^the user resends the stored lines with payment terms "([^"]*)" and client reference "([^"]*)"$`, s.resendTermsAndRef)
	sc.Step(`^the user resends the stored lines with discount "([^"]*)"$`, s.resendPercent)
	sc.Step(`^the user resends the stored lines with a nominal discount of "([^"]+)"$`, s.resendNominalStep)
	sc.Step(`^the user resends the stored lines with selling price "([^"]+)"$`, s.resendSellingPrice)
	sc.Step(`^that user resends the stored lines (.+)$`, s.roleResend)
	sc.Step(`^product line (\d+) keeps selling price "([^"]+)" and qty "([^"]+)"$`, s.productLineKeepsSale)
	sc.Step(`^product line (\d+) costs "([^"]+)"$`, s.productLineCosts)
	sc.Step(`^product line (\d+) is named "([^"]+)"$`, s.productLineNamed)
	sc.Step(`^the catalog price of product line (\d+)'s vendor is "([^"]+)"$`, s.catalogPriceOfLine)
	sc.Step(`^the PO payment terms are "([^"]+)" and its client reference "([^"]+)"$`, s.poTermsAndRef)
	sc.Step(`^the PO now has the discount "([^"]+)"$`, s.poDiscountReads)
	sc.Step(`^the PO discount steps are "([^"]*)"$`, s.poDiscountSteps)
	sc.Step(`^the PO total discount is "([^"]+)"$`, s.poTotalDiscount)
	sc.Step(`^an accepted quotation with discount steps "([^"]+)"$`, s.acceptedQuotationWithSteps)
	sc.Step(`^an accepted quotation with payment terms "([^"]+)" and client reference "([^"]+)"$`, s.acceptedQuotationWithTerms)
	sc.Step(`^the invoice payment terms are "([^"]+)" and its client reference "([^"]+)"$`, s.invoiceTermsAndRef)
	sc.Step(`^the invoice falls due (\d+) days after its date$`, s.invoiceDueAfter)
	sc.Step(`^the user asks for the delivery note number$`, s.askDeliveryNoteNumber)
	sc.Step(`^the delivery note number is issued$`, s.issueDeliveryNote)
	sc.Step(`^the answer carries the issued delivery note number$`, s.answerCarriesIssuedNumber)
	sc.Step(`^the answer carries a delivery note number$`, s.answerCarriesANumber)
	sc.Step(`^that user asks for the delivery note number$`, s.roleAsksNumber)
	sc.Step(`^the PO history notes the issued number once$`, s.historyNotesIssueOnce)
	sc.Step(`^the PO history notes "([^"]+)" once$`, s.historyNotesOnce)
	sc.Step(`^the PO history moves to "([^"]+)" (\d+) times?$`, s.historyMovesTo)
	sc.Step(`^the invoice number follows the delivery note number$`, s.invoiceNumberFollowsNote)
	sc.Step(`^two POs in work$`, s.twoPOsInWork)
	sc.Step(`^the second PO's note downloaded first runs just before the first's$`, s.notesFollowDownloadOrder)
	sc.Step(`^another PO in work takes a new delivery note number$`, s.otherPOTakesNewNumber)
	sc.Step(`^the user saves a note of (\d+) "([^"]+)" characters on product line (\d+)$`, s.saveRepeatedNote)
	sc.Step(`^the user saves a note on a product line of another PO$`, s.saveNoteOnOtherPO)
	sc.Step(`^the user saves a note on the shipping line$`, s.saveNoteOnShippingLine)
	sc.Step(`^the user saves two notes on product line 1$`, s.saveLineTwice)
	sc.Step(`^the user saves an empty note list$`, s.saveEmptyNoteList)
	sc.Step(`^product line (\d+) has a saved note of (\d+) characters$`, s.lineNoteOfLength)
	sc.Step(`^product line (\d+) has an empty saved note$`, s.lineHasEmptyNote)
	sc.Step(`^product line (\d+) has no saved note$`, s.lineHasNoSavedNote)
	sc.Step(`^the PO lines are (locked|open)$`, s.linesAre)
	sc.Step(`^the gate refuses with the gap "([^"]+)"$`, s.gateRefusesWith)
	sc.Step(`^the user reads the PO readiness$`, s.readReadiness)
	sc.Step(`^the readiness lists the gaps "([^"]*)"$`, s.readinessLists)
	sc.Step(`^the client's NPWP is "([^"]*)" in country "([^"]+)"$`, s.clientNPWP)
	sc.Step(`^the PO predates the vendor reach rule$`, s.poPredatesVendorRule)
	sc.Step(`^the sister company's NPWP becomes "([^"]+)"$`, s.sisterNPWP)
	sc.Step(`^the sister company is deactivated$`, s.sisterDeactivated)
	sc.Step(`^the sister company has a cancelled PO numbered like this one$`, s.sisterNumberedPOCancelled)
	sc.Step(`^the user clears the PO's narahubung$`, s.clearContact)
	sc.Step(`^the PO has no narahubung$`, s.poHasNoContact)
	sc.Step(`^the PO row version is noted$`, s.noteVersion)
	sc.Step(`^the PO row version is unchanged$`, s.versionUnchanged)
	sc.Step(`^the user sends the PO (items|details|notes|delivery note|client) write with If-Match "([^"]*)"$`, s.writeWithIfMatch)
	sc.Step(`^that user reads the PO readiness$`, func() error {
		return s.sendAsRole(http.MethodGet, "/api/v1"+s.poPath("/readiness"), nil)
	})
	sc.Step(`^the problem code is "([^"]+)"$`, s.problemCode)
}
