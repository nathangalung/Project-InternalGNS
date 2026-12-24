package acceptance_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/tz"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const (
	defaultUserID     int64 = 1
	defaultCompany    int64 = 1
	incompleteCompany int64 = 2
	defaultUnit       int16 = 19
)

// The ON_PROGRESS gate refuses unaddressed goods.
var testShipDestination = "Pelabuhan Tanjung Priok, Jakarta Utara"

type scenarioState struct {
	t           *testing.T
	srv         *httptest.Server
	last        *http.Response
	body        []byte
	userID      int64
	quotationID int64
	poID        int64
	// dnSrv has templates, which FullServer omits.
	dnSrv    *httptest.Server
	dnNumber string
	// appSrv runs the production router.
	appSrv    *httptest.Server
	cleaner   *testutil.Cleaner
	roleToken string
	roleUsed  bool
	// gate holds the readiness fixture.
	gate *readinessFixture
	// poNumber is the number accept entered.
	poNumber string
	// bareAccept leaves the PO numberless.
	bareAccept bool
	// sister is the other holding member.
	sister *sisterCompany
	// version is a noted row version.
	version string
	// pair holds two POs in work.
	pair [2]int64
	// firstInvoice is the PO's first.
	firstInvoice int64
}

func (s *scenarioState) reset() error {
	pool := testutil.Pool(s.t)
	return testutil.ResetCommercialDomain(context.Background(), pool)
}

func (s *scenarioState) sendRequest(method, path string, body any) error {
	return s.sendRequestWithHeaders(method, path, body, nil)
}

func (s *scenarioState) sendRequestWithHeaders(
	method, path string, body any, headers map[string]string,
) error {
	var rdr io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rdr = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, s.srv.URL+path, rdr)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := s.srv.Client().Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		return err
	}
	s.last = res
	s.body = raw
	return nil
}

func (s *scenarioState) authenticatedUser(id int64) error {
	s.userID = id
	s.srv = testutil.FullServer(s.t, id)
	return nil
}

func (s *scenarioState) emptyDomain() error { return s.reset() }

// Accept a quotation, creating PO.
func (s *scenarioState) acceptedQuotation() error {
	return s.acceptedQuotationForCompany(defaultCompany)
}

// Company 2 lacks NPWP, address and contact.
func (s *scenarioState) acceptedQuotationIncompleteClient() error {
	return s.acceptedQuotationForCompany(incompleteCompany)
}

func (s *scenarioState) acceptedQuotationForCompany(companyID int64) error {
	return s.acceptedQuotationWith(companyID, quotations.CreateItem{
		RequestedName:   "Test Product",
		Qty:             "2",
		UnitID:          defaultUnit,
		SellingPrice:    "100000",
		ShipDestination: &testShipDestination,
	})
}

func (s *scenarioState) acceptedQuotationWith(companyID int64, item quotations.CreateItem) error {
	return s.acceptedQuotationFrom(quotations.CreateRequest{
		ValidityDays:    testutil.Validity(),
		CompanyClientID: companyID,
		DiscountPct:     "0",
		Items:           []quotations.CreateItem{item},
	})
}

// acceptedQuotationFrom creates and accepts.
func (s *scenarioState) acceptedQuotationFrom(create quotations.CreateRequest) error {
	lines := testutil.OfferLines(s.t, context.Background(), testutil.Pool(s.t), create.Items)
	for i, l := range lines {
		if create.Items[i].OfferedItemID == nil && l.OfferedItemID != nil {
			s.cleaner.Item(*l.OfferedItemID)
		}
	}
	create.Items = lines
	if err := s.sendRequest(http.MethodPost, "/quotations/", create); err != nil {
		return err
	}
	if s.last.StatusCode != http.StatusCreated {
		return fmt.Errorf("create want 201 got %d body=%s", s.last.StatusCode, s.body)
	}
	var resp map[string]int64
	if err := json.Unmarshal(s.body, &resp); err != nil {
		return err
	}
	s.quotationID = resp["id"]
	// Registered first, so failures still clean up.
	s.cleaner.Quotation(s.quotationID)

	if err := s.sendRequestWithHeaders(http.MethodPost, "/quotations/"+strconv.FormatInt(s.quotationID, 10)+"/send", nil,
		testutil.QuotationIfMatch(s.t, s.quotationID)); err != nil {
		return err
	}
	if s.last.StatusCode != http.StatusNoContent {
		return fmt.Errorf("send want 204 got %d body=%s", s.last.StatusCode, s.body)
	}
	if err := s.sendRequestWithHeaders(http.MethodPatch, "/quotations/"+strconv.FormatInt(s.quotationID, 10)+"/status",
		quotations.ChangeStatusRequest{Status: "accepted"}, testutil.QuotationIfMatch(s.t, s.quotationID)); err != nil {
		return err
	}
	if s.last.StatusCode != http.StatusNoContent {
		return fmt.Errorf("accept want 204 got %d body=%s", s.last.StatusCode, s.body)
	}

	if err := s.readPOByQuotation(); err != nil {
		return err
	}
	if s.last.StatusCode != http.StatusOK {
		return fmt.Errorf("po fetch want 200 got %d body=%s", s.last.StatusCode, s.body)
	}
	var po purchaseorders.PurchaseOrder
	if err := json.Unmarshal(s.body, &po); err != nil {
		return err
	}
	s.poID = po.ID
	if s.bareAccept {
		return nil
	}
	// The client's PO arrives with its number.
	s.poNumber = "PO-ATDD-" + strconv.FormatInt(po.ID, 10)
	if err := s.editPODetailsDated(s.poNumber, po.PoDate.In(tz.Jakarta()).Format(time.DateOnly)); err != nil {
		return err
	}
	if s.last.StatusCode != http.StatusNoContent {
		return fmt.Errorf("po number want 204 got %d body=%s", s.last.StatusCode, s.body)
	}
	return nil
}

// Accept leaving the PO numberless.
func (s *scenarioState) acceptedQuotationBare() error {
	s.bareAccept = true
	defer func() { s.bareAccept = false }()
	return s.acceptedQuotation()
}

func (s *scenarioState) readPOByQuotation() error {
	return s.sendRequest(http.MethodGet, "/purchase-orders/by-quotation/"+strconv.FormatInt(s.quotationID, 10), nil)
}

func (s *scenarioState) readInvoiceByQuotation() error {
	return s.sendRequest(http.MethodGet, "/invoices/by-quotation/"+strconv.FormatInt(s.quotationID, 10), nil)
}

func (s *scenarioState) listPOItems() error {
	return s.sendRequest(http.MethodGet, "/purchase-orders/"+strconv.FormatInt(s.poID, 10)+"/items", nil)
}

func (s *scenarioState) listPOsByStatus(status string) error {
	return s.sendRequest(http.MethodGet, "/purchase-orders/?status="+status, nil)
}

func (s *scenarioState) statusEquals(want int) error {
	if s.last.StatusCode != want {
		return fmt.Errorf("want %d got %d body=%s", want, s.last.StatusCode, s.body)
	}
	return nil
}

func (s *scenarioState) poDetailStatusEquals(want string) error {
	var po purchaseorders.PurchaseOrder
	if err := json.Unmarshal(s.body, &po); err != nil {
		return err
	}
	if string(po.Status) != want {
		return fmt.Errorf("want %s got %s", want, po.Status)
	}
	return nil
}

// Read PO has no number.
func (s *scenarioState) poNumberMissing() error {
	var po purchaseorders.PurchaseOrder
	if err := json.Unmarshal(s.body, &po); err != nil {
		return err
	}
	if po.PoNumber != nil {
		return fmt.Errorf("want no PO number got %q", *po.PoNumber)
	}
	return nil
}

func (s *scenarioState) poDiscountEquals(want string) error {
	var po purchaseorders.PurchaseOrder
	if err := json.Unmarshal(s.body, &po); err != nil {
		return err
	}
	if !numericEquals(po.DiscountPct, want) {
		return fmt.Errorf("want discount %s got %s", want, po.DiscountPct)
	}
	return nil
}

// PO-05: PO totals match its invoice.
func (s *scenarioState) poTotalsEqualInvoice() error {
	var po purchaseorders.PurchaseOrder
	if err := json.Unmarshal(s.body, &po); err != nil {
		return err
	}
	if err := s.readInvoiceByQuotation(); err != nil {
		return err
	}
	if s.last.StatusCode != http.StatusOK {
		return fmt.Errorf("invoice fetch want 200 got %d body=%s", s.last.StatusCode, s.body)
	}
	var inv invoices.Invoice
	if err := json.Unmarshal(s.body, &inv); err != nil {
		return err
	}
	pairs := []struct {
		name    string
		po      string
		invoice *string
	}{
		{"dpp", po.PoSubtotal, inv.Dpp},
		{"dppNilaiLain", po.PoDppNilaiLain, inv.DppNilaiLain},
		{"ppnAmount", po.PoPpnAmount, inv.PpnAmount},
		{"total", po.PoGrandTotal, inv.Total},
		{"totalDiscount", po.PoTotalDiscount, inv.TotalDiscount},
	}
	for _, p := range pairs {
		if p.invoice == nil {
			return fmt.Errorf("invoice %s is null", p.name)
		}
		if !numericEquals(p.po, *p.invoice) {
			return fmt.Errorf("%s: PO %s invoice %s", p.name, p.po, *p.invoice)
		}
	}
	return nil
}

func (s *scenarioState) poFileNameEquals(want string) error {
	var po purchaseorders.PurchaseOrder
	if err := json.Unmarshal(s.body, &po); err != nil {
		return err
	}
	if po.FileName == nil || *po.FileName != want {
		got := ""
		if po.FileName != nil {
			got = *po.FileName
		}
		return fmt.Errorf("want %s got %s", want, got)
	}
	return nil
}

func (s *scenarioState) poItemsAtLeastProducts(min int) error {
	var rows []purchaseorders.PurchaseOrderItem
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	count := 0
	for _, it := range rows {
		if it.ItemType == "product" {
			count++
		}
	}
	if count < min {
		return fmt.Errorf("want >=%d products got %d", min, count)
	}
	return nil
}

// shippingLineCharges reads the charge.
func (s *scenarioState) shippingLineCharges(want string) error {
	var rows []purchaseorders.PurchaseOrderItem
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	for _, it := range rows {
		if it.ItemType == "shipping" {
			if !numericEquals(it.SellingPrice, want) {
				return fmt.Errorf("shipping charges %s, want %s", it.SellingPrice, want)
			}
			return nil
		}
	}
	return fmt.Errorf("no shipping line in %s", s.body)
}

func (s *scenarioState) poListAtLeast(min int) error {
	var rows []purchaseorders.PurchaseOrder
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	if len(rows) < min {
		return fmt.Errorf("want >=%d rows got %d", min, len(rows))
	}
	return nil
}

func (s *scenarioState) walkPOPath(path string) error {
	if strings.TrimSpace(path) == "" {
		s.last = &http.Response{StatusCode: http.StatusNoContent}
		s.body = nil
		return nil
	}
	for step := range strings.SplitSeq(path, ",") {
		if err := s.transitionPOTo(strings.TrimSpace(step)); err != nil {
			return err
		}
		if s.last.StatusCode != http.StatusNoContent {
			return fmt.Errorf("step %s wanted 204 got %d body=%s", step, s.last.StatusCode, s.body)
		}
	}
	return nil
}

func (s *scenarioState) transitionPOTo(target string) error {
	body := purchaseorders.ChangeStatusRequest{Status: purchaseorders.Status(target)}
	return s.sendRequest(http.MethodPatch, "/purchase-orders/"+strconv.FormatInt(s.poID, 10)+"/status", body)
}

func (s *scenarioState) tryPOTransition(target string) error {
	return s.transitionPOTo(target)
}

func (s *scenarioState) lastTransitionSucceeds() error {
	if s.last.StatusCode != http.StatusNoContent {
		return fmt.Errorf("last not 204: %d body=%s", s.last.StatusCode, s.body)
	}
	return nil
}

// Key shaped like storage.BuildObjectKey output.
func (s *scenarioState) uploadPOFile(name string) error {
	return s.attachFile("po.pdf", 1024, fmt.Sprintf("po/%d/1-%s", s.poID, name))
}

func (s *scenarioState) attachFile(fileName string, size int64, key string) error {
	body := purchaseorders.UpdateFileRequest{FileName: fileName, FileSize: size, ObjectKey: key}
	return s.sendRequest(http.MethodPatch, "/purchase-orders/"+strconv.FormatInt(s.poID, 10)+"/file", body)
}

// {po} is this PO, {other} another.
func (s *scenarioState) attachFileUnderKey(fileName string, size int64, key string) error {
	key = strings.ReplaceAll(key, "{po}", strconv.FormatInt(s.poID, 10))
	if strings.Contains(key, "{other}") {
		otherID, err := s.otherPOID()
		if err != nil {
			return err
		}
		key = strings.ReplaceAll(key, "{other}", strconv.FormatInt(otherID, 10))
	}
	return s.attachFile(fileName, size, key)
}

// otherPOID accepts a second, cleaned quotation.
func (s *scenarioState) otherPOID() (int64, error) {
	poID, quotationID := s.poID, s.quotationID
	defer func() { s.poID, s.quotationID = poID, quotationID }()
	if err := s.acceptedQuotation(); err != nil {
		return 0, err
	}
	if s.poID == poID {
		return 0, fmt.Errorf("second quotation reused PO %d", poID)
	}
	return s.poID, nil
}

func (s *scenarioState) fieldSays(field, want string) error {
	var problem struct {
		Detail string            `json:"detail"`
		Fields map[string]string `json:"fields"`
	}
	if err := json.Unmarshal(s.body, &problem); err != nil {
		return fmt.Errorf("decode problem: %w body=%s", err, s.body)
	}
	if got := problem.Fields[field]; !strings.Contains(got, want) {
		return fmt.Errorf("want %s to mention %q got %q body=%s", field, want, got, s.body)
	}
	if !strings.Contains(problem.Detail, want) {
		return fmt.Errorf("detail %q does not carry the field message", problem.Detail)
	}
	return nil
}

// Lock refusals share one shape.
func (s *scenarioState) poRefusedAsLocked(detail string) error {
	if s.last.StatusCode != http.StatusConflict {
		return fmt.Errorf("want 409 got %d body=%s", s.last.StatusCode, s.body)
	}
	if ct := s.last.Header.Get("Content-Type"); ct != "application/problem+json" {
		return fmt.Errorf("want problem+json got %q", ct)
	}
	var problem struct {
		Status int    `json:"status"`
		Detail string `json:"detail"`
		Code   string `json:"code"`
	}
	if err := json.Unmarshal(s.body, &problem); err != nil {
		return fmt.Errorf("decode problem: %w body=%s", err, s.body)
	}
	if problem.Code != purchaseorders.LockedCode || problem.Status != http.StatusConflict {
		return fmt.Errorf("want code %q status 409, body=%s", purchaseorders.LockedCode, s.body)
	}
	if !strings.Contains(problem.Detail, detail) {
		return fmt.Errorf("detail %q does not mention %q", problem.Detail, detail)
	}
	return nil
}

func (s *scenarioState) poHasNoFile() error {
	var po purchaseorders.PurchaseOrder
	if err := json.Unmarshal(s.body, &po); err != nil {
		return err
	}
	if po.FileURL != nil || po.FileName != nil {
		return fmt.Errorf("want no file got %s", s.body)
	}
	return nil
}

func (s *scenarioState) editPOItems(discountPct, sellingPrice string) error {
	return s.sendPOItems(discountPct, sellingPrice, nil)
}

// editPOItemsChargeNoAddress drops the address.
func (s *scenarioState) editPOItemsChargeNoAddress(cost string) error {
	return s.sendPOItems("0", "100000", func(req *purchaseorders.UpdateItemsRequest) {
		req.ShippingCost = &cost
	})
}

// sendPOItems PUTs one edited line.
func (s *scenarioState) sendPOItems(discountPct, sellingPrice string, edit func(*purchaseorders.UpdateItemsRequest)) error {
	if err := s.sendRequest(http.MethodGet, "/purchase-orders/"+strconv.FormatInt(s.poID, 10), nil); err != nil {
		return err
	}
	var po purchaseorders.PurchaseOrder
	if err := json.Unmarshal(s.body, &po); err != nil {
		return err
	}
	// The gate needs a vendor and harga beli.
	item, vendor, cost := int64(1), testutil.SeedVendorID, "50000"
	body := purchaseorders.UpdateItemsRequest{
		DiscountPct: discountPct,
		Items: []purchaseorders.UpdateItemsLine{{
			ItemName:        "Edited Product",
			OfferedItemID:   &item,
			VendorID:        &vendor,
			CostPrice:       &cost,
			Qty:             "1",
			UnitID:          new(defaultUnit),
			SellingPrice:    sellingPrice,
			ShipDestination: &testShipDestination,
		}},
	}
	if edit != nil {
		edit(&body)
	}
	return s.sendRequestWithHeaders(
		http.MethodPut,
		"/purchase-orders/"+strconv.FormatInt(s.poID, 10)+"/items",
		body,
		map[string]string{"If-Match": strconv.FormatInt(int64(po.RowVersion), 10)},
	)
}

// 422 names the blocking record.
func (s *scenarioState) errorNamesIncompleteClient() error {
	var problem struct {
		Detail string            `json:"detail"`
		Fields map[string]string `json:"fields"`
	}
	if err := json.Unmarshal(s.body, &problem); err != nil {
		return err
	}
	key := "klien:" + strconv.FormatInt(incompleteCompany, 10)
	if _, ok := problem.Fields[key]; !ok {
		return fmt.Errorf("want field %s, got %+v", key, problem.Fields)
	}
	if !strings.Contains(problem.Detail, "belum lengkap") {
		return fmt.Errorf("detail does not explain the gap: %s", problem.Detail)
	}
	return nil
}

func (s *scenarioState) editPODetails(poNumber string) error {
	return s.editPODetailsDated(poNumber, "2026-01-15")
}

// A stale If-Match never overwrites silently.
func (s *scenarioState) editPODetailsStaleVersion() error {
	body := purchaseorders.UpdateDetailsRequest{PoNumber: "PO/STALE", PoDate: "2026-01-15"}
	return s.sendRequestWithHeaders(
		http.MethodPatch,
		"/purchase-orders/"+strconv.FormatInt(s.poID, 10)+"/details",
		body,
		map[string]string{"If-Match": "999"},
	)
}

func (s *scenarioState) editPONotesStaleVersion() error {
	body := purchaseorders.UpdateNotesRequest{Notes: "stale"}
	return s.sendRequestWithHeaders(
		http.MethodPatch,
		"/purchase-orders/"+strconv.FormatInt(s.poID, 10)+"/notes",
		body,
		map[string]string{"If-Match": "999"},
	)
}

// Send the PO's invoice.
func (s *scenarioState) sendInvoice() error {
	if err := s.readInvoiceByQuotation(); err != nil {
		return err
	}
	if s.last.StatusCode != http.StatusOK {
		return fmt.Errorf("invoice fetch want 200 got %d body=%s", s.last.StatusCode, s.body)
	}
	var inv invoices.Invoice
	if err := json.Unmarshal(s.body, &inv); err != nil {
		return err
	}
	return s.sendRequest(
		http.MethodPatch,
		"/invoices/"+strconv.FormatInt(inv.ID, 10)+"/status",
		invoices.ChangeStatusRequest{Status: invoices.StatusSent},
	)
}

func (s *scenarioState) invoiceStatusEquals(want string) error {
	var inv invoices.Invoice
	if err := json.Unmarshal(s.body, &inv); err != nil {
		return err
	}
	if string(inv.Status) != want {
		return fmt.Errorf("want %s got %s", want, inv.Status)
	}
	return nil
}

// Fetch items by invoice id.
func (s *scenarioState) listInvoiceItems() error {
	if err := s.readInvoiceByQuotation(); err != nil {
		return err
	}
	if s.last.StatusCode != http.StatusOK {
		return fmt.Errorf("invoice fetch want 200 got %d body=%s", s.last.StatusCode, s.body)
	}
	var inv invoices.Invoice
	if err := json.Unmarshal(s.body, &inv); err != nil {
		return err
	}
	return s.sendRequest(http.MethodGet, "/invoices/"+strconv.FormatInt(inv.ID, 10)+"/items", nil)
}

// Some product line has price.
func (s *scenarioState) invoiceProductLineUnitPriceEquals(want string) error {
	var rows []invoices.InvoiceItem
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	for _, it := range rows {
		if it.LineType == "product" && numericEquals(it.UnitPrice, want) {
			return nil
		}
	}
	return fmt.Errorf("no product line with unitPrice=%s, got %+v", want, rows)
}

// Compare numeric strings ignoring scale.
func numericEquals(a, b string) bool {
	return trimNumeric(a) == trimNumeric(b)
}

func trimNumeric(v string) string {
	if !strings.Contains(v, ".") {
		return v
	}
	v = strings.TrimRight(v, "0")
	return strings.TrimRight(v, ".")
}

func initScenario(t *testing.T, cleaner *testutil.Cleaner) func(*godog.ScenarioContext) {
	return func(sc *godog.ScenarioContext) {
		state := &scenarioState{t: t, userID: defaultUserID, cleaner: cleaner}
		sc.Before(func(ctx context.Context, _ *godog.Scenario) (context.Context, error) {
			state.last = nil
			state.body = nil
			state.quotationID = 0
			state.poID = 0
			state.dnNumber = ""
			state.gate = nil
			state.sister = nil
			state.version = ""
			state.pair = [2]int64{}
			state.firstInvoice = 0
			return ctx, nil
		})
		sc.After(func(ctx context.Context, _ *godog.Scenario, err error) (context.Context, error) {
			return ctx, state.releaseRoleUsers()
		})
		registerStatusSteps(sc, state)
		registerListDetailsSteps(sc, state)
		registerReadinessSteps(sc, state)
		registerDeliveryNoteSteps(sc, state)
		registerChangeClientSteps(sc, state)
		registerEdgeSteps(sc, state)
		registerMoreEdgeSteps(sc, state)
		registerRaceSteps(sc, state)
		registerCostSteps(sc, state)

		sc.Step(`^an authenticated user with id (\d+)$`, func(id int64) error { return state.authenticatedUser(id) })
		sc.Step(`^the commercial domain is empty$`, state.emptyDomain)
		sc.Step(`^an accepted quotation$`, state.acceptedQuotation)
		sc.Step(`^an accepted quotation for a client with missing data$`, state.acceptedQuotationIncompleteClient)
		sc.Step(`^the error names the incomplete client$`, state.errorNamesIncompleteClient)
		sc.Step(`^the user reads the PO by quotation$`, state.readPOByQuotation)
		sc.Step(`^the user reads the invoice by quotation$`, state.readInvoiceByQuotation)
		sc.Step(`^the user lists PO items$`, state.listPOItems)
		sc.Step(`^the user lists POs filtered by status "([^"]+)"$`, state.listPOsByStatus)
		sc.Step(`^the response status is (\d+)$`, state.statusEquals)
		sc.Step(`^the PO status is "([^"]+)"$`, state.poDetailStatusEquals)
		sc.Step(`^the PO has no number$`, state.poNumberMissing)
		sc.Step(`^a quotation accepted without a client PO number$`, state.acceptedQuotationBare)
		sc.Step(`^the PO file name is "([^"]+)"$`, state.poFileNameEquals)
		sc.Step(`^the PO discount is "([^"]+)"$`, state.poDiscountEquals)
		sc.Step(`^the PO totals equal the invoice totals$`, state.poTotalsEqualInvoice)
		sc.Step(`^the items contain at least (\d+) product line(?:s)?$`, state.poItemsAtLeastProducts)
		sc.Step(`^the PO list contains at least (\d+) row(?:s)?$`, state.poListAtLeast)
		sc.Step(`^the user transitions the PO through "([^"]*)"$`, state.walkPOPath)
		sc.Step(`^every PO transition succeeds$`, state.lastTransitionSucceeds)
		sc.Step(`^the user tries to transition the PO to "([^"]+)"$`, state.tryPOTransition)
		sc.Step(`^the user uploads a PO file named "([^"]+)"$`, state.uploadPOFile)
		sc.Step(`^the user attaches "([^"]*)" of (-?\d+) bytes under the key "([^"]*)"$`, state.attachFileUnderKey)
		sc.Step(`^the field "([^"]+)" says "([^"]+)"$`, state.fieldSays)
		sc.Step(`^the PO is refused as locked with "([^"]+)"$`, state.poRefusedAsLocked)
		sc.Step(`^the PO has no attached file$`, state.poHasNoFile)
		sc.Step(`^the invoice status is "([^"]+)"$`, state.invoiceStatusEquals)
		sc.Step(`^the user edits PO items with discount "([^"]*)" and selling price "([^"]*)"$`, state.editPOItems)
		sc.Step(`^the user edits PO items with a shipping charge of "([^"]+)" and no address$`, state.editPOItemsChargeNoAddress)
		sc.Step(`^the shipping line charges "([^"]+)"$`, state.shippingLineCharges)
		sc.Step(`^the user lists invoice items by quotation$`, state.listInvoiceItems)
		sc.Step(`^the user edits PO details with number "([^"]+)"$`, state.editPODetails)
		sc.Step(`^the user edits PO details with a stale If-Match$`, state.editPODetailsStaleVersion)
		sc.Step(`^the user edits PO notes with a stale If-Match$`, state.editPONotesStaleVersion)
		sc.Step(`^the user sends the invoice$`, state.sendInvoice)
		sc.Step(`^an invoice product line has unit price "([^"]+)"$`, state.invoiceProductLineUnitPriceEquals)
		sc.Step(`^the user downloads the delivery note$`, state.downloadDeliveryNote)
		sc.Step(`^the PO has a delivery note number$`, state.poHasDeliveryNoteNumber)
		sc.Step(`^the PO has no delivery note number$`, state.poHasNoDeliveryNoteNumber)
		sc.Step(`^the delivery note number is unchanged$`, state.deliveryNoteNumberUnchanged)
		sc.Step(`^the user exports the PO list$`, state.exportPOList)
		sc.Step(`^the export lists the stored delivery note number$`, state.exportListsDeliveryNoteNumber)
		sc.Step(`^the export shows the status "([^"]+)"$`, state.exportShowsStatusLabel)
		sc.Step(`^an accepted quotation offering catalog item (\d+) for "([^"]+)"$`, state.acceptedQuotationOffering)
		sc.Step(`^the first PO line is named after catalog item (\d+)$`, state.firstLineNamedAfterItem)
		sc.Step(`^catalog item (\d+) has no IMPA code$`, state.catalogItemHasNoCode)
		sc.Step(`^the first PO line has no item code$`, state.firstLineHasNoCode)
	}
}

func TestPurchaseOrderFeatures(t *testing.T) {
	testutil.RequireDB(t)
	cleaner := testutil.NewCleaner(t)
	suite := godog.TestSuite{
		ScenarioInitializer: initScenario(t, cleaner),
		Options: &godog.Options{
			Format:   "pretty",
			Paths:    []string{"features"},
			TestingT: t,
			Strict:   true,
		},
	}
	if status := suite.Run(); status != 0 {
		t.Fatalf("godog suite failed status=%d", status)
	}
}
