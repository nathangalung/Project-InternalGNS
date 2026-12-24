package profit

import (
	"strconv"

	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/sheet"
)

// reportHeaders name the export columns.
var reportHeaders = []string{
	"No. PO", "No. Surat Jalan", "Tanggal PO", "Klien", "Status PO", "Nilai Penjualan",
	"Biaya Estimasi", "Biaya Terkini", "Laba Estimasi", "Laba Terkini", "Margin", "Status Laba", "Baris Tercatat",
}

// LabelOf names the profit status.
func LabelOf(actual bool) string {
	if actual {
		return "Aktual"
	}
	return "Estimasi"
}

// text derefs an optional cell.
func text(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// reportSheet writes Laporan Laba.
func reportSheet(rows []ReportRow) ([]byte, error) {
	out := make([][]string, 0, len(rows))
	for _, r := range rows {
		out = append(out, []string{
			text(r.PoNumber), text(r.DeliveryNoteNumber), r.PoDate, r.ClientName,
			purchaseorders.StatusLabel(purchaseorders.Status(r.PoStatus)),
			r.SalesValue, r.EstimatedCost, r.Cost, r.EstimatedProfit, r.Profit, text(r.MarginPct),
			LabelOf(r.IsActual),
			strconv.Itoa(r.LinesCovered) + " dari " + strconv.Itoa(r.LinesTotal),
		})
	}
	return sheet.Write("Laporan Laba", reportHeaders, out, 5, 6, 7, 8, 9, 10)
}
