package stock

import (
	"strings"
	"time"
	"unicode/utf8"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

// maxReasonChars matches stock_movements.reason.
const maxReasonChars = 500

// number checks a sen-precise amount.
func number(f validate.Fields, key, label, s string, positive bool) {
	msg := validate.NonNegative(label, s)
	if positive {
		msg = validate.Positive(label, s)
	}
	if _, frac, ok := strings.Cut(s, "."); msg == "" && ok && len(frac) > 2 {
		msg = label + " paling banyak 2 angka di belakang koma."
	}
	f.Add(key, msg)
}

// product checks item, unit.
func product(f validate.Fields, itemID int64, unitID int16) {
	if itemID <= 0 {
		f.Add("itemId", "Pilih produk.")
	}
	if unitID <= 0 {
		f.Add("unitId", "Pilih satuan.")
	}
}

// openingErrors returns nil when valid.
func openingErrors(in *OpeningInput) map[string]string {
	f := validate.Fields{}
	product(f, in.ItemID, in.UnitID)
	in.Qty, in.UnitCost = strings.TrimSpace(in.Qty), strings.TrimSpace(in.UnitCost)
	number(f, "qty", "Jumlah", in.Qty, true)
	number(f, "unitCost", "Harga per satuan", in.UnitCost, false)
	if in.MovementDate != nil {
		if _, err := time.Parse(time.DateOnly, *in.MovementDate); err != nil {
			f.Add("movementDate", "Tanggal wajib diisi dengan format yang benar.")
		}
	}
	return f.Result()
}

// adjustErrors returns nil when valid.
func adjustErrors(in *AdjustInput) map[string]string {
	f := validate.Fields{}
	product(f, in.ItemID, in.UnitID)
	in.ExpectedQty, in.CountedQty = strings.TrimSpace(in.ExpectedQty), strings.TrimSpace(in.CountedQty)
	in.Reason = strings.TrimSpace(in.Reason)
	number(f, "expectedQty", "Stok tercatat", in.ExpectedQty, false)
	number(f, "countedQty", "Jumlah fisik", in.CountedQty, false)
	if in.UnitCost != nil {
		*in.UnitCost = strings.TrimSpace(*in.UnitCost)
		number(f, "unitCost", "Harga per satuan", *in.UnitCost, false)
	}
	switch {
	case in.Reason == "":
		f.Add("reason", "Isi alasan penyesuaian.")
	case utf8.RuneCountInString(in.Reason) > maxReasonChars:
		f.Add("reason", "Alasan paling banyak 500 karakter.")
	}
	return f.Result()
}

// takeErrors returns nil when valid.
func takeErrors(in *TakeInput) map[string]string {
	f := validate.Fields{}
	if in.PoItemID <= 0 {
		f.Add("poItemId", "Pilih baris PO.")
	}
	in.Qty = strings.TrimSpace(in.Qty)
	number(f, "qty", "Jumlah", in.Qty, true)
	return f.Result()
}
