package acceptance_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// The seeded fixture item and its link.
const (
	seedItem       int64 = 9000001
	seedVendorLink int64 = 9000001
	seedUnit       int16 = 19
	seedClient     int64 = 1
)

// figures is the priced fixture.
type figures struct {
	quotationID int64
	quotationNo string
	poID        int64
	doc         map[string]any
}

// asAdmin sends as superadmin, keeping the role.
func (sc *scenario) asAdmin(method, path string, body any, header map[string]string) error {
	keep := sc.token
	defer func() { sc.token = keep }()
	if err := sc.signedInAs("superadmin"); err != nil {
		return err
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	if body == nil {
		raw = nil
	}
	return sc.sendHeaders(method, path, raw, header)
}

func (sc *scenario) mustStatus(want int, what string) error {
	if sc.last.StatusCode != want {
		return fmt.Errorf("%s: want %d got %d body=%s", what, want, sc.last.StatusCode, sc.body)
	}
	return nil
}

// pricedQuotation sells 2 at 100000, cost 40000.
func (sc *scenario) pricedQuotation() error {
	offered, link, cost, ship := seedItem, seedVendorLink, "40000", "Pelabuhan Tanjung Priok, Jakarta Utara"
	create := quotations.CreateRequest{
		ValidityDays:    testutil.Validity(),
		CompanyClientID: seedClient,
		DiscountPct:     "0",
		Items: []quotations.CreateItem{{
			RequestedName: "Figure Probe Product", OfferedItemID: &offered, VendorProductID: &link,
			Qty: "2", UnitID: seedUnit, SellingPrice: "100000", CostPrice: &cost, ShipDestination: &ship,
		}},
	}
	if err := sc.asAdmin(http.MethodPost, "/api/v1/quotations/", create, nil); err != nil {
		return err
	}
	if err := sc.mustStatus(http.StatusCreated, "create quotation"); err != nil {
		return err
	}
	var created struct {
		ID int64 `json:"id"`
	}
	if err := json.Unmarshal(sc.body, &created); err != nil {
		return err
	}
	sc.fig.quotationID = created.ID
	sc.cleaner.Quotation(created.ID)
	qpath := "/api/v1/quotations/" + strconv.FormatInt(created.ID, 10)
	if err := sc.asAdmin(http.MethodPost, qpath+"/send", nil, testutil.QuotationIfMatch(sc.t, created.ID)); err != nil {
		return err
	}
	if err := sc.mustStatus(http.StatusNoContent, "send"); err != nil {
		return err
	}
	if err := sc.asAdmin(http.MethodPatch, qpath+"/status", quotations.ChangeStatusRequest{Status: "accepted"},
		testutil.QuotationIfMatch(sc.t, created.ID)); err != nil {
		return err
	}
	if err := sc.mustStatus(http.StatusNoContent, "accept"); err != nil {
		return err
	}
	if err := sc.asAdmin(http.MethodGet, "/api/v1/purchase-orders/by-quotation/"+strconv.FormatInt(created.ID, 10), nil, nil); err != nil {
		return err
	}
	if err := sc.mustStatus(http.StatusOK, "read PO"); err != nil {
		return err
	}
	var po struct {
		ID          int64  `json:"id"`
		QuotationNo string `json:"quotationNo"`
	}
	if err := json.Unmarshal(sc.body, &po); err != nil {
		return err
	}
	sc.fig.poID = po.ID
	return sc.readQuotationNo()
}

func (sc *scenario) readQuotationNo() error {
	var no string
	err := testutil.Pool(sc.t).QueryRow(sc.t.Context(),
		`SELECT quotation_no FROM quotations WHERE id = $1`, sc.fig.quotationID).Scan(&no)
	sc.fig.quotationNo = no
	return err
}

// readDoc keeps an object body.
func (sc *scenario) readDoc(path string) error {
	if err := sc.send(http.MethodGet, path, nil); err != nil {
		return err
	}
	sc.fig.doc = nil
	if sc.last.StatusCode == http.StatusOK && strings.HasPrefix(strings.TrimSpace(string(sc.body)), "{") {
		return json.Unmarshal(sc.body, &sc.fig.doc)
	}
	return nil
}

func (sc *scenario) readQuotation() error {
	return sc.readDoc("/api/v1/quotations/" + strconv.FormatInt(sc.fig.quotationID, 10))
}

func (sc *scenario) readPO() error {
	return sc.readDoc("/api/v1/purchase-orders/" + strconv.FormatInt(sc.fig.poID, 10))
}

func (sc *scenario) readPOLines() error {
	return sc.readDoc("/api/v1/purchase-orders/" + strconv.FormatInt(sc.fig.poID, 10) + "/items")
}

// findInList keeps the fixture's list row.
func (sc *scenario) findInList() error {
	if err := sc.send(http.MethodGet, "/api/v1/quotations/?q="+url.QueryEscape(sc.fig.quotationNo), nil); err != nil {
		return err
	}
	if err := sc.mustStatus(http.StatusOK, "list"); err != nil {
		return err
	}
	var rows []map[string]any
	if err := json.Unmarshal(sc.body, &rows); err != nil {
		return err
	}
	for _, r := range rows {
		if id, _ := r["id"].(float64); int64(id) == sc.fig.quotationID {
			sc.fig.doc = r
			return nil
		}
	}
	return fmt.Errorf("quotation %d not in the list body=%s", sc.fig.quotationID, sc.body)
}

// keys splits a list, "-" is none.
func keys(list string) []string {
	if list == "-" || list == "" {
		return nil
	}
	return strings.Split(list, ",")
}

func checkKeys(what string, doc map[string]any, omits, keeps string) error {
	for _, k := range keys(omits) {
		if v, ok := doc[k]; ok {
			return fmt.Errorf("%s carries hidden %q = %v", what, k, v)
		}
	}
	for _, k := range keys(keeps) {
		if v, ok := doc[k]; !ok || v == nil || v == "" {
			return fmt.Errorf("%s lacks %q", what, k)
		}
	}
	return nil
}

func (sc *scenario) documentKeys(omits, keeps string) error {
	if sc.fig.doc == nil {
		return fmt.Errorf("no document read body=%s", sc.body)
	}
	return checkKeys("document", sc.fig.doc, omits, keeps)
}

// lines reads items or a root array.
func (sc *scenario) lines() ([]map[string]any, error) {
	var out []map[string]any
	if sc.fig.doc != nil {
		raw, err := json.Marshal(sc.fig.doc["items"])
		if err != nil {
			return nil, err
		}
		err = json.Unmarshal(raw, &out)
		return out, err
	}
	err := json.Unmarshal(sc.body, &out)
	return out, err
}

func (sc *scenario) everyLineKeys(omits, keeps string) error {
	lines, err := sc.lines()
	if err != nil {
		return err
	}
	products := 0
	for i, l := range lines {
		if l["itemType"] != "product" {
			continue
		}
		products++
		if err := checkKeys(fmt.Sprintf("line %d", i+1), l, omits, keeps); err != nil {
			return err
		}
	}
	if products == 0 {
		return fmt.Errorf("no product line body=%s", sc.body)
	}
	return nil
}

func registerFigureSteps(ctx *godog.ScenarioContext, sc *scenario) {
	ctx.Step(`^a priced quotation accepted into a PO$`, sc.pricedQuotation)
	ctx.Step(`^I read the quotation$`, sc.readQuotation)
	ctx.Step(`^I read the PO$`, sc.readPO)
	ctx.Step(`^I read the PO lines$`, sc.readPOLines)
	ctx.Step(`^I find the quotation in the list$`, sc.findInList)
	ctx.Step(`^the document omits "([^"]*)" and keeps "([^"]*)"$`, sc.documentKeys)
	ctx.Step(`^every line omits "([^"]*)" and keeps "([^"]*)"$`, sc.everyLineKeys)
}
