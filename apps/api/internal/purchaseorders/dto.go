package purchaseorders

import (
	"time"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

type Status string

const (
	StatusPending    Status = "PENDING"
	StatusUploaded   Status = "UPLOADED"
	StatusOnProgress Status = "ON_PROGRESS"
	StatusDelivered  Status = "DELIVERED"
	StatusCancelled  Status = "CANCELLED"
)

type PurchaseOrder struct {
	ID int64 `db:"id"                  json:"id"`
	// Client's own PO number, nil until entered.
	PoNumber        *string    `db:"po_number"           json:"poNumber,omitempty"`
	QuotationID     int64      `db:"quotation_id"        json:"quotationId"`
	QuotationNo     string     `db:"quotation_no"        json:"quotationNo"`
	CompanyClientID int64      `db:"company_client_id"   json:"companyClientId"`
	CompanyName     string     `db:"company_name"        json:"companyName"`
	PoDate          time.Time  `db:"po_date"             json:"poDate"`
	Status          Status     `db:"status"              json:"status"`
	FileName        *string    `db:"file_name"           json:"fileName,omitempty"`
	FileSize        *int64     `db:"file_size"           json:"fileSize,omitempty"`
	UploadedAt      *time.Time `db:"uploaded_at"         json:"uploadedAt,omitempty"`
	Notes           *string    `db:"notes"               json:"notes,omitempty"`
	FileObjectKey   *string    `db:"file_object_key"            json:"objectKey,omitempty"`
	// Berita acara and refund note.
	CancelDocKey     *string `db:"cancel_doc_key" json:"cancelDocKey,omitempty"`
	CancelRefundNote *string `db:"cancel_refund_note" json:"cancelRefundNote,omitempty"`
	DiscountPct      string  `db:"discount_pct"        json:"discountPct,omitempty"`
	// Set means steps, percent 0.
	DiscountSteps []validate.DiscountStep `db:"discount_steps" json:"discountSteps,omitempty"`
	// PPN 12% or none, set in Ubah PO.
	PPNEnabled bool `db:"ppn_enabled" json:"ppnEnabled"`
	// Shipping billed with PPN or without.
	ShippingPPN bool `db:"shipping_ppn" json:"shippingPpn"`
	// The PO's own terms and client reference.
	PaymentTerms      *string `db:"payment_terms" json:"paymentTerms,omitempty"`
	ClientRefNo       *string `db:"client_ref_no" json:"clientRefNo,omitempty"`
	QuotationTotal    *string `db:"quotation_total"     json:"quotationTotal,omitempty"`
	QuotationSubtotal *string `db:"quotation_subtotal"  json:"quotationSubtotal,omitempty"`
	// From v_po_totals, matching fn_create_invoice.
	PoSubtotal      string    `db:"po_subtotal"         json:"poSubtotal,omitempty"`
	PoProductTotal  string    `db:"po_product_total"     json:"poProductTotal,omitempty"`
	PoTotalProfit   string    `db:"po_total_profit"     json:"poTotalProfit,omitempty"`
	PoOtherTaxBase  string    `db:"po_other_tax_base"   json:"poOtherTaxBase,omitempty"`
	PoPpnAmount     string    `db:"po_ppn_amount"       json:"poPpnAmount,omitempty"`
	PoGrandTotal    string    `db:"po_grand_total"      json:"poGrandTotal,omitempty"`
	PoTotalDiscount string    `db:"po_total_discount"   json:"poTotalDiscount,omitempty"`
	RowVersion      int32     `db:"row_version"         json:"rowVersion"`
	CreatedAt       time.Time `db:"created_at"          json:"createdAt"`
	UpdatedAt       time.Time `db:"updated_at"          json:"updatedAt"`

	// Issued at first download or DELIVERED.
	DeliveryNoteNumber *string `db:"delivery_note_number" json:"deliveryNoteNumber,omitempty"`
	// Day the number issued, WIB.
	DeliveryNoteDate *time.Time `db:"delivery_note_date" json:"deliveryNoteDate,omitempty"`
	// Original DO number, set by re-import only.
	LegacyDnNo *string `db:"legacy_dn_no" json:"legacyDnNo,omitempty"`
	// Live invoice wins over a cancelled invoice.
	InvoiceNo *string `db:"invoice_no" json:"invoiceNo,omitempty"`
	// Ubah PO is refused (fn_po_lines_locked).
	LinesLocked bool `db:"lines_locked" json:"linesLocked"`

	// The PO's own narahubung, read by id.
	ContactID    *int64  `db:"contact_id"    json:"contactId,omitempty"`
	ContactName  *string `db:"contact_name"  json:"contactName,omitempty"`
	ContactEmail *string `db:"contact_email" json:"contactEmail,omitempty"`
	ContactPhone *string `db:"contact_phone" json:"contactPhone,omitempty"`
	// Contact country, printed before phone.
	ContactDialCode *string `db:"contact_dial_code" json:"contactDialCode,omitempty"`

	// Moves the caller may offer from Status.
	AllowedTransitions []Transition `db:"-" json:"allowedTransitions"`
}

// PO line snapshot row.
type PurchaseOrderItem struct {
	ID              int64   `db:"id"                 json:"id"`
	PoID            int64   `db:"po_id"              json:"poId"`
	QuotationItemID *int64  `db:"quotation_item_id"  json:"quotationItemId,omitempty"`
	LineNumber      int16   `db:"line_number"        json:"lineNumber"`
	ItemType        string  `db:"item_type"          json:"itemType"`
	OfferedItemID   *int64  `db:"offered_item_id"    json:"offeredItemId,omitempty"`
	ItemCode        *string `db:"item_code"          json:"itemCode,omitempty"`
	ItemName        string  `db:"item_name"          json:"itemName"`
	Qty             string  `db:"qty"                json:"qty"`
	UnitID          *int16  `db:"unit_id"            json:"unitId,omitempty"`
	UnitCode        *string `db:"unit_code"          json:"unitCode,omitempty"`
	SellingPrice    string  `db:"selling_price"      json:"sellingPrice,omitempty"`
	CostPrice       *string `db:"cost_price"         json:"costPrice,omitempty"`
	Subtotal        string  `db:"subtotal"           json:"subtotal,omitempty"`
	TotalSelling    string  `db:"total_selling"      json:"totalSelling,omitempty"`
	ProfitAmount    *string `db:"profit_amount"      json:"profitAmount,omitempty"`
	ShipDestination *string `db:"ship_destination"   json:"shipDestination,omitempty"`
	ShippingDays    *int    `db:"shipping_days"      json:"shippingDays,omitempty"`
	IsAvailable     bool    `db:"is_available"       json:"isAvailable"`
	// Supplying vendor from the line's own link.
	VendorProductID *int64  `db:"vendor_product_id" json:"vendorProductId,omitempty"`
	VendorID        *int64  `db:"vendor_id"         json:"vendorId,omitempty"`
	VendorName      *string `db:"vendor_name"       json:"vendorName,omitempty"`
	// Where the vendor sells this product.
	ProductURL *string `db:"product_url"       json:"productUrl,omitempty"`
	// Delivery note Notes cell, nil until saved.
	DnNote *string `db:"dn_note" json:"dnNote,omitempty"`
	// Note before any save, never stored.
	DnNoteDefault string `db:"-" json:"dnNoteDefault,omitempty"`
	// The vendor's own shop (Link Toko)
	VendorStoreURL *string `db:"vendor_store_url" json:"vendorStoreUrl,omitempty"`
	// The client's request, as on its PO.
	RequestedName *string `db:"requested_name" json:"requestedName,omitempty"`
	// Pengiriman may cost 0.
	OfferedKind   *string `db:"offered_kind" json:"offeredKind,omitempty"`
	RequestedImpa *string `db:"requested_impa" json:"requestedImpa,omitempty"`
}

type ChangeStatusRequest struct {
	Status Status `json:"status"`
	// Required for CANCELLED.
	Note string `json:"note,omitempty"`
}

// StatusHistoryEntry mirrors po_status_history.
type StatusHistoryEntry struct {
	ID            int64     `db:"id"          json:"id"`
	FromStatus    *Status   `db:"from_status" json:"fromStatus,omitempty"`
	ToStatus      Status    `db:"to_status"   json:"toStatus"`
	Note          *string   `db:"note"        json:"note,omitempty"`
	ChangedBy     int64     `db:"changed_by"  json:"changedBy"`
	ChangedByName string    `db:"changed_by_name" json:"changedByName"`
	ChangedAt     time.Time `db:"changed_at"  json:"changedAt"`
}

type UpdateFileRequest struct {
	FileName  string `json:"fileName"`
	FileSize  int64  `json:"fileSize"`
	ObjectKey string `json:"objectKey"`
}

// UpdateDeliveryNoteRequest changes only the rows sent.
type UpdateDeliveryNoteRequest struct {
	Notes []DeliveryNoteLineNote `json:"notes"`
}

type DeliveryNoteLineNote struct {
	// A product line of this PO.
	LineID int64  `json:"lineId"`
	Note   string `json:"note"`
}

type UpdateDetailsRequest struct {
	PoNumber string `json:"poNumber"`
	PoDate   string `json:"poDate"` // YYYY-MM-DD
}

// ChangeClientRequest moves the PO to another client.
type ChangeClientRequest struct {
	ClientID  int64  `json:"clientId"`
	ContactID *int64 `json:"contactId,omitempty"`
}

// PO direct edit payload.
type UpdateItemsRequest struct {
	DiscountPct string `json:"discountPct"`
	// Absent means percent mode
	DiscountSteps   []validate.DiscountStep `json:"discountSteps,omitempty"`
	Notes           *string                 `json:"notes,omitempty"`
	ShippingAddress *string                 `json:"shippingAddress,omitempty"`
	ShippingDays    *int                    `json:"shippingDays,omitempty"`
	ShippingCost    *string                 `json:"shippingCost,omitempty"`
	// Absent keeps the stored choice
	ShippingPPN *bool `json:"shippingPpn,omitempty"`
	// Absent keeps, set by price setters.
	PPNEnabled *bool `json:"ppnEnabled,omitempty"`
	// Absent keeps, blank clears.
	PaymentTerms *string           `json:"paymentTerms,omitempty"`
	ClientRefNo  *string           `json:"clientRefNo,omitempty"`
	Items        []UpdateItemsLine `json:"items"`
}

type UpdateItemsLine struct {
	// The stored PO line, absent on new.
	ID              *int64  `json:"id,omitempty"`
	QuotationItemID *int64  `json:"quotationItemId,omitempty"`
	OfferedItemID   *int64  `json:"offeredItemId,omitempty"`
	ItemName        string  `json:"itemName"`
	ItemCode        *string `json:"itemCode,omitempty"`
	// Absent keeps the stored request.
	RequestedName   *string `json:"requestedName,omitempty"`
	RequestedImpa   *string `json:"requestedImpa,omitempty"`
	Qty             string  `json:"qty"`
	UnitID          *int16  `json:"unitId,omitempty"`
	SellingPrice    string  `json:"sellingPrice,omitempty"` // Omitted by a role setting no price.
	CostPrice       *string `json:"costPrice,omitempty"`
	IsAvailable     *bool   `json:"isAvailable,omitempty"`
	ShipDestination *string `json:"shipDestination,omitempty"`
	// VendorProductID must link OfferedItemID.
	VendorProductID *int64 `json:"vendorProductId,omitempty"`
	VendorID        *int64 `json:"vendorId,omitempty"`
	// Absent keeps the Link Produk, blank clears.
	ProductURL *string `json:"productUrl,omitempty"`
}

type ListFilter struct {
	Q        string
	Statuses []string
	DateFrom *time.Time
	DateTo   *time.Time
	MinTotal *string
	MaxTotal *string
	SortBy   string
	SortDir  string
	Limit    int
	Offset   int
}

type ListResult struct {
	Rows  []PurchaseOrder
	Total int64
}

// DeliveryNoteNumberResponse names the issued note.
type DeliveryNoteNumberResponse struct {
	DeliveryNoteNumber string `json:"deliveryNoteNumber"`
}

// UpdatedResponse carries the new version.
type UpdatedResponse struct {
	ID         int64 `json:"id"`
	RowVersion int32 `json:"rowVersion"`
}
