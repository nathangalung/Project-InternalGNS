package quotations

import (
	"encoding/json"
	"time"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

// Quotation mirrors the quotations header.
type Quotation struct {
	ID          int64  `db:"id"                  json:"id"`
	QuotationNo string `db:"quotation_no"        json:"quotationNo"`
	// Number first issued under, set by re-import.
	LegacyNo          *string `db:"legacy_no"           json:"legacyNo,omitempty"`
	Version           int16   `db:"version"             json:"version"`
	CompanyClientID   int64   `db:"company_client_id"   json:"companyClientId"`
	CompanyClientName string  `db:"company_client_name" json:"companyClientName"`
	ContactID         *int64  `db:"contact_id"          json:"contactId,omitempty"`
	ContactName       *string `db:"contact_name"        json:"contactName,omitempty"`
	ClientRefNo       *string `db:"client_ref_no"       json:"clientRefNo,omitempty"`
	VesselName        *string `db:"vessel_name"         json:"vesselName,omitempty"`
	Status            Status  `db:"status"              json:"status"`
	PaymentTerms      *string `db:"payment_terms"       json:"paymentTerms,omitempty"`
	ValidityDays      *int    `db:"validity_days"       json:"validityDays,omitempty"`
	DiscountPct       string  `db:"discount_pct"        json:"discountPct,omitempty"`
	// Set means steps, percent 0.
	DiscountSteps []validate.DiscountStep `db:"discount_steps" json:"discountSteps,omitempty"`
	TotalProduk   string                  `db:"total_produk"        json:"totalProduk,omitempty"`
	Total         string                  `db:"total"               json:"total,omitempty"`
	TotalDiscount string                  `db:"total_discount"      json:"totalDiscount,omitempty"`
	Subtotal      string                  `db:"subtotal"            json:"subtotal,omitempty"`
	DppNilaiLain  string                  `db:"dpp_nilai_lain"      json:"dppNilaiLain,omitempty"`
	PpnAmount     string                  `db:"ppn_amount"          json:"ppnAmount,omitempty"`
	GrandTotal    string                  `db:"grand_total"         json:"grandTotal,omitempty"`
	Notes         *string                 `db:"notes"               json:"notes,omitempty"`
	// With PPN 12% or without.
	PPNEnabled bool `db:"ppn_enabled" json:"ppnEnabled"`
	// Shipping billed with PPN or without.
	ShippingPPN bool      `db:"shipping_ppn" json:"shippingPpn"`
	RowVersion  int32     `db:"row_version"         json:"rowVersion"`
	CreatedAt   time.Time `db:"created_at"          json:"createdAt"`
	UpdatedAt   time.Time `db:"updated_at"          json:"updatedAt"`
}

// QuotationItem mirrors quotation_items.
type QuotationItem struct {
	ID              int64   `db:"id"                  json:"id"`
	QuotationID     int64   `db:"quotation_id"        json:"quotationId"`
	LineNumber      int16   `db:"line_number"         json:"lineNumber"`
	ItemType        string  `db:"item_type"           json:"itemType"` // product | shipping
	RequestedItemID *int64  `db:"requested_item_id"   json:"requestedItemId,omitempty"`
	RequestedImpa   *string `db:"requested_impa"      json:"requestedImpa,omitempty"`
	RequestedName   string  `db:"requested_name"      json:"requestedName"`
	OfferedItemID   *int64  `db:"offered_item_id"     json:"offeredItemId,omitempty"`
	OfferedName     *string `db:"offered_name"        json:"offeredName,omitempty"`
	OfferedImpa     *string `db:"offered_impa"        json:"offeredImpa,omitempty"`
	// Pengiriman may cost 0.
	OfferedKind     *string `db:"offered_kind" json:"offeredKind,omitempty"`
	VendorProductID *int64  `db:"vendor_product_id"   json:"vendorProductId,omitempty"`
	VendorID        *int64  `db:"vendor_id"           json:"vendorId,omitempty"`
	VendorName      *string `db:"vendor_name"         json:"vendorName,omitempty"`
	// Where the vendor sells it (Link Produk)
	ProductURL *string `db:"product_url"         json:"productUrl,omitempty"`
	// The vendor's own shop (Link Toko)
	VendorStoreURL  *string `db:"vendor_store_url" json:"vendorStoreUrl,omitempty"`
	Qty             string  `db:"qty"                 json:"qty"`
	UnitID          *int16  `db:"unit_id"             json:"unitId,omitempty"`
	SellingPrice    string  `db:"selling_price"       json:"sellingPrice,omitempty"`
	CostPrice       *string `db:"cost_price"          json:"costPrice,omitempty"`
	DiscountPct     string  `db:"discount_pct"        json:"discountPct,omitempty"`
	TotalSelling    string  `db:"total_selling"       json:"totalSelling,omitempty"`
	DiscountAmount  string  `db:"discount_amount"     json:"discountAmount,omitempty"`
	Subtotal        string  `db:"subtotal"            json:"subtotal,omitempty"`
	IsAvailable     bool    `db:"is_available"        json:"isAvailable"`
	IsChecked       bool    `db:"is_checked"          json:"isChecked"`
	ShipDestination *string `db:"ship_destination"    json:"shipDestination,omitempty"`
	ShippingDays    *int    `db:"shipping_days"       json:"shippingDays,omitempty"`
}

// StatusHistoryEntry mirrors quotation_status_history.
type StatusHistoryEntry struct {
	ID         int64     `db:"id"           json:"id"`
	FromStatus *Status   `db:"from_status"  json:"fromStatus,omitempty"`
	ToStatus   Status    `db:"to_status"    json:"toStatus"`
	Note       *string   `db:"note"         json:"note,omitempty"`
	ChangedBy  *int64    `db:"changed_by"   json:"changedBy"` // nil: no acting user
	ChangedAt  time.Time `db:"changed_at"   json:"changedAt"`
}

// Quotation detail response.
type QuotationDetail struct {
	Quotation
	Items              []QuotationItem      `json:"items"`
	History            []StatusHistoryEntry `json:"history"`
	AllowedTransitions []Transition         `json:"allowedTransitions"`
	CanRevise          bool                 `json:"canRevise"`
	// The chosen contact's own email and phone
	ContactEmail    *string `json:"contactEmail,omitempty"`
	ContactPhone    *string `json:"contactPhone,omitempty"`
	ContactDialCode *string `json:"contactDialCode,omitempty"`
	// Parts other users are editing now
	Locks []EditLock `json:"locks"`
}

// RevisionRow is one revision chain link.
type RevisionRow struct {
	ID          int64     `db:"id"            json:"id"`
	ParentID    *int64    `db:"parent_id"     json:"parentId,omitempty"`
	QuotationNo string    `db:"quotation_no"  json:"quotationNo"`
	Version     int16     `db:"version"       json:"version"`
	Status      Status    `db:"status"        json:"status"`
	GrandTotal  string    `db:"grand_total"   json:"grandTotal,omitempty"`
	TotalProduk string    `db:"total_produk"  json:"totalProduk,omitempty"`
	CreatedAt   time.Time `db:"created_at"    json:"createdAt"`
	UpdatedAt   time.Time `db:"updated_at"    json:"updatedAt"`
}

// List row shape.
type ListRow struct {
	ID              int64     `db:"id"                json:"id"`
	QuotationNo     string    `db:"quotation_no"      json:"quotationNo"`
	LegacyNo        *string   `db:"legacy_no"         json:"legacyNo,omitempty"`
	Version         int16     `db:"version"           json:"version"`
	CompanyClientID int64     `db:"company_client_id" json:"companyClientId"`
	CompanyName     string    `db:"company_name"      json:"companyName"`
	Status          Status    `db:"status"            json:"status"`
	GrandTotal      string    `db:"grand_total"       json:"grandTotal,omitempty"`
	Subtotal        string    `db:"subtotal"          json:"subtotal,omitempty"`
	TotalDiscount   string    `db:"total_discount"    json:"totalDiscount,omitempty"`
	TotalHargaBeli  string    `db:"total_harga_beli"  json:"totalHargaBeli,omitempty"`
	ProductCount    int64     `db:"product_count"     json:"productCount"`
	CreatedAt       time.Time `db:"created_at"        json:"createdAt"`
	// The export's breakdown, never sent
	TotalProduk   string `db:"total_produk"   json:"-"`
	ShippingTotal string `db:"shipping_total" json:"-"`
	PpnAmount     string `db:"ppn_amount"     json:"-"`
	PPNEnabled    bool   `db:"ppn_enabled"    json:"-"`
	ShippingPPN   bool   `db:"shipping_ppn"   json:"-"`
}

// ListResult wraps rows with total.
type ListResult struct {
	Rows  []ListRow `json:"rows"`
	Total int64     `json:"total"`
}

// Stats counts per status.
type StatusCount struct {
	Status Status `db:"status" json:"status"`
	Label  string `db:"-"      json:"label"`
	Count  int64  `db:"count"  json:"count"`
}

// One line item input.
type CreateItem struct {
	RequestedItemID *int64  `json:"requestedItemId,omitempty"`
	RequestedImpa   *string `json:"requestedImpa,omitempty"`
	RequestedName   string  `json:"requestedName"`
	OfferedItemID   *int64  `json:"offeredItemId,omitempty"`
	VendorProductID *int64  `json:"vendorProductId,omitempty"`
	// VendorID names a vendor not linked yet
	VendorID *int64 `json:"vendorId,omitempty"`
	Qty      string `json:"qty"` // numeric as string
	// UnitID 0 stores no unit.
	UnitID            int16   `json:"unitId,omitempty"`
	SellingPrice      string  `json:"sellingPrice,omitempty"` // omitted by roles setting no price
	CostPrice         *string `json:"costPrice,omitempty"`
	UpdateVendorPrice bool    `json:"updateVendorPrice,omitempty"`
	ShipDestination   *string `json:"shipDestination,omitempty"`
	DueDate           *string `json:"dueDate,omitempty"` // YYYY-MM-DD
	// IsAvailable false marks Tidak Ditawarkan
	IsAvailable *bool `json:"isAvailable,omitempty"`
	// ProductURL sets Link Produk, blank clears it.
	ProductURL *string `json:"productUrl,omitempty"`
	// IsChecked false asks a person.
	IsChecked *bool `json:"isChecked,omitempty"`
}

// Create quotation body.
type CreateRequest struct {
	CompanyClientID int64   `json:"companyClientId"`
	ContactID       *int64  `json:"contactId,omitempty"`
	ClientRefNo     *string `json:"clientRefNo,omitempty"`
	VesselName      *string `json:"vesselName,omitempty"`
	PaymentTerms    *string `json:"paymentTerms,omitempty"`
	ValidityDays    *int    `json:"validityDays,omitempty"`
	DiscountPct     string  `json:"discountPct"` // 0 to 100
	// Absent means percent mode
	DiscountSteps   []validate.DiscountStep `json:"discountSteps,omitempty"`
	ShippingAddress *string                 `json:"shippingAddress,omitempty"`
	ShippingDays    *int                    `json:"shippingDays,omitempty"`
	ShippingCost    *string                 `json:"shippingCost,omitempty"` // numeric as string
	Items           []CreateItem            `json:"items"`
	Notes           *string                 `json:"notes,omitempty"`
	Status          *Status                 `json:"status,omitempty"` // defaults to draft
	// Absent means with PPN
	PPNEnabled *bool `json:"ppnEnabled,omitempty"`
	// Absent means taxed shipping
	ShippingPPN *bool `json:"shippingPpn,omitempty"`
}

// Update quotation body.
type UpdateRequest struct {
	ClientRefNo  *string `json:"clientRefNo,omitempty"`
	VesselName   *string `json:"vesselName,omitempty"`
	PaymentTerms *string `json:"paymentTerms,omitempty"`
	ValidityDays *int    `json:"validityDays,omitempty"`
	DiscountPct  string  `json:"discountPct"`
	// Absent means percent mode
	DiscountSteps   []validate.DiscountStep `json:"discountSteps,omitempty"`
	ShippingAddress *string                 `json:"shippingAddress,omitempty"`
	ShippingDays    *int                    `json:"shippingDays,omitempty"`
	ShippingCost    *string                 `json:"shippingCost,omitempty"`
	Items           []CreateItem            `json:"items"`
	Notes           *string                 `json:"notes,omitempty"`
	// Absent keeps the stored choice
	PPNEnabled *bool `json:"ppnEnabled,omitempty"`
	// Absent keeps the stored choice
	ShippingPPN *bool `json:"shippingPpn,omitempty"`
}

// Change status body.
type ChangeStatusRequest struct {
	Status Status  `json:"status"` // a key of Transitions
	Note   *string `json:"note,omitempty"`
}

// SendRequest carries an optional note.
type SendRequest struct {
	Note *string `json:"note,omitempty"`
}

// ReviseRequest carries an optional note.
type ReviseRequest struct {
	Note *string `json:"note,omitempty"`
}

// Change contact body.
type ChangeContactRequest struct {
	ContactID int64 `json:"contactId"`
}

// ChangeClientRequest moves a draft to a client.
type ChangeClientRequest struct {
	ClientID  int64  `json:"clientId"`
	ContactID *int64 `json:"contactId,omitempty"`
}

// dbItem mirrors fn_create_quotation keys.
type dbItem struct {
	RequestedItemID   *int64  `json:"requested_item_id,omitempty"`
	RequestedImpa     *string `json:"requested_impa,omitempty"`
	RequestedName     string  `json:"requested_name"`
	OfferedItemID     *int64  `json:"offered_item_id,omitempty"`
	VendorProductID   *int64  `json:"vendor_product_id,omitempty"`
	VendorID          *int64  `json:"vendor_id,omitempty"`
	Qty               string  `json:"qty"`
	UnitID            int16   `json:"unit_id,omitempty"`
	SellingPrice      string  `json:"selling_price"`
	CostPrice         *string `json:"cost_price,omitempty"`
	UpdateVendorPrice bool    `json:"update_vendor_price"`
	ShipDestination   *string `json:"ship_destination,omitempty"`
	DueDate           *string `json:"due_date,omitempty"`
	IsAvailable       *bool   `json:"is_available,omitempty"`
	ProductURL        *string `json:"product_url,omitempty"`
	IsChecked         *bool   `json:"is_checked,omitempty"`
}

// itemsToJSONB serializes items for fn_create_quotation.
func itemsToJSONB(items []CreateItem) ([]byte, error) {
	out := make([]dbItem, len(items))
	for i, it := range items {
		out[i] = dbItem(it)
	}
	return json.Marshal(out)
}

// CreatedResponse names the new quotation.
type CreatedResponse struct {
	ID int64 `json:"id"`
}

// UpdatedResponse carries the new version.
type UpdatedResponse struct {
	ID         int64 `json:"id"`
	RowVersion int32 `json:"rowVersion"`
}

// EditLock is one claimed part.
type EditLock struct {
	Part      string    `db:"part"       json:"part"`
	UserID    int64     `db:"user_id"    json:"userId"`
	UserName  string    `db:"user_name"  json:"userName"`
	ExpiresAt time.Time `db:"expires_at" json:"expiresAt"`
}

// LockRequest claims a part.
type LockRequest struct {
	Part string `json:"part"`
}

// LockResponse says until when.
type LockResponse struct {
	Part      string    `json:"part"`
	ExpiresAt time.Time `json:"expiresAt"`
}

// AddLinesRequest adds product lines.
type AddLinesRequest struct {
	Items []CreateItem `json:"items"`
}

// AddLinesResponse names the new lines.
type AddLinesResponse struct {
	IDs []int64 `json:"ids"`
}

// LineOfferRequest toggles Tidak Ditawarkan.
type LineOfferRequest struct {
	IsAvailable bool `json:"isAvailable"`
}

// LineCheckRequest marks a line checked.
type LineCheckRequest struct {
	IsChecked bool `json:"isChecked"`
}

// HeaderRequest saves the header part.
type HeaderRequest struct {
	ClientRefNo  *string `json:"clientRefNo,omitempty"`
	VesselName   *string `json:"vesselName,omitempty"`
	PaymentTerms *string `json:"paymentTerms,omitempty"`
	ValidityDays *int    `json:"validityDays,omitempty"`
	DiscountPct  string  `json:"discountPct"`
	// Absent means percent mode
	DiscountSteps   []validate.DiscountStep `json:"discountSteps,omitempty"`
	ShippingAddress *string                 `json:"shippingAddress,omitempty"`
	ShippingDays    *int                    `json:"shippingDays,omitempty"`
	ShippingCost    *string                 `json:"shippingCost,omitempty"`
	Notes           *string                 `json:"notes,omitempty"`
	// Absent keeps the stored choice
	PPNEnabled *bool `json:"ppnEnabled,omitempty"`
	// Absent keeps the stored choice
	ShippingPPN *bool `json:"shippingPpn,omitempty"`
}
