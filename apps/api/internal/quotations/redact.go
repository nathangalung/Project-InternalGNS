package quotations

import "github.com/nathangalung/internalgns/apps/api/internal/shared/roles"

// Hidden figures are blanked and omitted.

func (q *Quotation) redact(role string) {
	if roles.SeesSelling(role) {
		return
	}
	q.DiscountPct, q.TotalProduk, q.Total, q.TotalDiscount = "", "", "", ""
	q.DiscountSteps = nil
	q.Subtotal, q.DppNilaiLain, q.PpnAmount, q.GrandTotal = "", "", "", ""
}

func (it *QuotationItem) redact(role string) {
	if !roles.SeesSelling(role) {
		it.SellingPrice, it.DiscountPct, it.TotalSelling = "", "", ""
		it.DiscountAmount, it.Subtotal = "", ""
	}
	if !roles.SeesCost(role) {
		it.CostPrice = nil
	}
}

func (d *QuotationDetail) redact(role string) {
	d.Quotation.redact(role)
	for i := range d.Items {
		d.Items[i].redact(role)
	}
	if !roles.MovesQuotations(role) {
		d.AllowedTransitions = []Transition{}
		d.CanRevise = false
	}
}

func (r *ListRow) redact(role string) {
	if !roles.SeesSelling(role) {
		r.GrandTotal, r.Subtotal, r.TotalDiscount = "", "", ""
		r.TotalProduk, r.ShippingTotal, r.PpnAmount = "", "", ""
	}
	if !roles.SeesCost(role) {
		r.TotalHargaBeli = ""
	}
}

func (r *RevisionRow) redact(role string) {
	if !roles.SeesSelling(role) {
		r.GrandTotal, r.TotalProduk = "", ""
	}
}

// probesSelling reports a filter on hidden totals.
func (f ListFilter) probesSelling() bool {
	return f.MinTotal != nil || f.MaxTotal != nil || sortable.Columns[f.SortBy].Expr == "q.grand_total"
}
