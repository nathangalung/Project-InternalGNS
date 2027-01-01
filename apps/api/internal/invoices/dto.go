package invoices

import (
	"time"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

type Status string

const (
	StatusDraft     Status = "draft"
	StatusSent      Status = "sent"
	StatusPaid      Status = "paid"
	StatusOverdue   Status = "overdue"
	StatusCancelled Status = "cancelled"
)

type Invoice struct {
	ID        int64  `db:"id"                    json:"id"`
	InvoiceNo string `db:"invoice_no"            json:"invoiceNo"`
	// Original number, set only by re-import.
	LegacyNo *string `db:"legacy_no"            json:"legacyNo,omitempty"`
	// Nil on an old typed bill.
	QuotationID     *int64  `db:"quotation_id"          json:"quotationId,omitempty"`
	QuotationNo     *string `db:"quotation_no"          json:"quotationNo,omitempty"`
	PoID            *int64  `db:"po_id"                 json:"poId,omitempty"`
	CompanyClientID int64   `db:"company_client_id"     json:"companyClientId"`
	// Buyer as invoiced, client edits never restate.
	CompanyName    string     `db:"company_name"          json:"companyName"`
	CompanyNpwp    *string    `db:"company_npwp"          json:"companyNpwp,omitempty"`
	CompanyAddress *string    `db:"company_address"       json:"companyAddress,omitempty"`
	InvoiceDate    time.Time  `db:"invoice_date"          json:"invoiceDate"`
	DueDate        *time.Time `db:"due_date"              json:"dueDate,omitempty"`
	Subtotal       *string    `db:"subtotal"              json:"subtotal,omitempty"`
	TotalDiscount  *string    `db:"total_discount"        json:"totalDiscount,omitempty"`
	Dpp            *string    `db:"dpp"                   json:"dpp,omitempty"`
	OtherTaxBase   *string    `db:"other_tax_base"        json:"otherTaxBase,omitempty"`
	PpnAmount      *string    `db:"ppn_amount"            json:"ppnAmount,omitempty"`
	Total          *string    `db:"total"                 json:"total,omitempty"`
	// Total less the line sum.
	Rounding            string     `db:"rounding" json:"rounding"`
	Status              Status     `db:"status"                json:"status"`
	EffectiveStatus     Status     `db:"effective_status"      json:"effectiveStatus"` // fn_invoice_effective_status
	TaxTransactionCode  *string    `db:"tax_transaction_code"  json:"taxTransactionCode,omitempty"`
	TaxInvoiceType      *string    `db:"tax_invoice_type"           json:"taxInvoiceType,omitempty"`
	RowVersion          int32      `db:"row_version"             json:"rowVersion"`
	CreatedAt           time.Time  `db:"created_at"              json:"createdAt"`
	UpdatedAt           time.Time  `db:"updated_at"              json:"updatedAt"`
	AttachmentObjectKey *string    `db:"attachment_object_key"   json:"attachmentObjectKey,omitempty"`
	PaidAt              *time.Time `db:"paid_at"                 json:"paidAt,omitempty"`
	PaymentProofKey     *string    `db:"payment_proof_key"       json:"paymentProofKey,omitempty"`
	// Follows the PO, PPN 12% or none.
	PPNEnabled bool `db:"ppn_enabled" json:"ppnEnabled"`
	// Shipping billed with PPN or without.
	ShippingPPN bool `db:"shipping_ppn" json:"shippingPpn"`
	// First Coretax export, nil when never.
	CoretaxExportedAt *time.Time `db:"coretax_exported_at" json:"coretaxExportedAt,omitempty"`
}

// InvoiceDetail carries headers finance cannot read elsewhere.
type InvoiceDetail struct {
	Invoice
	VesselName         *string    `db:"vessel_name"          json:"vesselName,omitempty"`
	PoNumber           *string    `db:"po_number"            json:"poNumber,omitempty"`
	PoDate             *time.Time `db:"po_date"              json:"poDate,omitempty"`
	CompanyEmail       *string    `db:"company_email"        json:"companyEmail,omitempty"`
	CompanyCountryCode string     `db:"company_country_code" json:"companyCountryCode"`
	CompanyTkuID       *string    `db:"company_tku_id"       json:"companyTkuId,omitempty"`
	// Stored recipient: a contact, or the company.
	ContactID       *int64  `db:"contact_id"      json:"contactId,omitempty"`
	BillToCompany   bool    `db:"bill_to_company" json:"billToCompany"`
	ContactName     *string `db:"contact_name"         json:"contactName,omitempty"`
	ContactEmail    *string `db:"contact_email"        json:"contactEmail,omitempty"`
	ContactPhone    *string `db:"contact_phone"        json:"contactPhone,omitempty"`
	ContactDialCode *string `db:"contact_dial_code" json:"contactDialCode,omitempty"`
	// Terms filed at issue, nil before 00110.
	PaymentTerms *string `db:"payment_terms"        json:"paymentTerms,omitempty"`
	// The PO's reference, else the quotation's.
	ClientRefNo *string `db:"client_ref_no" json:"clientRefNo,omitempty"`
	// Derived from total_discount over product gross.
	DiscountPct *string `db:"discount_pct"           json:"discountPct,omitempty"`
	// Set when billed with steps.
	DiscountSteps       []validate.DiscountStep `db:"discount_steps" json:"discountSteps,omitempty"`
	ReplacesInvoiceID   *int64                  `db:"replaces_invoice_id"    json:"replacesInvoiceId,omitempty"`
	ReplacesInvoiceNo   *string                 `db:"replaces_invoice_no"    json:"replacesInvoiceNo,omitempty"`
	ReplacedByInvoiceID *int64                  `db:"replaced_by_invoice_id" json:"replacedByInvoiceId,omitempty"`
	// Nearest predecessor filed in Coretax.
	FiledPredecessorNo           *string `db:"filed_predecessor_no" json:"filedPredecessorNo,omitempty"`
	FiledPredecessorBuyerChanged bool    `db:"filed_predecessor_buyer_changed" json:"filedPredecessorBuyerChanged"`
	// Terms named no days, due got 30.
	DueDateDefaulted bool `db:"due_date_defaulted" json:"dueDateDefaulted"`
	// Delivery on the PO, not on this invoice.
	UnbilledDelivery *string `db:"unbilled_delivery" json:"unbilledDelivery,omitempty"`

	// Moves, Pengganti and timeline.
	AllowedTransitions []Transition         `db:"-" json:"allowedTransitions"`
	CanReplace         bool                 `db:"can_replace" json:"canReplace"`
	History            []StatusHistoryEntry `db:"-" json:"history"`
}

// Invoice line snapshot row.
type InvoiceItem struct {
	ID              int64   `db:"id"                 json:"id"`
	InvoiceID       int64   `db:"invoice_id"         json:"invoiceId"`
	LineNumber      *int16  `db:"line_number"        json:"lineNumber,omitempty"`
	LineType        string  `db:"line_type"          json:"lineType"`
	ItemCode        *string `db:"item_code"          json:"itemCode,omitempty"`
	ItemName        string  `db:"item_name"          json:"itemName"`
	OfferedItemID   *int64  `db:"offered_item_id"    json:"offeredItemId,omitempty"`
	UnitID          *int16  `db:"unit_id"            json:"unitId,omitempty"`
	UnitCode        *string `db:"unit_code"          json:"unitCode,omitempty"`
	UnitCoretaxCode *string `db:"unit_coretax_code"  json:"unitCoretaxCode,omitempty"`
	Qty             string  `db:"qty"                json:"qty"`
	UnitPrice       string  `db:"unit_price"         json:"unitPrice"`
	GrossUnitPrice  *string `db:"gross_unit_price"   json:"grossUnitPrice,omitempty"`
	CostPrice       *string `db:"cost_price"         json:"costPrice,omitempty"`
	Dpp             *string `db:"dpp"                json:"dpp,omitempty"`
	OtherTaxBase    *string `db:"other_tax_base"     json:"otherTaxBase,omitempty"`
	PpnRate         *string `db:"ppn_rate"           json:"ppnRate,omitempty"`
	PpnAmount       *string `db:"ppn_amount"         json:"ppnAmount,omitempty"`
	ShipDestination *string `db:"ship_destination"   json:"shipDestination,omitempty"`
	// PDF Description, nil prints the destination.
	Description    *string `db:"description"        json:"description,omitempty"`
	GoodsOrService *string `db:"goods_or_service"   json:"goodsOrService,omitempty"`
}

// Invoice list KPI aggregates.
type Summary struct {
	Total   int64 `db:"total"   json:"total"`
	Draft   int64 `db:"draft"   json:"draft"`
	Sent    int64 `db:"sent"    json:"sent"`
	Paid    int64 `db:"paid"    json:"paid"`
	Overdue int64 `db:"overdue" json:"overdue"`
	// Delivered POs whose invoice awaits a Pengganti.
	AwaitingReplacement int64 `db:"awaiting_replacement" json:"awaitingReplacement"`
}

// ChangeStatusRequest moves an invoice, cancel needs Note.
type ChangeStatusRequest struct {
	Status          Status  `json:"status"`
	Note            *string `json:"note,omitempty"`
	PaymentProofKey *string `json:"paymentProofKey,omitempty"`
	// Paid day, today WIB when absent.
	PaidDate *time.Time `json:"paidDate,omitempty"`
}

// StatusHistoryEntry mirrors invoice_status_history.
type StatusHistoryEntry struct {
	ID              int64     `db:"id"                json:"id"`
	FromStatus      Status    `db:"from_status"       json:"fromStatus"`
	ToStatus        Status    `db:"to_status"         json:"toStatus"`
	Note            *string   `db:"note"              json:"note,omitempty"`
	PaymentProofKey *string   `db:"payment_proof_key" json:"paymentProofKey,omitempty"`
	ChangedBy       int64     `db:"changed_by"        json:"changedBy"`
	ChangedByName   string    `db:"changed_by_name"   json:"changedByName"`
	ChangedAt       time.Time `db:"changed_at"        json:"changedAt"`
}

type UpdateDatesRequest struct {
	InvoiceDate *time.Time `json:"invoiceDate,omitempty"`
	DueDate     *time.Time `json:"dueDate,omitempty"`
}

type ListFilter struct {
	Q                 string
	Statuses          []string
	EffectiveStatuses []string // draft|sent|paid|overdue|cancelled with summary semantics
	DateFrom          *time.Time
	DateTo            *time.Time
	DueFrom           *time.Time
	DueTo             *time.Time
	MinTotal          *string
	MaxTotal          *string
	// Cancelled invoices still awaiting a Pengganti.
	AwaitingReplacement bool
	// Live invoices already exported to Coretax.
	CoretaxExported bool
	SortBy          string
	SortDir         string
	Limit           int
	Offset          int
}

type ListResult struct {
	Rows  []Invoice
	Total int64
}

// DatesUpdatedResponse carries the new version.
type DatesUpdatedResponse struct {
	RowVersion int32 `json:"rowVersion"`
}

// UpdateDescriptionsRequest saves only the lines sent.
type UpdateDescriptionsRequest struct {
	Lines []LineDescription `json:"lines"`
}

// LineDescription is a line's text, empty clears.
type LineDescription struct {
	LineID      int64  `json:"lineId"`
	Description string `json:"description"`
}

// DescriptionsUpdatedResponse carries the new version.
type DescriptionsUpdatedResponse struct {
	RowVersion int32 `json:"rowVersion"`
}

// UpdateRecipientRequest picks who is billed.
type UpdateRecipientRequest struct {
	ContactID     *int64 `json:"contactId,omitempty"`
	BillToCompany bool   `json:"billToCompany"`
}

// RecipientUpdatedResponse carries the new version.
type RecipientUpdatedResponse struct {
	RowVersion int32 `json:"rowVersion"`
}

// RoundingRequest corrects a total under Rp1.000.
type RoundingRequest struct {
	Total string `json:"total"`
}
