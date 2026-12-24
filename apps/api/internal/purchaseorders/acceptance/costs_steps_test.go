package acceptance_test

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/cucumber/godog"
	"github.com/jackc/pgx/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// costLines reads PO lines.
func (s *scenarioState) costLines() ([]purchaseorders.UpdateItemsLine, error) {
	rows, err := testutil.Pool(s.t).Query(context.Background(), `
		SELECT id, offered_item_id, item_name, qty::text, unit_id, selling_price::text,
		       cost_price::text, vendor_product_id, ship_destination
		FROM purchase_order_items
		WHERE po_id = $1 AND item_type = 'product' ORDER BY line_number`, s.poID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (purchaseorders.UpdateItemsLine, error) {
		var l purchaseorders.UpdateItemsLine
		l.ID = new(int64)
		err := row.Scan(l.ID, &l.OfferedItemID, &l.ItemName, &l.Qty, &l.UnitID, &l.SellingPrice,
			&l.CostPrice, &l.VendorProductID, &l.ShipDestination)
		return l, err
	})
}

// costLine finds by name.
func (s *scenarioState) costLine(name string) (purchaseorders.UpdateItemsLine, error) {
	lines, err := s.costLines()
	if err != nil {
		return purchaseorders.UpdateItemsLine{}, err
	}
	for _, l := range lines {
		if l.ItemName == name {
			return l, nil
		}
	}
	return purchaseorders.UpdateItemsLine{}, fmt.Errorf("no PO line %q", name)
}

func (s *scenarioState) acceptedPOWithLines(a string, qa int, b string, qb int) error {
	line := func(name string, qty int) quotations.CreateItem {
		return quotations.CreateItem{RequestedName: name, Qty: strconv.Itoa(qty), UnitID: defaultUnit,
			SellingPrice: "15000", ShipDestination: &testShipDestination}
	}
	return s.acceptedQuotationFrom(quotations.CreateRequest{
		ValidityDays: testutil.Validity(), CompanyClientID: defaultCompany, DiscountPct: "0",
		Items: []quotations.CreateItem{line(a, qa), line(b, qb)},
	})
}

func (s *scenarioState) purchaseFor(status string) func(int, string) error {
	return func(qty int, name string) error {
		l, err := s.costLine(name)
		if err != nil {
			return err
		}
		q := strconv.Itoa(qty)
		testutil.RecordPurchase(s.t, context.Background(), testutil.Pool(s.t), status, []testutil.PurchaseLine{
			{ItemID: *l.OfferedItemID, Qty: q, Price: "9000", PoItemID: *l.ID, PoQty: q},
		})
		return nil
	}
}

func (s *scenarioState) takenFor(qty int, name string) error {
	l, err := s.costLine(name)
	if err != nil {
		return err
	}
	ctx, pool := context.Background(), testutil.Pool(s.t)
	if _, err := pool.Exec(ctx, `SELECT fn_stock_opening($1, $2, 50, 8000, NULL, 1)`, *l.OfferedItemID, *l.UnitID); err != nil {
		return err
	}
	_, err = pool.Exec(ctx, `SELECT fn_stock_take($1, $2::numeric, 1)`, *l.ID, qty)
	return err
}

// sendLines PUTs with version.
func (s *scenarioState) sendLines(lines []purchaseorders.UpdateItemsLine) error {
	version, err := s.currentVersion()
	if err != nil {
		return err
	}
	return s.sendRequestWithHeaders(http.MethodPut, s.poPath("/items"),
		purchaseorders.UpdateItemsRequest{DiscountPct: "0", Items: lines}, map[string]string{"If-Match": version})
}

func (s *scenarioState) sendLinesInOrder(names string) error {
	var lines []purchaseorders.UpdateItemsLine
	for name := range strings.SplitSeq(names, ",") {
		l, err := s.costLine(strings.TrimSpace(name))
		if err != nil {
			return err
		}
		lines = append(lines, l)
	}
	return s.sendLines(lines)
}

// editLines changes one named line.
func (s *scenarioState) editLines(name string, edit func(*purchaseorders.UpdateItemsLine, []purchaseorders.UpdateItemsLine)) error {
	lines, err := s.costLines()
	if err != nil {
		return err
	}
	for i := range lines {
		if lines[i].ItemName == name {
			edit(&lines[i], lines)
		}
	}
	return s.sendLines(lines)
}

func (s *scenarioState) changeProductTo(name, other string) error {
	return s.editLines(name, func(l *purchaseorders.UpdateItemsLine, all []purchaseorders.UpdateItemsLine) {
		for _, o := range all {
			if o.ItemName == other {
				l.OfferedItemID, l.VendorProductID = o.OfferedItemID, o.VendorProductID
			}
		}
	})
}

func (s *scenarioState) setQty(name string, qty int) error {
	return s.editLines(name, func(l *purchaseorders.UpdateItemsLine, _ []purchaseorders.UpdateItemsLine) {
		l.Qty = strconv.Itoa(qty)
	})
}

func (s *scenarioState) lineCovered(name string, want int) error {
	l, err := s.costLine(name)
	if err != nil {
		return err
	}
	var got string
	if err := testutil.Pool(s.t).QueryRow(context.Background(), `SELECT trim_scale(received_qty + taken_qty)::text
		FROM fn_po_line_coverage($1) WHERE line_id = $2`, s.poID, *l.ID).Scan(&got); err != nil {
		return err
	}
	if got != strconv.Itoa(want) {
		return fmt.Errorf("%s covered %s, want %d", name, got, want)
	}
	return nil
}

func (s *scenarioState) poLineCount(want int) error {
	lines, err := s.costLines()
	if err != nil {
		return err
	}
	if len(lines) != want {
		return fmt.Errorf("PO has %d lines, want %d", len(lines), want)
	}
	return nil
}

func registerCostSteps(sc *godog.ScenarioContext, s *scenarioState) {
	sc.Step(`^an accepted PO with lines "([^"]+)" of (\d+) and "([^"]+)" of (\d+)$`, s.acceptedPOWithLines)
	sc.Step(`^a received purchase of (\d+) for "([^"]+)"$`, s.purchaseFor("received"))
	sc.Step(`^an ordered purchase of (\d+) for "([^"]+)"$`, s.purchaseFor("ordered"))
	sc.Step(`^(\d+) taken from stock for "([^"]+)"$`, s.takenFor)
	sc.Step(`^the user sends the PO lines in the order "([^"]+)"$`, s.sendLinesInOrder)
	sc.Step(`^the user changes the product of "([^"]+)" to that of "([^"]+)"$`, s.changeProductTo)
	sc.Step(`^the user sets the qty of "([^"]+)" to (\d+)$`, s.setQty)
	sc.Step(`^"([^"]+)" is covered (\d+)$`, s.lineCovered)
	sc.Step(`^the PO still has (\d+) lines$`, s.poLineCount)
}
