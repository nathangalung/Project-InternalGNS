// Package ledger covers accounts, bills and tax.
package ledger

import "time"

// Account is a bank or cash account.
type Account struct {
	ID        int64   `db:"id"         json:"id"`
	Name      string  `db:"name"       json:"name"`
	AccountNo *string `db:"account_no" json:"accountNo,omitempty"`
	// Hidden from finance input
	OpeningBalance *string `db:"opening_balance" json:"openingBalance,omitempty"`
	OpeningDate    string  `db:"opening_date"    json:"openingDate"`
	IsActive       bool    `db:"is_active"       json:"isActive"`
	RowVersion     int32   `db:"row_version"     json:"rowVersion"`
	// Opening plus entries since
	Balance *string `db:"balance" json:"balance,omitempty"`
}

// AccountInput creates or replaces accounts.
type AccountInput struct {
	Name           string  `json:"name"`
	AccountNo      *string `json:"accountNo,omitempty"`
	OpeningBalance string  `json:"openingBalance"`
	OpeningDate    string  `json:"openingDate"`
	IsActive       bool    `json:"isActive"`
}

// BillState is how far it is paid.
type BillState string

const (
	StateUnpaid   BillState = "unpaid"
	StatePartial  BillState = "partial"
	StatePaid     BillState = "paid"
	StateOverpaid BillState = "over"
)

// Receivable is an unpaid invoice.
type Receivable struct {
	InvoiceID int64 `db:"invoice_id"   json:"invoiceId"`
	// Nil on an old typed bill
	QuotationID *int64  `db:"quotation_id" json:"quotationId,omitempty"`
	InvoiceNo   string  `db:"invoice_no"   json:"invoiceNo"`
	ClientName  string  `db:"client_name"  json:"clientName"`
	InvoiceDate string  `db:"invoice_date" json:"invoiceDate"`
	DueDate     *string `db:"due_date"     json:"dueDate,omitempty"`
	Total       string  `db:"total"        json:"total"`
	// Money plus withheld PPh
	Paid       string    `db:"paid"        json:"paid"`
	Due        string    `db:"due"         json:"due"`
	DaysLate   int32     `db:"days_late"   json:"daysLate"`
	State      BillState `db:"state"       json:"state"`
	RowVersion int32     `db:"row_version" json:"rowVersion"`
}

// Payable is a nota owed.
type Payable struct {
	PurchaseID   int64   `db:"purchase_id"   json:"purchaseId"`
	PurchaseNo   string  `db:"purchase_no"   json:"purchaseNo"`
	ReceiptNo    *string `db:"receipt_no"    json:"receiptNo,omitempty"`
	VendorName   string  `db:"vendor_name"   json:"vendorName"`
	PurchaseDate string  `db:"purchase_date" json:"purchaseDate"`
	// Due 30 days after the nota
	DueDate        string  `db:"due_date"     json:"dueDate"`
	Status         string  `db:"status"       json:"status"`
	StatusLabel    string  `db:"status_label" json:"statusLabel"`
	Total          string  `db:"total"        json:"total"`
	PpnAmount      string  `db:"ppn_amount"   json:"ppnAmount"`
	TaxInvoiceNo   *string `db:"tax_invoice_no"    json:"taxInvoiceNo,omitempty"`
	TaxInvoiceDate *string `db:"tax_invoice_date"  json:"taxInvoiceDate,omitempty"`
	Paid           string  `db:"paid"         json:"paid"`
	// Below 0, the vendor owes us
	Due        string    `db:"due"         json:"due"`
	DaysLate   int32     `db:"days_late"   json:"daysLate"`
	State      BillState `db:"state"       json:"state"`
	HasReceipt bool      `db:"has_receipt" json:"hasReceipt"`
	// Goods went back to the vendor
	HasReturns bool  `db:"has_returns" json:"hasReturns"`
	RowVersion int32 `db:"row_version" json:"rowVersion"`
}

// Aging splits what is owed by lateness.
type Aging struct {
	Total   string `db:"total"     json:"total"`
	Count   int64  `db:"count"     json:"count"`
	Current string `db:"current"   json:"current"`
	// Late 1 to 30 days
	Late1To30 string `db:"late1To30" json:"late1To30"`
	// Late 31 to 60 days
	Late31To60 string `db:"late31To60" json:"late31To60"`
	// Over 60 days late
	LateOver60 string `db:"late_over_60"  json:"lateOver60"`
	LateCount  int64  `db:"late_count" json:"lateCount"`
	// Paid too much, owed back
	Overpaid string `db:"overpaid" json:"overpaid"`
}

// Payment is a kas entry of a bill.
type Payment struct {
	ID            int64   `db:"id"              json:"id"`
	EntryDate     string  `db:"entry_date"      json:"entryDate"`
	Direction     string  `db:"direction"       json:"direction"`
	AccountName   string  `db:"account_name"    json:"accountName"`
	Amount        string  `db:"amount"          json:"amount"`
	PphAmount     string  `db:"pph_amount"      json:"pphAmount"`
	PphDocNo      *string `db:"pph_doc_no"      json:"pphDocNo,omitempty"`
	Description   string  `db:"description"     json:"description"`
	HasProof      bool    `db:"has_proof"       json:"hasProof"`
	CreatedByName string  `db:"created_by_name" json:"createdByName"`
	RowVersion    int32   `db:"row_version"     json:"rowVersion"`
}

// WithholdingSlipInput is the client's bukti potong.
type WithholdingSlipInput struct {
	PphDocNo *string `json:"pphDocNo,omitempty"`
}

// InvoicePaymentInput records client money.
type InvoicePaymentInput struct {
	// out returns money, cancelled only
	Direction string `json:"direction,omitempty"`
	AccountID *int64 `json:"accountId,omitempty"`
	EntryDate string `json:"entryDate"`
	Amount    string `json:"amount"`
	// Withheld by the client
	PphAmount       string  `json:"pphAmount,omitempty"`
	PphDocNo        *string `json:"pphDocNo,omitempty"`
	PaymentProofKey *string `json:"paymentProofKey,omitempty"`
	Note            *string `json:"note,omitempty"`
}

// OpeningInvoiceInput types an unrecorded old bill.
type OpeningInvoiceInput struct {
	ClientID    int64  `json:"clientId"`
	InvoiceNo   string `json:"invoiceNo"`
	InvoiceDate string `json:"invoiceDate"`
	// Absent means 30 days later
	DueDate *string `json:"dueDate,omitempty"`
	Total   string  `json:"total"`
}

// OpeningInvoiceCreated names the new bill.
type OpeningInvoiceCreated struct {
	ID int64 `json:"id"`
}

// PurchasePaymentInput pays a vendor, or a refund.
type PurchasePaymentInput struct {
	AccountID *int64 `json:"accountId,omitempty"`
	EntryDate string `json:"entryDate"`
	// out pays, in is money back
	Direction string  `json:"direction"`
	Amount    string  `json:"amount"`
	Note      *string `json:"note,omitempty"`
}

// PurchaseTaxInput is the nota's faktur.
type PurchaseTaxInput struct {
	PpnAmount      string  `json:"ppnAmount"`
	TaxInvoiceNo   *string `json:"taxInvoiceNo,omitempty"`
	TaxInvoiceDate *string `json:"taxInvoiceDate,omitempty"`
}

// PurchaseReturn is a cancelled PO's return.
type PurchaseReturn struct {
	PoID         int64   `db:"po_id"         json:"poId"`
	PoNumber     *string `db:"po_number"     json:"poNumber,omitempty"`
	ReturnedOn   string  `db:"returned_on"   json:"returnedOn"`
	RefundAmount string  `db:"refund_amount" json:"refundAmount"`
	// The returned goods' share
	SuggestedPpn string  `db:"suggested_ppn" json:"suggestedPpn"`
	NoteNo       *string `db:"note_no"       json:"noteNo,omitempty"`
	NoteDate     *string `db:"note_date"     json:"noteDate,omitempty"`
	PpnAmount    *string `db:"ppn_amount"    json:"ppnAmount,omitempty"`
}

// ReturnNoteInput is the nota retur.
type ReturnNoteInput struct {
	PpnAmount string  `json:"ppnAmount"`
	NoteNo    *string `json:"noteNo,omitempty"`
	NoteDate  *string `json:"noteDate,omitempty"`
}

// TaxKind is a side of tax.
type TaxKind string

const (
	TaxKindOutput      TaxKind = "output"
	TaxKindInput       TaxKind = "input"
	TaxKindInputReturn TaxKind = "input_return"
	TaxKindWithheld    TaxKind = "withheld"
)

// TaxDocument is a row of the recap.
type TaxDocument struct {
	Kind       TaxKind `db:"kind"        json:"kind"`
	Date       string  `db:"date"        json:"date"`
	DocumentNo string  `db:"document_no" json:"documentNo"`
	// Faktur or bukti potong
	TaxDocumentNo *string `db:"tax_document_no"       json:"taxDocumentNo,omitempty"`
	Party         string  `db:"party"        json:"party"`
	Npwp          *string `db:"npwp"         json:"npwp,omitempty"`
	Base          string  `db:"base"         json:"base"`
	Amount        string  `db:"amount"       json:"amount"`
	QuotationID   *int64  `db:"quotation_id" json:"quotationId,omitempty"`
	InvoiceID     *int64  `db:"invoice_id"   json:"invoiceId,omitempty"`
	PurchaseID    *int64  `db:"purchase_id"  json:"purchaseId,omitempty"`
}

// TaxRecap is a period's tax.
type TaxRecap struct {
	OutputVat string `db:"output_vat" json:"outputVat"`
	// Less the returns noted
	InputVat string `db:"input_vat"  json:"inputVat"`
	// Above 0 is owed
	NetVat   string `db:"net_vat"  json:"netVat"`
	Withheld string `db:"withheld" json:"withheld"`
	// PPh without bukti potong
	MissingWithholdingSlips int64 `db:"missing_withholding_slips" json:"missingWithholdingSlips"`
	// PPN notas without faktur
	MissingTaxInvoices int64 `db:"missing_tax_invoices" json:"missingTaxInvoices"`
	// Returns without nota retur
	MissingReturnNotes int64         `db:"missing_return_notes" json:"missingReturnNotes"`
	Documents          []TaxDocument `db:"-"              json:"documents"`
}

// BillFilter narrows Piutang or Hutang.
type BillFilter struct {
	Q       string
	States  []string
	Late    bool
	SortBy  string
	SortDir string
	Limit   int
	Offset  int
}

// Period is an inclusive range.
type Period struct{ From, To time.Time }
