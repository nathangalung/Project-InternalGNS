package purchases

import (
	"slices"

	"github.com/shopspring/decimal"
)

const labelLate = "Terlambat"

var rowLabels = map[RowStatus]string{
	RowOpen:      "Belum Dipesan",
	RowStock:     "Dari Stok",
	RowOrdered:   "Dipesan",
	RowShipped:   "Dikirim",
	RowLate:      labelLate,
	RowReceived:  "Diterima",
	RowCancelled: "Dibatalkan",
}

var poProgressLabels = map[PoProgressState]string{
	PoProgressNeed:    "Perlu Dibeli",
	PoProgressWaiting: "Menunggu Barang",
	PoProgressDone:    "Lengkap",
}

// num reads a stored decimal.
func num(s string) decimal.Decimal {
	d, _ := decimal.NewFromString(s)
	return d
}

// cancelled is a dropped nota.
func (s Source) cancelled() bool {
	return s.PurchaseStatus != nil && *s.PurchaseStatus == StatusCancelled
}

// liveSources drops cancelled notas.
func liveSources(all []Source) []Source {
	out := make([]Source, 0, len(all))
	for _, s := range all {
		if !s.cancelled() {
			out = append(out, s)
		}
	}
	return out
}

// monitorRows lists barang in PO order.
func monitorRows(lines []LineCoverage) []MonitorRow {
	out := []MonitorRow{}
	for _, l := range lines {
		add := func(qty decimal.Decimal, status RowStatus, vendor *string, src *Source) {
			if !qty.IsPositive() {
				return
			}
			row := MonitorRow{
				PoItemID: l.PoItemID, LineNumber: l.LineNumber, ItemName: l.ItemName, ItemCode: l.ItemCode,
				Qty: qty.String(), UnitCode: l.UnitCode, VendorName: vendor,
				Status: status, StatusLabel: rowLabels[status], InternalNote: l.InternalNote,
			}
			if src != nil {
				row.PurchaseID, row.PurchaseNo = src.PurchaseID, src.PurchaseNo
			}
			out = append(out, row)
		}
		var dropped []*Source
		for i, s := range l.Sources {
			switch {
			case s.Kind == "stock":
			case s.cancelled():
				dropped = append(dropped, &l.Sources[i])
			case s.PurchaseLate:
				add(num(s.Qty), RowLate, s.VendorName, &l.Sources[i])
			default:
				add(num(s.Qty), RowStatus(*s.PurchaseStatus), s.VendorName, &l.Sources[i])
			}
		}
		add(num(l.TakenQty), RowStock, nil, nil)
		if !l.Billed {
			continue
		}
		// The newest cancelled nota names its part.
		rest := num(l.OpenQty).Sub(num(l.OrderedQty))
		for _, s := range slices.Backward(dropped) {
			part := decimal.Min(rest, num(s.Qty))
			add(part, RowCancelled, s.VendorName, s)
			rest = rest.Sub(part)
		}
		add(rest, RowOpen, l.PlannedVendor, nil)
	}
	return out
}
