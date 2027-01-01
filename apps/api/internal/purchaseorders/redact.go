package purchaseorders

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
)

// Hidden figures drop out by omitempty.

func (po *PurchaseOrder) redact(role string) {
	if !roles.SeesSelling(role) {
		po.DiscountPct, po.QuotationTotal, po.QuotationSubtotal = "", nil, nil
		po.DiscountSteps = nil
		po.PoSubtotal, po.PoProductTotal, po.PoOtherTaxBase = "", "", ""
		po.PoPpnAmount, po.PoGrandTotal, po.PoTotalDiscount = "", "", ""
	}
	if !roles.SeesProfit(role) {
		po.PoTotalProfit = ""
	}
	po.AllowedTransitions = movesFor(role, po.AllowedTransitions, dnIssued(po.DeliveryNoteNumber))
}

func (it *PurchaseOrderItem) redact(role string) {
	if !roles.SeesSelling(role) {
		it.SellingPrice, it.Subtotal, it.TotalSelling = "", "", ""
	}
	if !roles.SeesCost(role) {
		it.CostPrice = nil
	}
	if !roles.SeesProfit(role) {
		it.ProfitAmount = nil
	}
}

// Only superadmin and operational move POs.
func movesFor(role string, moves []Transition, issued bool) []Transition {
	out := []Transition{}
	for _, m := range moves {
		if canMove(role, m.To, issued) {
			out = append(out, m)
		}
	}
	return out
}

// Cancelling an issued note is superadmin's.
func canMove(role string, to Status, issued bool) bool {
	if to == StatusCancelled && issued {
		return role == roles.Superadmin
	}
	return roles.ManagesPOs(role)
}

// dnIssued reports a stored note number.
func dnIssued(dn *string) bool {
	return dn != nil && strings.TrimSpace(*dn) != ""
}

// probesSelling flags a hidden total probe.
func (f ListFilter) probesSelling() bool {
	return f.MinTotal != nil || f.MaxTotal != nil || sortable.Columns[f.SortBy].Expr == poTotalExpr
}

// errLinesChanged refuses line changes.
var errLinesChanged = errors.New("po lines added or removed by a role that sets no price")

// msgCancelIssued refuses a head's cancel.
const msgCancelIssued = "Surat jalan PO ini sudah terbit. Hanya Super Admin yang dapat membatalkannya."

// msgLinesChanged says why.
const msgLinesChanged = "Hanya kepala operasional yang dapat menambah atau menghapus baris PO."

// Input roles change only harga beli, vendor.
func (r *Repo) keepStoredSale(ctx context.Context, id int64, req *UpdateItemsRequest) error {
	po, err := r.GetByID(ctx, id)
	if err != nil {
		return err
	}
	lines, err := r.ListItems(ctx, id)
	if err != nil {
		return fmt.Errorf("stored po lines: %w", err)
	}
	stored := map[int64]PurchaseOrderItem{}
	req.DiscountPct, req.DiscountSteps, req.Notes = po.DiscountPct, po.DiscountSteps, po.Notes
	req.ShippingAddress, req.ShippingDays, req.ShippingCost = nil, nil, nil
	req.ShippingPPN, req.PPNEnabled, req.PaymentTerms, req.ClientRefNo = nil, nil, nil, nil
	for _, l := range lines {
		if l.ItemType == "shipping" {
			price := l.SellingPrice
			req.ShippingAddress, req.ShippingDays, req.ShippingCost = l.ShipDestination, l.ShippingDays, &price
			continue
		}
		stored[l.ID] = l
	}
	if len(req.Items) != len(stored) {
		return errLinesChanged
	}
	for i := range req.Items {
		it := &req.Items[i]
		if it.ID == nil {
			return errLinesChanged
		}
		s, ok := stored[*it.ID]
		if !ok {
			return errLinesChanged
		}
		available := s.IsAvailable
		it.QuotationItemID, it.OfferedItemID = s.QuotationItemID, s.OfferedItemID
		it.ItemName, it.ItemCode, it.Qty, it.UnitID = s.ItemName, s.ItemCode, s.Qty, s.UnitID
		it.SellingPrice, it.IsAvailable, it.ShipDestination = s.SellingPrice, &available, s.ShipDestination
		it.RequestedName, it.RequestedImpa = s.RequestedName, s.RequestedImpa
		delete(stored, *it.ID)
	}
	return nil
}
