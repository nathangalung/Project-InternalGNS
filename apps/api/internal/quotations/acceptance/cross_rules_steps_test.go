package acceptance_test

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"strings"

	"github.com/cucumber/godog"
	"github.com/xuri/excelize/v2"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

func (s *scenarioState) freeHeaderOf(role string) error {
	return s.sendRequest(http.MethodDelete, idPath(s.lastID, "/locks/header"), nil)
}

func (s *scenarioState) freeOwnLine(role string, n int) error {
	l, err := s.productLine(n)
	if err != nil {
		return err
	}
	return s.callAs(role, http.MethodDelete, idPath(s.lastID, fmt.Sprintf("/locks/line:%d", l.ID)), nil)
}

func (s *scenarioState) historyMoves(n int, to string) error {
	d, err := s.readByID(s.lastID)
	if err != nil {
		return err
	}
	got := 0
	for _, h := range d.History {
		if string(h.ToStatus) == to && (h.FromStatus == nil || *h.FromStatus != h.ToStatus) {
			got++
		}
	}
	if got != n {
		return fmt.Errorf("history moves to %s %d times, want %d: %+v", to, got, n, d.History)
	}
	return nil
}

// retiredUnitOnSent files legacy OTH.
func (s *scenarioState) retiredUnitOnSent() error {
	if err := s.seedDraft(); err != nil {
		return err
	}
	if err := s.walkPath("sent"); err != nil {
		return err
	}
	_, err := testutil.Pool(s.t).Exec(context.Background(), `
		UPDATE quotation_items SET unit_id = (SELECT id FROM units WHERE code = 'OTH')
		WHERE quotation_id = $1 AND item_type = 'product'`, s.lastID)
	return err
}

func (s *scenarioState) lineHasNoUnit(n int) error {
	l, err := s.productLine(n)
	if err != nil {
		return err
	}
	if l.UnitID != nil {
		return fmt.Errorf("line %d keeps unit %d", n, *l.UnitID)
	}
	return nil
}

func (s *scenarioState) originalKeepsOTH() error {
	lines, err := s.productLines(s.origID)
	if err != nil {
		return err
	}
	var oth int16
	if err := testutil.Pool(s.t).QueryRow(context.Background(),
		`SELECT id FROM units WHERE code = 'OTH'`).Scan(&oth); err != nil {
		return err
	}
	if lines[0].UnitID == nil || *lines[0].UnitID != oth {
		return fmt.Errorf("original line unit %v, want OTH %d", lines[0].UnitID, oth)
	}
	return nil
}

func (s *scenarioState) sentOnlyNoOffer() error {
	if err := s.created(s.pricedCreate("-")); err != nil {
		return err
	}
	if err := s.sendAction(); err != nil {
		return err
	}
	return s.statusEquals(http.StatusNoContent)
}

func (s *scenarioState) saveHeaderSteps(spec string) error {
	return s.sendRequest(http.MethodPut, idPath(s.lastID, "/header"), quotations.HeaderRequest{
		DiscountPct: "0", DiscountSteps: parseSteps(spec), ValidityDays: testutil.Validity(),
	})
}

func (s *scenarioState) saveHeaderAs(role string) error {
	return s.callAs(role, http.MethodPut, idPath(s.lastID, "/header"), quotations.HeaderRequest{
		DiscountPct: "50", DiscountSteps: []validate.DiscountStep{{Kind: validate.DiscountNominal, Value: "1"}},
		ValidityDays: testutil.Validity(),
	})
}

func (s *scenarioState) addZeroQty() error {
	return s.sendRequest(http.MethodPost, idPath(s.lastID, "/lines"), quotations.AddLinesRequest{
		Items: []quotations.CreateItem{offeredLine("ITEM NOL", "0", "10000")},
	})
}

func (s *scenarioState) addOneLine() error {
	return s.sendRequest(http.MethodPost, idPath(s.lastID, "/lines"), quotations.AddLinesRequest{
		Items: []quotations.CreateItem{offeredLine("ITEM BARU", "1", "10000")},
	})
}

func (s *scenarioState) contactChangeAs(role string) error {
	id, err := s.addContact(defaultCompany, "Kontak Peran "+role)
	if err != nil {
		return err
	}
	return s.callAs(role, http.MethodPatch, idPath(s.lastID, "/contact"), quotations.ChangeContactRequest{ContactID: id})
}

func (s *scenarioState) saveOtherLine(n int) error {
	mine := s.lastID
	if err := s.created(s.buildCreate("0", 1)); err != nil {
		return err
	}
	l, err := s.productLine(1)
	s.lastID = mine
	if err != nil {
		return err
	}
	return s.sendRequest(http.MethodPut, s.linePath(l.ID, ""), offeredLine("ITEM", "1", "10000"))
}

func (s *scenarioState) saveShippingAsLine() error {
	l, err := s.shippingLine()
	if err != nil {
		return err
	}
	return s.sendRequest(http.MethodPut, s.linePath(l.ID, ""), offeredLine("ITEM", "1", "10000"))
}

func (s *scenarioState) noClaims() error {
	d, err := s.readByID(s.lastID)
	if err != nil {
		return err
	}
	if len(d.Locks) != 0 {
		return fmt.Errorf("claims left after send: %+v", d.Locks)
	}
	var n int
	if err := testutil.Pool(s.t).QueryRow(context.Background(),
		`SELECT count(*) FROM quotation_edit_locks WHERE quotation_id = $1`, s.lastID).Scan(&n); err != nil {
		return err
	}
	if n != 0 {
		return fmt.Errorf("%d claim rows left after send", n)
	}
	return nil
}

func registerCrossRulesSteps(sc *godog.ScenarioContext, s *scenarioState) {
	sc.Step(`^the user frees the "([^"]+)" user's claim on the header$`, s.freeHeaderOf)
	sc.Step(`^a "([^"]+)" user frees its claim on product line (\d+)$`, s.freeOwnLine)
	sc.Step(`^the quotation history holds (\d+) moves? to "([^"]+)"$`, s.historyMoves)
	sc.Step(`^a sent quotation whose line carries the retired unit OTH$`, s.retiredUnitOnSent)
	sc.Step(`^product line (\d+) has no unit$`, s.lineHasNoUnit)
	sc.Step(`^the original quotation's line still carries OTH$`, s.originalKeepsOTH)
	sc.Step(`^a sent quotation offering only a Tidak Ditawarkan line$`, s.sentOnlyNoOffer)
	sc.Step(`^the user saves the header with discount steps "([^"]+)"$`, s.saveHeaderSteps)
	sc.Step(`^a "([^"]+)" user saves the header with another discount$`, s.saveHeaderAs)
	sc.Step(`^the user adds a line with quantity 0$`, s.addZeroQty)
	sc.Step(`^the user adds a line$`, s.addOneLine)
	sc.Step(`^a "([^"]+)" user changes the contact to another contact of the same client$`, s.contactChangeAs)
	sc.Step(`^the user saves the line of another draft through this quotation$`, func() error { return s.saveOtherLine(1) })
	sc.Step(`^the user saves the shipping line as a product line$`, s.saveShippingAsLine)
	sc.Step(`^the quotation lists no claims$`, s.noClaims)
	sc.Step(`^the user saves the whole draft priced "([^"]+)" with discount steps "([^"]+)"$`, s.putPriced)
	sc.Step(`^the user saves the whole draft resending the shipping$`, s.putKeepingShipping)
	sc.Step(`^the user saves the header resending the shipping$`, s.headerKeepingShipping)
	sc.Step(`^the quotation export row reads "([^"]+)"$`, s.exportRowReads)
	sc.Step(`^the quotation was sent on "([^"]+)" WIB$`, s.backdateSend)
	sc.Step(`^the user notes the base quotation$`, s.noteBase)
	sc.Step(`^the base quotation status is "([^"]+)"$`, s.baseStatus)
	sc.Step(`^the quotation has (\d+) purchase orders?$`, s.poCount)
	sc.Step(`^the user moves the original quotation to "([^"]+)" giving a reason$`, s.moveOriginal)
	sc.Step(`^the user creates a quotation with discount percent "([^"]+)"$`, s.createWithPct)
}

// exportRowReads checks columns E-K.
func (s *scenarioState) exportRowReads(want string) error {
	d, err := s.readByID(s.lastID)
	if err != nil {
		return err
	}
	if err := s.sendRequest(http.MethodGet, "/quotations/export.xlsx", nil); err != nil {
		return err
	}
	if err := s.statusEquals(http.StatusOK); err != nil {
		return err
	}
	f, err := excelize.OpenReader(bytes.NewReader(s.body))
	if err != nil {
		return err
	}
	defer f.Close()
	rows, err := f.GetRows(f.GetSheetName(0))
	if err != nil {
		return err
	}
	exp := strings.Split(want, "|")
	for _, r := range rows {
		if len(r) == 0 || r[0] != d.QuotationNo {
			continue
		}
		if len(r) < 4+len(exp) {
			return fmt.Errorf("export row %v too short", r)
		}
		for i, e := range exp {
			got := r[4+i]
			if got != e && !sameMoney(strings.ReplaceAll(got, ",", ""), e) {
				return fmt.Errorf("export column %d reads %q, want %q in %v", 5+i, got, e, r)
			}
		}
		return nil
	}
	return fmt.Errorf("export has no row for %s", d.QuotationNo)
}

func (s *scenarioState) createWithPct(pct string) error {
	return s.sendRequest(http.MethodPost, "/quotations/", s.buildCreate(pct, 1))
}

// putPriced is a full save.
func (s *scenarioState) putPriced(prices, spec string) error {
	req := s.pricedCreate(prices)
	body := quotations.UpdateRequest{ValidityDays: testutil.Validity(), DiscountPct: "0", Items: req.Items}
	if spec != "none" {
		body.DiscountSteps = parseSteps(spec)
	}
	return s.sendRequestWith(http.MethodPut, idPath(s.lastID, ""), body, testutil.QuotationIfMatch(s.t, s.lastID))
}

// putKeepingShipping omits PPN keys.
func (s *scenarioState) putKeepingShipping() error {
	cost, addr := "50000", "Tanjung Priok"
	return s.sendRequestWith(http.MethodPut, idPath(s.lastID, ""), quotations.UpdateRequest{
		ValidityDays: testutil.Validity(), DiscountPct: "0", ShippingCost: &cost, ShippingAddress: &addr,
		Items: []quotations.CreateItem{offeredLine("ITEM 1", "1", "10000")},
	}, testutil.QuotationIfMatch(s.t, s.lastID))
}

// headerKeepingShipping omits PPN keys.
func (s *scenarioState) headerKeepingShipping() error {
	cost, addr := "50000", "Tanjung Priok"
	return s.sendRequest(http.MethodPut, idPath(s.lastID, "/header"), quotations.HeaderRequest{
		DiscountPct: "0", ValidityDays: testutil.Validity(), ShippingCost: &cost, ShippingAddress: &addr,
	})
}

// backdateSend redates the send.
func (s *scenarioState) backdateSend(at string) error {
	tag, err := testutil.Pool(s.t).Exec(context.Background(), `
		UPDATE quotation_status_history SET changed_at = ($2::timestamp AT TIME ZONE 'Asia/Jakarta')
		WHERE quotation_id = $1 AND from_status = 'draft' AND to_status = 'sent'`, s.lastID, at)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return fmt.Errorf("backdated %d send rows, want 1", tag.RowsAffected())
	}
	return nil
}

func (s *scenarioState) noteBase() error {
	s.hunt.base = s.lastID
	return nil
}

func (s *scenarioState) baseStatus(want string) error {
	d, err := s.readByID(s.hunt.base)
	if err != nil {
		return err
	}
	if string(d.Status) != want {
		return fmt.Errorf("base status %s, want %s", d.Status, want)
	}
	return nil
}

func (s *scenarioState) poCount(n int) error {
	var got int
	if err := testutil.Pool(s.t).QueryRow(context.Background(),
		`SELECT count(*) FROM purchase_orders WHERE quotation_id = $1`, s.lastID).Scan(&got); err != nil {
		return err
	}
	if got != n {
		return fmt.Errorf("%d purchase orders, want %d", got, n)
	}
	return nil
}

func (s *scenarioState) moveOriginal(target string) error {
	reason := testReason
	return s.sendRequestWith(http.MethodPatch, idPath(s.origID, "/status"),
		quotations.ChangeStatusRequest{Status: quotations.Status(target), Note: &reason},
		testutil.QuotationIfMatch(s.t, s.origID))
}
