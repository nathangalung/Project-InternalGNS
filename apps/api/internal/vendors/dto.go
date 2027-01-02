package vendors

import "time"

// ListFilter for vendors.list query.
type ListFilter struct {
	Q           string
	IsActive    *bool
	CountryName string // matches against vendors.location ILIKE
	MinTotal    *string
	SortBy      string
	SortDir     string
	Limit       int
	Offset      int
}

// ItemPage pages and sorts a vendor's products.
type ItemPage struct {
	Limit, Offset   int
	SortBy, SortDir string
}

// ListResult wraps rows with total.
type ListResult struct {
	Rows  []Vendor
	Total int64
}

// Vendor mirrors vendors table.
type Vendor struct {
	ID            int64     `db:"id"             json:"id"`
	Name          string    `db:"name"           json:"name"`
	Location      *string   `db:"location"       json:"location,omitempty"`
	ContactName   *string   `db:"contact_name"   json:"contactName,omitempty"`
	Phone         *string   `db:"phone"          json:"phone,omitempty"`
	Email         *string   `db:"email"          json:"email,omitempty"`
	IsActive      bool      `db:"is_active"      json:"isActive"`
	CreatedAt     time.Time `db:"created_at"     json:"createdAt"`
	UpdatedAt     time.Time `db:"updated_at"     json:"updatedAt"`
	ProductCount  int64     `db:"product_count"  json:"productCount"`
	TotalPurchase string    `db:"total_purchase" json:"totalPurchase,omitempty"`
	LogoObjectKey *string   `db:"logo_object_key" json:"logoObjectKey,omitempty"`
	// The vendor's own shop (Link Toko)
	StoreURL *string `db:"store_url" json:"storeUrl,omitempty"`
}

// ItemByVendor is a vendor's linked item.
type ItemByVendor struct {
	ItemID       int64   `db:"item_id"        json:"itemId"`
	ItemName     string  `db:"item_name"      json:"itemName"`
	IMPACode     *string `db:"impa_code"      json:"impaCode,omitempty"`
	VendorSKU    *string `db:"vendor_sku"     json:"vendorSku,omitempty"`
	CostPrice    *string `db:"cost_price"     json:"costPrice,omitempty"`
	LastQuotedAt *string `db:"last_quoted_at" json:"lastQuotedAt,omitempty"`
	ProductURL   *string `db:"product_url"    json:"productUrl,omitempty"`
}

// ItemListResult wraps rows with total.
type ItemListResult struct {
	Rows  []ItemByVendor
	Total int64
}

// Blank text stores NULL.
type CreateVendorRequest struct {
	Name        string  `json:"name"`
	ContactName string  `json:"contactName,omitempty"`
	Phone       string  `json:"phone,omitempty"`
	Email       string  `json:"email,omitempty"`
	StoreURL    string  `json:"storeUrl,omitempty"`
	Location    *string `json:"location,omitempty"`
	IsActive    *bool   `json:"isActive,omitempty"` // nil defaults to true
}

// PUT replaces, absent clears.
type UpdateVendorRequest struct {
	Name        string  `json:"name"`
	ContactName string  `json:"contactName,omitempty"`
	Phone       string  `json:"phone,omitempty"`
	Email       string  `json:"email,omitempty"`
	StoreURL    string  `json:"storeUrl,omitempty"`
	Location    *string `json:"location,omitempty"`
	IsActive    bool    `json:"isActive"`
}

// RecentQuotationCount caps the vendor's quotation list.
const RecentQuotationCount = 5

// VendorQuotation is a quotation line via vendor.
type VendorQuotation struct {
	LineID        int64     `db:"line_id"        json:"lineId"`
	QuotationID   int64     `db:"quotation_id"   json:"quotationId"`
	QuotationNo   string    `db:"quotation_no"   json:"quotationNo"`
	QuotationDate time.Time `db:"quotation_date" json:"quotationDate"`
	Status        string    `db:"status"         json:"status"`
	ClientID      int64     `db:"client_id"      json:"clientId"`
	ClientName    string    `db:"client_name"    json:"clientName"`
	ContactName   *string   `db:"contact_name"   json:"contactName,omitempty"`
	ItemID        *int64    `db:"item_id"        json:"itemId,omitempty"`
	ItemName      string    `db:"item_name"      json:"itemName"`
	IMPACode      *string   `db:"impa_code"      json:"impaCode,omitempty"`
}
