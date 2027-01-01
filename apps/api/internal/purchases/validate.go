package purchases

import (
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

// Field limits match the columns.
const (
	maxReceiptNoChars = 100
	maxNotesChars     = 1000
	maxReasonChars    = 500
	maxLines          = 200
)

// Decimals the columns store exactly.
var (
	qtyText   = regexp.MustCompile(`^[0-9]{1,10}(\.[0-9]{1,2})?$`)
	moneyText = regexp.MustCompile(`^[0-9]{1,13}(\.[0-9]{1,2})?$`)
)

// trimmed drops blank optional text.
func trimmed(p *string) *string {
	if p == nil {
		return nil
	}
	s := strings.TrimSpace(*p)
	if s == "" {
		return nil
	}
	return &s
}

// normalize trims the text fields.
func normalize(in *Input) {
	in.PurchaseDate = strings.TrimSpace(in.PurchaseDate)
	in.ShippingCost = strings.TrimSpace(in.ShippingCost)
	if in.ShippingCost == "" {
		in.ShippingCost = "0"
	}
	in.PpnAmount = strings.TrimSpace(in.PpnAmount)
	if in.PpnAmount == "" {
		in.PpnAmount = "0"
	}
	in.ExpectedDate = trimmed(in.ExpectedDate)
	in.ReceiptNo, in.Notes = trimmed(in.ReceiptNo), trimmed(in.Notes)
	for i := range in.Lines {
		in.Lines[i].Qty = strings.TrimSpace(in.Lines[i].Qty)
		in.Lines[i].UnitPrice = strings.TrimSpace(in.Lines[i].UnitPrice)
	}
}

// qtyMsg checks a positive quantity.
func qtyMsg(s string) string {
	if !qtyText.MatchString(s) || validate.Positive("Jumlah", s) != "" {
		return "Jumlah harus angka lebih dari 0 dengan paling banyak 2 desimal."
	}
	return ""
}

// tooLong checks a rune limit.
func tooLong(p *string, limit int) bool {
	return p != nil && utf8.RuneCountInString(*p) > limit
}

// fieldErrors is nil when valid.
func fieldErrors(in Input) map[string]string {
	f := validate.Fields{}
	if in.VendorID <= 0 {
		f.Add("vendorId", "Pilih vendor.")
	}
	if _, err := time.Parse(time.DateOnly, in.PurchaseDate); err != nil {
		f.Add("purchaseDate", "Tanggal pembelian wajib diisi dengan format yang benar.")
	}
	if in.ExpectedDate != nil {
		if _, err := time.Parse(time.DateOnly, *in.ExpectedDate); err != nil {
			f.Add("expectedDate", "Perkiraan tiba harus tanggal yang benar.")
		}
	}
	if tooLong(in.ReceiptNo, maxReceiptNoChars) {
		f.Add("receiptNo", fmt.Sprintf("No. nota paling banyak %d karakter.", maxReceiptNoChars))
	}
	if !moneyText.MatchString(in.ShippingCost) {
		f.Add("shippingCost", "Ongkir harus angka 0 atau lebih dengan paling banyak 2 desimal.")
	}
	if !moneyText.MatchString(in.PpnAmount) {
		f.Add("ppnAmount", "PPN harus angka 0 atau lebih dengan paling banyak 2 desimal.")
	}
	if tooLong(in.Notes, maxNotesChars) {
		f.Add("notes", fmt.Sprintf("Catatan paling banyak %d karakter.", maxNotesChars))
	}
	switch {
	case len(in.Lines) == 0:
		f.Add("lines", "Isi minimal 1 baris pembelian.")
	case len(in.Lines) > maxLines:
		f.Add("lines", fmt.Sprintf("Setiap pembelian paling banyak %d baris.", maxLines))
	}
	for i, l := range in.Lines {
		key := fmt.Sprintf("lines[%d].", i)
		if l.ItemID <= 0 {
			f.Add(key+"itemId", "Pilih produk.")
		}
		if l.UnitID <= 0 {
			f.Add(key+"unitId", "Pilih satuan.")
		}
		f.Add(key+"qty", qtyMsg(l.Qty))
		if !moneyText.MatchString(l.UnitPrice) {
			f.Add(key+"unitPrice", "Harga satuan harus angka 0 atau lebih dengan paling banyak 2 desimal.")
		}
		if l.PoItemID != nil && *l.PoItemID <= 0 {
			f.Add(key+"poItemId", "Baris PO tidak ditemukan.")
		}
	}
	return f.Result()
}

// statusErrors checks a move.
func statusErrors(in *StatusInput) map[string]string {
	in.Reason = trimmed(in.Reason)
	f := validate.Fields{}
	if _, ok := statusLabels[in.To]; !ok {
		f.Add("to", "Status pembelian tidak dikenal.")
	}
	if tooLong(in.Reason, maxReasonChars) {
		f.Add("reason", fmt.Sprintf("Alasan paling banyak %d karakter.", maxReasonChars))
	}
	return f.Result()
}
