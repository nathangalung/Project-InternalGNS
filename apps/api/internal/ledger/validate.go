package ledger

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
	maxName                 = 60
	maxDocumentNoChars      = 40
	maxWithholdingSlipChars = 60
	maxNote                 = 500
)

// Decimals the columns store exactly.
var (
	moneyText  = regexp.MustCompile(`^[0-9]{1,13}(\.[0-9]{1,2})?$`)
	signedText = regexp.MustCompile(`^-?[0-9]{1,13}(\.[0-9]{1,2})?$`)
)

// Directions of a kas entry.
const (
	directionIn  = "in"
	directionOut = "out"
)

const (
	msgDate   = "Tanggal wajib diisi dengan format yang benar."
	msgAmount = "Jumlah harus angka lebih dari 0 dengan paling banyak 2 desimal."
)

// trimmed drops blank optional text.
func trimmed(p *string) *string {
	if p == nil {
		return nil
	}
	if s := strings.TrimSpace(*p); s != "" {
		return &s
	}
	return nil
}

// limit refuses text past its column.
func limit(f validate.Fields, key, label string, p *string, limit int) {
	if p != nil && utf8.RuneCountInString(*p) > limit {
		f.Add(key, fmt.Sprintf("%s paling banyak %d karakter.", label, limit))
	}
}

// day refuses a malformed date.
func day(f validate.Fields, key, s string) {
	if _, err := time.Parse(time.DateOnly, s); err != nil {
		f.Add(key, msgDate)
	}
}

// amount refuses anything but positive money.
func amount(f validate.Fields, s string) {
	if !moneyText.MatchString(s) || validate.Positive("Jumlah", s) != "" {
		f.Add("amount", msgAmount)
	}
}

// blankAs0 reads blank money as 0.
func blankAs0(s string) string {
	if s = strings.TrimSpace(s); s == "" {
		return "0"
	}
	return s
}

// accountErrors trims and checks an account.
func accountErrors(in *AccountInput) map[string]string {
	in.Name, in.AccountNo = strings.TrimSpace(in.Name), trimmed(in.AccountNo)
	in.OpeningBalance, in.OpeningDate = blankAs0(in.OpeningBalance), strings.TrimSpace(in.OpeningDate)
	f := validate.Fields{}
	if in.Name == "" {
		f.Add("name", "Nama rekening wajib diisi.")
	}
	limit(f, "name", "Nama rekening", &in.Name, maxName)
	limit(f, "accountNo", "Nomor rekening", in.AccountNo, maxDocumentNoChars)
	if !signedText.MatchString(in.OpeningBalance) {
		f.Add("openingBalance", "Saldo awal harus angka dengan paling banyak 2 desimal.")
	}
	day(f, "openingDate", in.OpeningDate)
	if in.OpeningDate < "2000-01-01" && f["openingDate"] == "" {
		f.Add("openingDate", "Tanggal terlalu lama. Cek tahunnya.")
	}
	return f.Result()
}

// invoicePaymentErrors trims and checks a payment.
func invoicePaymentErrors(in *InvoicePaymentInput) map[string]string {
	in.EntryDate, in.Amount = strings.TrimSpace(in.EntryDate), strings.TrimSpace(in.Amount)
	in.PphAmount, in.PphDocNo = blankAs0(in.PphAmount), trimmed(in.PphDocNo)
	in.PaymentProofKey, in.Note = trimmed(in.PaymentProofKey), trimmed(in.Note)
	f := validate.Fields{}
	day(f, "entryDate", in.EntryDate)
	// PPh alone may settle the rest.
	if !moneyText.MatchString(in.Amount) || validate.Positive("PPh", in.PphAmount) != "" {
		amount(f, in.Amount)
	}
	if !moneyText.MatchString(in.PphAmount) {
		f.Add("pphAmount", "PPh harus angka 0 atau lebih dengan paling banyak 2 desimal.")
	}
	switch in.Direction {
	case "", directionIn, directionOut:
	default:
		f.Add("direction", "Pilih uang masuk atau uang kembali.")
	}
	if in.Direction == directionOut && (in.PphDocNo != nil || validate.Positive("PPh", in.PphAmount) == "") {
		f.Add("pphAmount", "Uang kembali tidak punya potongan PPh.")
	}
	limit(f, "pphDocNo", "Nomor bukti potong", in.PphDocNo, maxWithholdingSlipChars)
	limit(f, "note", "Keterangan", in.Note, maxNote)
	return f.Result()
}

// withholdingSlipErrors trims and checks a bukti potong.
func withholdingSlipErrors(in *WithholdingSlipInput) map[string]string {
	in.PphDocNo = trimmed(in.PphDocNo)
	f := validate.Fields{}
	limit(f, "pphDocNo", "Nomor bukti potong", in.PphDocNo, maxWithholdingSlipChars)
	return f.Result()
}

// purchasePaymentErrors trims and checks a payment.
func purchasePaymentErrors(in *PurchasePaymentInput) map[string]string {
	in.EntryDate, in.Amount, in.Note = strings.TrimSpace(in.EntryDate), strings.TrimSpace(in.Amount), trimmed(in.Note)
	f := validate.Fields{}
	day(f, "entryDate", in.EntryDate)
	amount(f, in.Amount)
	if in.Direction != directionIn && in.Direction != directionOut {
		f.Add("direction", "Pilih bayar ke vendor atau uang kembali.")
	}
	limit(f, "note", "Keterangan", in.Note, maxNote)
	return f.Result()
}

// taxErrors trims and checks a faktur.
func taxErrors(in *PurchaseTaxInput) map[string]string {
	in.PpnAmount, in.TaxInvoiceNo, in.TaxInvoiceDate = blankAs0(in.PpnAmount), trimmed(in.TaxInvoiceNo), trimmed(in.TaxInvoiceDate)
	f := validate.Fields{}
	if !moneyText.MatchString(in.PpnAmount) {
		f.Add("ppnAmount", "PPN harus angka 0 atau lebih dengan paling banyak 2 desimal.")
	}
	limit(f, "taxInvoiceNo", "Nomor faktur pajak", in.TaxInvoiceNo, maxDocumentNoChars)
	if in.TaxInvoiceDate != nil {
		day(f, "taxInvoiceDate", *in.TaxInvoiceDate)
	}
	return f.Result()
}

func returnNoteErrors(in *ReturnNoteInput) map[string]string {
	in.PpnAmount, in.NoteNo, in.NoteDate = blankAs0(in.PpnAmount), trimmed(in.NoteNo), trimmed(in.NoteDate)
	f := validate.Fields{}
	if !moneyText.MatchString(in.PpnAmount) {
		f.Add("ppnAmount", "PPN harus angka 0 atau lebih dengan paling banyak 2 desimal.")
	}
	limit(f, "noteNo", "Nomor nota retur", in.NoteNo, maxDocumentNoChars)
	if in.NoteDate != nil {
		day(f, "noteDate", *in.NoteDate)
	}
	return f.Result()
}
