package acceptance_test

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// huntState holds edge scenario fixtures.
type huntState struct {
	version int32
	item    int64
	link    int64
	number  string
	claim   quotations.LockResponse
	base    int64
}

func boolRef(b bool) *bool { return &b }

// created posts and tracks drafts.
func (s *scenarioState) created(req quotations.CreateRequest) error {
	if err := s.sendRequest(http.MethodPost, "/quotations/", req); err != nil {
		return err
	}
	if s.last.StatusCode != http.StatusCreated {
		return fmt.Errorf("create want 201 got %d body=%s", s.last.StatusCode, s.body)
	}
	if err := s.responseHasID(); err != nil {
		return err
	}
	s.clean.Quotation(s.lastID)
	return nil
}

// productLines lists product lines.
func (s *scenarioState) productLines(id int64) ([]quotations.QuotationItem, error) {
	d, err := s.readByID(id)
	if err != nil {
		return nil, err
	}
	var out []quotations.QuotationItem
	for _, it := range d.Items {
		if it.ItemType == "product" {
			out = append(out, it)
		}
	}
	return out, nil
}

// productLine is line n.
func (s *scenarioState) productLine(n int) (quotations.QuotationItem, error) {
	lines, err := s.productLines(s.lastID)
	if err != nil {
		return quotations.QuotationItem{}, err
	}
	if n < 1 || n > len(lines) {
		return quotations.QuotationItem{}, fmt.Errorf("quotation %d has %d product lines, no line %d", s.lastID, len(lines), n)
	}
	return lines[n-1], nil
}

func (s *scenarioState) shippingLine() (quotations.QuotationItem, error) {
	d, err := s.readByID(s.lastID)
	if err != nil {
		return quotations.QuotationItem{}, err
	}
	for _, it := range d.Items {
		if it.ItemType == "shipping" {
			return it, nil
		}
	}
	return quotations.QuotationItem{}, fmt.Errorf("quotation %d has no shipping line", s.lastID)
}

func (s *scenarioState) linePath(lineID int64, suffix string) string {
	return idPath(s.lastID, "/lines/"+strconv.FormatInt(lineID, 10)+suffix)
}

// draftWithChecks sets each flag.
func (s *scenarioState) draftWithChecks(flags ...bool) error {
	req := s.buildCreate("0", len(flags))
	for i, f := range flags {
		req.Items[i].IsChecked = boolRef(f)
	}
	return s.created(req)
}

func (s *scenarioState) draftCheckedUncheckedNoOffer() error {
	req := s.buildCreate("0", 2)
	req.Items[1].IsChecked = boolRef(false)
	req.Items = append(req.Items, quotations.CreateItem{
		RequestedName: "ITEM 3", Qty: "1", UnitID: defaultUnit, SellingPrice: "0",
		IsAvailable: boolRef(false), IsChecked: boolRef(false),
	})
	return s.created(req)
}

func (s *scenarioState) draftSecondUnpricedUnchecked() error {
	req := s.buildCreate("0", 2)
	req.Items[1].SellingPrice = "0"
	req.Items[1].IsChecked = boolRef(false)
	return s.created(req)
}

func (s *scenarioState) draftWithShipping() error {
	cost, addr, days := "50000", "Tanjung Priok", 3
	req := s.buildCreate("0", 1)
	req.ShippingCost, req.ShippingAddress, req.ShippingDays = &cost, &addr, &days
	return s.created(req)
}

// checkAs toggles as a role.
func (s *scenarioState) checkAs(role, move string, n int) error {
	l, err := s.productLine(n)
	if err != nil {
		return err
	}
	body := quotations.LineCheckRequest{IsChecked: move == "checks"}
	if role == "" {
		return s.sendRequest(http.MethodPatch, s.linePath(l.ID, "/check"), body)
	}
	return s.callAs(role, http.MethodPatch, s.linePath(l.ID, "/check"), body)
}

func (s *scenarioState) lineIs(n int, state string) error {
	l, err := s.productLine(n)
	if err != nil {
		return err
	}
	if l.IsChecked != (state == "checked") {
		return fmt.Errorf("product line %d isChecked %v, want %s", n, l.IsChecked, state)
	}
	return nil
}

func (s *scenarioState) uncheckShipping() error {
	l, err := s.shippingLine()
	if err != nil {
		return err
	}
	return s.sendRequest(http.MethodPatch, s.linePath(l.ID, "/check"), quotations.LineCheckRequest{IsChecked: false})
}

func (s *scenarioState) shippingChecked() error {
	l, err := s.shippingLine()
	if err != nil {
		return err
	}
	if !l.IsChecked {
		return fmt.Errorf("shipping line unchecked")
	}
	return nil
}

// uncheckForeignLine uses another draft's line.
func (s *scenarioState) uncheckForeignLine() error {
	mine := s.lastID
	if err := s.created(s.buildCreate("0", 1)); err != nil {
		return err
	}
	s.otherID = s.lastID
	l, err := s.productLine(1)
	s.lastID = mine
	if err != nil {
		return err
	}
	return s.sendRequest(http.MethodPatch, s.linePath(l.ID, "/check"), quotations.LineCheckRequest{IsChecked: false})
}

func (s *scenarioState) foreignLineChecked() error {
	lines, err := s.productLines(s.otherID)
	if err != nil {
		return err
	}
	if !lines[0].IsChecked {
		return fmt.Errorf("the other draft's line was unchecked through this quotation")
	}
	return nil
}

// claimAs claims as role.
func (s *scenarioState) claimAs(role, part string) error {
	if part != "header" {
		n, _ := strconv.Atoi(strings.TrimPrefix(part, "product line "))
		l, err := s.productLine(n)
		if err != nil {
			return err
		}
		part = "line:" + strconv.FormatInt(l.ID, 10)
	}
	body := quotations.LockRequest{Part: part}
	if role == "" {
		if err := s.sendRequest(http.MethodPost, idPath(s.lastID, "/locks"), body); err != nil {
			return err
		}
	} else if err := s.callAs(role, http.MethodPost, idPath(s.lastID, "/locks"), body); err != nil {
		return err
	}
	return s.statusEquals(http.StatusOK)
}

// claimRunsOut expires user claims.
func (s *scenarioState) claimRunsOut(role string) error {
	uid := s.userID
	if role != "" {
		var err error
		if uid, err = s.userFor(role); err != nil {
			return err
		}
	}
	_, err := testutil.Pool(s.t).Exec(context.Background(), `
		UPDATE quotation_edit_locks SET expires_at = NOW() - interval '1 second'
		WHERE quotation_id = $1 AND user_id = $2`, s.lastID, uid)
	return err
}

func (s *scenarioState) problemCode(want string) error {
	p, err := s.problem()
	if err != nil {
		return err
	}
	if p.Code != want {
		return fmt.Errorf("problem code %q, want %q in %s", p.Code, want, s.body)
	}
	return nil
}

func (s *scenarioState) detailLacks(text string) error {
	p, err := s.problem()
	if err != nil {
		return err
	}
	if strings.Contains(p.Detail, text) {
		return fmt.Errorf("detail %q mentions %q", p.Detail, text)
	}
	return nil
}

func (s *scenarioState) noteVersion() error {
	d, err := s.readByID(s.lastID)
	if err != nil {
		return err
	}
	s.hunt.version = d.RowVersion
	return nil
}

func (s *scenarioState) sendAtNotedVersion() error {
	return s.sendRequestWith(http.MethodPost, idPath(s.lastID, "/send"), nil,
		map[string]string{"If-Match": strconv.FormatInt(int64(s.hunt.version), 10)})
}

// addLinesAs adds two lines.
func (s *scenarioState) addLinesAs(role string) error {
	body := quotations.AddLinesRequest{Items: []quotations.CreateItem{
		offeredLine("ITEM BARU", "1", "10000"),
		offeredLine("ITEM IMPOR", "1", "10000"),
	}}
	body.Items[1].IsChecked = boolRef(false)
	return s.callAs(role, http.MethodPost, idPath(s.lastID, "/lines"), body)
}

// saveLine sends one line save.
func (s *scenarioState) saveLine(role string, n int, item quotations.CreateItem) error {
	l, err := s.productLine(n)
	if err != nil {
		return err
	}
	if role == "" {
		return s.sendRequest(http.MethodPut, s.linePath(l.ID, ""), item)
	}
	return s.callAs(role, http.MethodPut, s.linePath(l.ID, ""), item)
}

func (s *scenarioState) saveLineCheck(n int, how string) error {
	item := offeredLine("ITEM 1", "1", "10000")
	if how == "marked checked" {
		item.IsChecked = boolRef(true)
	}
	return s.saveLine("", n, item)
}

// putDraft is the full save.
func (s *scenarioState) putDraft(items []quotations.CreateItem) error {
	return s.sendRequestWith(http.MethodPut, idPath(s.lastID, ""), quotations.UpdateRequest{
		ValidityDays: testutil.Validity(), DiscountPct: "0", Items: items,
	}, testutil.QuotationIfMatch(s.t, s.lastID))
}

func (s *scenarioState) putMixedChecks() error {
	items := []quotations.CreateItem{offeredLine("ITEM 1", "1", "10000"), offeredLine("ITEM 2", "1", "10000")}
	items[0].IsChecked = boolRef(false)
	return s.putDraft(items)
}

func (s *scenarioState) markLineNoOffer(n int) error {
	l, err := s.productLine(n)
	if err != nil {
		return err
	}
	return s.sendRequest(http.MethodPatch, s.linePath(l.ID, "/offer"), quotations.LineOfferRequest{IsAvailable: false})
}

func (s *scenarioState) workOnNewRevision() error {
	s.lastID = s.newID
	return nil
}

func (s *scenarioState) everyLineChecked() error {
	lines, err := s.productLines(s.lastID)
	if err != nil {
		return err
	}
	for _, l := range lines {
		if !l.IsChecked {
			return fmt.Errorf("line %d unchecked", l.LineNumber)
		}
	}
	return nil
}

func registerLineCheckSteps(sc *godog.ScenarioContext, s *scenarioState) {
	sc.Step(`^a draft with a checked line, an unchecked line and an unchecked Tidak Ditawarkan line$`, s.draftCheckedUncheckedNoOffer)
	sc.Step(`^a draft with one unchecked line$`, func() error { return s.draftWithChecks(false) })
	sc.Step(`^a draft with two unchecked lines$`, func() error { return s.draftWithChecks(false, false) })
	sc.Step(`^a draft whose second line is unpriced and unchecked$`, s.draftSecondUnpricedUnchecked)
	sc.Step(`^a draft quotation with shipping$`, s.draftWithShipping)
	sc.Step(`^the user (checks|unchecks) product line (\d+)$`, func(move string, n int) error { return s.checkAs("", move, n) })
	sc.Step(`^a "([^"]+)" user (checks|unchecks) product line (\d+)$`, s.checkAs)
	sc.Step(`^product line (\d+) is (checked|unchecked)$`, s.lineIs)
	sc.Step(`^the user unchecks the shipping line$`, s.uncheckShipping)
	sc.Step(`^the shipping line is checked$`, s.shippingChecked)
	sc.Step(`^the user unchecks the line of another draft through this quotation$`, s.uncheckForeignLine)
	sc.Step(`^the other draft's line is still checked$`, s.foreignLineChecked)
	sc.Step(`^a "([^"]+)" user claims (the header|product line \d+)$`, func(role, part string) error {
		return s.claimAs(role, strings.TrimPrefix(part, "the "))
	})
	sc.Step(`^the user claims product line (\d+)$`, func(n int) error { return s.claimAs("", fmt.Sprintf("product line %d", n)) })
	sc.Step(`^the "([^"]+)" user's claim runs out$`, s.claimRunsOut)
	sc.Step(`^the user's own claim runs out$`, func() error { return s.claimRunsOut("") })
	sc.Step(`^the problem code is "([^"]+)"$`, s.problemCode)
	sc.Step(`^the problem detail does not mention "([^"]+)"$`, s.detailLacks)
	sc.Step(`^the user notes the quotation version$`, s.noteVersion)
	sc.Step(`^the user sends the quotation at the noted version$`, s.sendAtNotedVersion)
	sc.Step(`^a "([^"]+)" user adds a line without a check and a line marked unchecked$`, s.addLinesAs)
	sc.Step(`^the user saves product line (\d+) (without a check|marked checked)$`, s.saveLineCheck)
	sc.Step(`^the user saves the whole draft with a line marked unchecked and a line without a check$`, s.putMixedChecks)
	sc.Step(`^the user marks product line (\d+) Tidak Ditawarkan$`, s.markLineNoOffer)
	sc.Step(`^the user works on the new revision$`, s.workOnNewRevision)
	sc.Step(`^every product line is checked$`, s.everyLineChecked)
}
