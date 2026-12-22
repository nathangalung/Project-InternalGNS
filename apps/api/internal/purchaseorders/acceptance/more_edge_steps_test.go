package acceptance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

func (s *scenarioState) unitID(code string) (int16, error) {
	var id int16
	err := testutil.Pool(s.t).QueryRow(context.Background(), `SELECT id FROM units WHERE code = $1`, code).Scan(&id)
	return id, err
}

// resendLineField edits product line 1.
func (s *scenarioState) resendLineField(field, value string) error {
	var unit int16
	if field == "unit" {
		id, err := s.unitID(value)
		if err != nil {
			return err
		}
		unit = id
	}
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) {
		it := &req.Items[0]
		switch field {
		case "name":
			it.ItemName = value
		case "qty":
			it.Qty = value
		case "selling price":
			it.SellingPrice = value
		case "item code":
			it.ItemCode = &value
		case "product link":
			it.ProductURL = &value
		case "unit":
			it.UnitID = &unit
		}
	})
}

func (s *scenarioState) resendNoLines() error {
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) { req.Items = []purchaseorders.UpdateItemsLine{} })
}

func (s *scenarioState) resendVendorWithoutProduct() error {
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) { req.Items[0].OfferedItemID = nil })
}

// Another quotation's own line.
func (s *scenarioState) resendForeignQuotationLine() error {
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
	foreign := rows[0].QuotationItemID
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) { req.Items[0].QuotationItemID = foreign })
}

// A link of seed item 2.
func (s *scenarioState) resendForeignProductLink() error {
	var link int64
	if err := testutil.Pool(s.t).QueryRow(context.Background(), `
		INSERT INTO vendor_products (vendor_id, item_id, cost_price, created_by, updated_by)
		VALUES ($1, 2, 1000, 1, 1)
		ON CONFLICT (vendor_id, item_id) DO UPDATE SET is_active = TRUE
		RETURNING id`, testutil.SeedVendorID).Scan(&link); err != nil {
		return err
	}
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) { req.Items[0].VendorProductID = &link })
}

func (s *scenarioState) lineItemCode(n int, want string) error {
	line, err := s.productLine(n)
	if err != nil {
		return err
	}
	if optText(line.ItemCode) != want {
		return fmt.Errorf("line %d code %s, want %s", n, optText(line.ItemCode), want)
	}
	return nil
}

func (s *scenarioState) lineUnit(n int, want string) error {
	line, err := s.productLine(n)
	if err != nil {
		return err
	}
	if optText(line.UnitCode) != want {
		return fmt.Errorf("line %d unit %s, want %s", n, optText(line.UnitCode), want)
	}
	return nil
}

func (s *scenarioState) lineStoresUnit(n int, code string) error {
	line, err := s.productLine(n)
	if err != nil {
		return err
	}
	return s.execFixture(`UPDATE purchase_order_items SET unit_id = (SELECT id FROM units WHERE code = $2) WHERE id = $1`,
		line.ID, code)
}

func (s *scenarioState) lineVendorDeactivated() error {
	return s.execFixture(`UPDATE vendors SET is_active = FALSE WHERE id = $1`, s.gate.vendorID)
}

func (s *scenarioState) resendPickingInactiveVendor() error {
	vendor := s.gate.vendorID
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) {
		req.Items[0].VendorProductID, req.Items[0].VendorID = nil, &vendor
	})
}

func (s *scenarioState) lineVendorCatalogPrice(price string) error {
	line, err := s.productLine(1)
	if err != nil {
		return err
	}
	return s.execFixture(`UPDATE vendor_products SET cost_price = $2::numeric WHERE id = $1`, *line.VendorProductID, price)
}

func (s *scenarioState) resendWithoutPPN() error {
	off := false
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) { req.PPNEnabled = &off })
}

func (s *scenarioState) resendUntaxedShipping(cost string) error {
	off := false
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) {
		req.ShippingCost, req.ShippingPPN, req.ShippingAddress = &cost, &off, &testShipDestination
	})
}

func (s *scenarioState) poGrandTotal(want string) error {
	po, err := s.readPOFresh()
	if err != nil {
		return err
	}
	if !numericEquals(po.PoGrandTotal, want) || !numericEquals(po.PoPpnAmount, "0") {
		return fmt.Errorf("grand total %s ppn %s, want %s without PPN", po.PoGrandTotal, po.PoPpnAmount, want)
	}
	return nil
}

func (s *scenarioState) roleListsItems() error {
	return s.sendAsRole(http.MethodGet, "/api/v1"+s.poPath("/items"), nil)
}

// Each reads "show" or "hide".
func (s *scenarioState) itemsShow(selling, cost string) error {
	if err := s.statusEquals(http.StatusOK); err != nil {
		return err
	}
	var rows []purchaseorders.PurchaseOrderItem
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	for _, r := range rows {
		if r.ItemType != "product" {
			continue
		}
		if (r.SellingPrice != "") != (selling == "show") || (r.CostPrice != nil) != (cost == "show") {
			return fmt.Errorf("want selling %s cost %s got %s", selling, cost, s.body)
		}
	}
	return nil
}

func (s *scenarioState) roleListsPOsBy(param string) error {
	q := map[string]url.Values{
		"a minimum total": {"minTotal": {"1"}},
		"a maximum total": {"maxTotal": {"999999999"}},
		"total order":     {"sortBy": {"total"}},
	}[param]
	return s.sendAsRole(http.MethodGet, "/api/v1/purchase-orders/?"+q.Encode(), nil)
}

func registerMoreEdgeSteps(sc *godog.ScenarioContext, s *scenarioState) {
	sc.Step(`^the user resends product line 1 with (name|qty|selling price|item code|product link|unit) "([^"]*)"$`, s.resendLineField)
	sc.Step(`^the user resends no lines$`, s.resendNoLines)
	sc.Step(`^the user resends product line 1 with a vendor but no product$`, s.resendVendorWithoutProduct)
	sc.Step(`^the user resends product line 1 linked to another quotation's line$`, s.resendForeignQuotationLine)
	sc.Step(`^the user resends product line 1 with a vendor link of another product$`, s.resendForeignProductLink)
	sc.Step(`^product line (\d+) has the item code "([^"]+)"$`, s.lineItemCode)
	sc.Step(`^product line (\d+) has the unit "([^"]+)"$`, s.lineUnit)
	sc.Step(`^product line (\d+) stores the retired unit "([^"]+)"$`, s.lineStoresUnit)
	sc.Step(`^the line vendor is deactivated$`, s.lineVendorDeactivated)
	sc.Step(`^the user resends product line 1 picking the inactive vendor by id$`, s.resendPickingInactiveVendor)
	sc.Step(`^the line vendor's catalog price becomes "([^"]+)"$`, s.lineVendorCatalogPrice)
	sc.Step(`^the user resends the stored lines without PPN$`, s.resendWithoutPPN)
	sc.Step(`^the user resends the stored lines with untaxed shipping of "([^"]+)"$`, s.resendUntaxedShipping)
	sc.Step(`^the order is delivery only$`, s.deliveryOnly)
	sc.Step(`^the PO grand total is "([^"]+)" without PPN$`, s.poGrandTotal)
	sc.Step(`^that user lists PO items$`, s.roleListsItems)
	sc.Step(`^the items (show|hide) selling prices and (show|hide) harga beli$`, s.itemsShow)
	sc.Step(`^the invoice is noted as the first$`, s.noteFirstInvoice)
	sc.Step(`^the first invoice's client reference is "([^"]+)"$`, s.firstInvoiceRef)
	sc.Step(`^the PO's invoice number ends with "([^"]+)"$`, s.poInvoiceNoEnds)
	sc.Step(`^the user resends the stored lines with payment terms "([^"]*)"$`, s.resendTerms)
	sc.Step(`^the user resends the stored lines shipping to "([^"]+)" at no charge$`, s.resendShippingTo)
	sc.Step(`^the shipping line is named "([^"]+)" in unit "([^"]+)"$`, s.shippingLineNamed)
	sc.Step(`^an accepted quotation with three lines at "([^"]+)"$`, s.acceptedQuotationThreeLines)
	sc.Step(`^the product line subtotals are "([^"]+)"$`, s.productSubtotals)
	sc.Step(`^another PO of the same client numbered "([^"]+)" is cancelled$`, s.cancelledPOHoldsNumber)
	sc.Step(`^that user lists POs by (a minimum total|a maximum total|total order)$`, s.roleListsPOsBy)
}

func (s *scenarioState) noteFirstInvoice() error {
	id, err := s.invoiceID()
	s.firstInvoice = id
	return err
}

func (s *scenarioState) firstInvoiceRef(want string) error {
	if err := s.sendRequest(http.MethodGet, fmt.Sprintf("/invoices/%d", s.firstInvoice), nil); err != nil {
		return err
	}
	var inv invoices.InvoiceDetail
	if err := json.Unmarshal(s.body, &inv); err != nil {
		return err
	}
	if optText(inv.ClientRefNo) != want {
		return fmt.Errorf("first invoice ref %s, want %s body=%s", optText(inv.ClientRefNo), want, s.body)
	}
	return nil
}

func (s *scenarioState) poInvoiceNoEnds(suffix string) error {
	po, err := s.readPOFresh()
	if err != nil {
		return err
	}
	if po.InvoiceNo == nil || !strings.HasSuffix(*po.InvoiceNo, suffix) {
		return fmt.Errorf("PO invoice number %s, want it to end with %q", optText(po.InvoiceNo), suffix)
	}
	return nil
}

func (s *scenarioState) resendTerms(terms string) error {
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) { req.PaymentTerms = &terms })
}

func (s *scenarioState) resendShippingTo(address string) error {
	zero := "0"
	return s.resend(func(req *purchaseorders.UpdateItemsRequest) {
		req.ShippingAddress, req.ShippingCost, req.ShippingDays = &address, &zero, nil
	})
}

func (s *scenarioState) shippingLineNamed(name, unit string) error {
	rows, err := s.storedLines()
	if err != nil {
		return err
	}
	for _, r := range rows {
		if r.ItemType == "shipping" {
			if r.ItemName != name || optText(r.UnitCode) != unit {
				return fmt.Errorf("shipping line %q in %s, want %q in %s", r.ItemName, optText(r.UnitCode), name, unit)
			}
			return nil
		}
	}
	return fmt.Errorf("no shipping line: %s", s.body)
}

func (s *scenarioState) acceptedQuotationThreeLines(price string) error {
	items := make([]quotations.CreateItem, 3)
	for i := range items {
		items[i] = quotations.CreateItem{
			RequestedName: fmt.Sprintf("Baris Sisa %d", i+1), Qty: "1", UnitID: defaultUnit,
			SellingPrice: price, ShipDestination: &testShipDestination,
		}
	}
	return s.acceptedQuotationFrom(quotations.CreateRequest{
		ValidityDays: testutil.Validity(), CompanyClientID: defaultCompany, DiscountPct: "0", Items: items,
	})
}

func (s *scenarioState) productSubtotals(csv string) error {
	rows, err := s.storedLines()
	if err != nil {
		return err
	}
	got := []string{}
	for _, r := range rows {
		if r.ItemType == "product" {
			got = append(got, trimNumeric(r.Subtotal))
		}
	}
	if strings.Join(got, ", ") != csv {
		return fmt.Errorf("subtotals %v, want %s", got, csv)
	}
	return nil
}

// The client's other PO, cancelled.
func (s *scenarioState) cancelledPOHoldsNumber(number string) error {
	qID, poID := s.quotationID, s.poID
	defer func() { s.quotationID, s.poID = qID, poID }()
	if err := s.acceptedQuotation(); err != nil {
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

// deliveryOnly marks the products delivery.
func (s *scenarioState) deliveryOnly() error {
	testutil.DeliveryOnly(s.t, context.Background(), testutil.Pool(s.t), s.quotationID)
	return nil
}
