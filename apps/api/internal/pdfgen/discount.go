package pdfgen

import "github.com/nathangalung/internalgns/apps/api/internal/shared/validate"

// DiscountRow: a printed row.
type DiscountRow struct {
	// Empty for a nominal step
	Pct    string
	Amount string
}

// DiscountRows: steps, else percent.
func DiscountRows(steps []validate.DiscountStep, pct, total string) []DiscountRow {
	if len(steps) == 0 {
		if Is0(total) {
			return nil
		}
		return []DiscountRow{{Pct: FormatPct(pct), Amount: FormatIDRCents(total)}}
	}
	rows := make([]DiscountRow, len(steps))
	for i, s := range steps {
		if s.Kind == validate.DiscountPct {
			rows[i].Pct = FormatPct(s.Value)
		}
		rows[i].Amount = FormatIDRCents(s.Amount)
	}
	return rows
}
