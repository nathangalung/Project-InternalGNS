package items

import (
	"time"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
)

type Item struct {
	ID             int64     `db:"id"               json:"id"`
	Name           string    `db:"name"             json:"name"`
	IMPACode       *string   `db:"impa_code"        json:"impaCode,omitempty"`
	DefaultUnitID  *int16    `db:"default_unit_id"  json:"defaultUnitId,omitempty"`
	Description    *string   `db:"description"      json:"description,omitempty"`
	IsActive       bool      `db:"is_active"        json:"isActive"`
	CreatedAt      time.Time `db:"created_at"       json:"createdAt"`
	UpdatedAt      time.Time `db:"updated_at"       json:"updatedAt"`
	ImageObjectKey *string   `db:"image_object_key" json:"imageObjectKey,omitempty"`
	Kind           string    `db:"kind"             json:"kind"`
}

// MaxItemImages matches fn_item_image_add's cap.
const MaxItemImages = 8

// ItemImage is one gallery photo.
type ItemImage struct {
	ID          int64  `db:"id"         json:"id"`
	ObjectKey   string `db:"object_key" json:"objectKey"`
	IsCover     bool   `db:"is_cover"   json:"isCover"`
	DownloadURL string `db:"-"          json:"downloadUrl"`
}

// ItemGallery lists photos, cover first.
type ItemGallery struct {
	Max    int         `json:"max"`
	Images []ItemImage `json:"images"`
}

type ListFilter struct {
	Q        string
	IsActive *bool
	UnitID   *int16
	SortBy   string
	SortDir  string
	Limit    int
	Offset   int
}

type ListResult struct {
	Rows  []Item
	Total int64
}

// Mirrors fn_search_items return.
type SearchResult struct {
	ID            int64   `db:"id"               json:"id"`
	Name          string  `db:"name"             json:"name"`
	IMPACode      *string `db:"impa_code"        json:"impaCode,omitempty"`
	DefaultUnitID *int16  `db:"default_unit_id"  json:"defaultUnitId,omitempty"`
	Score         float32 `db:"score"            json:"score"`
	MatchTier     string  `db:"match_tier"       json:"matchTier"`
}

// vendor_product joined with vendor.
type VendorForItem struct {
	VendorProductID int64   `db:"vendor_product_id"  json:"vendorProductId"`
	VendorID        int64   `db:"vendor_id"          json:"vendorId"`
	VendorName      string  `db:"vendor_name"        json:"vendorName"`
	VendorSKU       *string `db:"vendor_sku"         json:"vendorSku,omitempty"`
	CostPrice       *string `db:"cost_price"         json:"costPrice,omitempty"`
	ProductURL      *string `db:"product_url"        json:"productUrl,omitempty"`
	LastQuotedAt    *string `db:"last_quoted_at"     json:"lastQuotedAt,omitempty"`
	// The vendor's own shop (Link Toko)
	VendorStoreURL *string `db:"vendor_store_url" json:"vendorStoreUrl,omitempty"`
	// Price older than limit
	PriceExpired bool `db:"price_expired" json:"priceExpired"`
}

// Mirrors fn_suggest_selling_prices return.
type PriceHistory struct {
	QuotationNo   string  `db:"quotation_no"    json:"quotationNo"`
	QuotationDate string  `db:"quotation_date"  json:"quotationDate"` // timestamp cast to text
	ClientName    string  `db:"client_name"     json:"clientName"`
	Qty           string  `db:"qty"             json:"qty"`
	CostPrice     *string `db:"cost_price"      json:"costPrice,omitempty"`
	SellingPrice  string  `db:"selling_price"   json:"sellingPrice,omitempty"`
	ProfitPct     *string `db:"profit_pct"      json:"profitPct,omitempty"`
}

type CreateItemRequest struct {
	Name          string  `json:"name"`
	IMPACode      *string `json:"impaCode"`
	DefaultUnitID *int16  `json:"defaultUnitId"`
	Description   *string `json:"description"`
	IsActive      *bool   `json:"isActive"`       // nil defaults to true
	Kind          *string `json:"kind,omitempty"` // nil is goods
}

type UpdateItemRequest struct {
	Name          string  `json:"name"`
	IMPACode      *string `json:"impaCode"`
	DefaultUnitID *int16  `json:"defaultUnitId"`
	Description   *string `json:"description"`
	IsActive      bool    `json:"isActive"`
	Kind          *string `json:"kind,omitempty"` // nil keeps stored
}

// RenameItemRequest changes only the name.
type RenameItemRequest struct {
	Name string `json:"name"`
}

// IMPAHolder is the active product holding it.
type IMPAHolder struct {
	ID            int64  `db:"id"              json:"id"`
	Name          string `db:"name"            json:"name"`
	IMPACode      string `db:"impa_code"       json:"impaCode"`
	DefaultUnitID *int16 `db:"default_unit_id" json:"defaultUnitId,omitempty"`
}

// IMPATakenProblem is the 422 naming the holder.
type IMPATakenProblem struct {
	httperr.Error
	IMPAHolder *IMPAHolder `json:"impaHolder,omitempty"`
}

// IMPATakenCode tags the refusal.
const IMPATakenCode = "impa_taken"

// AddVendorToItemRequest relinks, keeping absent fields.
type AddVendorToItemRequest struct {
	VendorID   int64              `json:"vendorId"`
	VendorSKU  httpx.OptionalText `json:"vendorSku"`
	CostPrice  *string            `json:"costPrice"`
	ProductURL httpx.OptionalText `json:"productUrl"`
}

// Result row from items.match_with_vendor_by_ids.
type MatchedItemWithVendor struct {
	ItemID          int64   `db:"item_id"            json:"itemId"`
	ItemName        string  `db:"item_name"          json:"itemName"`
	IMPACode        *string `db:"impa_code"          json:"impaCode,omitempty"`
	DefaultUnitID   *int16  `db:"default_unit_id"    json:"defaultUnitId,omitempty"`
	DefaultUnitCode *string `db:"default_unit_code"  json:"defaultUnitCode,omitempty"`
	VendorProductID *int64  `db:"vendor_product_id"  json:"vendorProductId,omitempty"`
	VendorID        *int64  `db:"vendor_id"          json:"vendorId,omitempty"`
	VendorName      *string `db:"vendor_name"        json:"vendorName,omitempty"`
	CostPrice       *string `db:"cost_price"         json:"costPrice,omitempty"`
}

// MatchRowInput is one uploaded xlsx row.
type MatchRowInput struct {
	IMPACode string  `json:"impaCode"`
	Name     string  `json:"name"`
	Qty      float64 `json:"qty"`
	Unit     string  `json:"unit"`
}

// Per-row response for batch match.
type MatchRowResult struct {
	Index      int                    `json:"index"`
	Requested  MatchRowInput          `json:"requested"`
	Matched    *MatchedItemWithVendor `json:"matched,omitempty"`
	Confidence float32                `json:"confidence"`
	Source     string                 `json:"source"` // HISTORY, IMPA_EXACT, LEARNED_*, CATALOG_*, CREATED, NONE
	// Review explains a doubtful pick.
	Review string `json:"review,omitempty"`
	// NewName is the name to create.
	NewName string `json:"newName,omitempty"`
}

type MatchRowsRequest struct {
	Rows       []MatchRowInput `json:"rows"`
	MinScore   *float32        `json:"minScore,omitempty"`   // default 0.5, else within (0, 1]
	AutoCreate bool            `json:"autoCreate,omitempty"` // create catalog item for no-match rows
	// ClientID ranks its offers first.
	ClientID *int64 `json:"clientId,omitempty"`
}

type MatchRowsResponse struct {
	Rows []MatchRowResult `json:"rows"`
}

// VendorOfferHit mirrors items.search_vendor_offers row.
type VendorOfferHit struct {
	ItemID     int64   `db:"item_id"     json:"itemId"`
	VendorID   int64   `db:"vendor_id"   json:"vendorId"`
	VendorName string  `db:"vendor_name" json:"vendorName"`
	VendorSKU  *string `db:"vendor_sku"  json:"vendorSku,omitempty"`
	Score      float32 `db:"score"       json:"score"`
}

// RequestHistoryHit mirrors items.search_request_history row.
type RequestHistoryHit struct {
	ItemID      int64   `db:"item_id"      json:"itemId"`
	RequestText string  `db:"request_text" json:"requestText"`
	MatchCount  int32   `db:"match_count"  json:"matchCount"`
	Score       float32 `db:"score"        json:"score"`
}

// AdvancedSearchHit is one merged, tier-labelled hit.
type AdvancedSearchHit struct {
	ID             int64    `json:"id"`
	Name           string   `json:"name"`
	IMPACode       *string  `json:"impaCode,omitempty"`
	DefaultUnitID  *int16   `json:"defaultUnitId,omitempty"`
	IsActive       bool     `json:"isActive"` // real catalog flag, not the filter
	Score          float32  `json:"score"`
	Tier           string   `json:"tier"`  // ITEM_AUTO, VENDOR_OFFER, ITEM_SUGGESTED, REQUEST_HISTORY, ITEM_FUZZY
	Tiers          []string `json:"tiers"` // all tiers that contributed to this hit
	VendorID       *int64   `json:"vendorId,omitempty"`
	VendorName     *string  `json:"vendorName,omitempty"`
	VendorSKU      *string  `json:"vendorSku,omitempty"`
	RequestText    *string  `json:"requestText,omitempty"`
	ImageObjectKey *string  `json:"imageObjectKey,omitempty"`
	// Balances above zero, qty only
	Stock []StockHint `json:"stock,omitempty"`
}

// AdvancedSearchResponse wraps hits and per-tier counts.
type AdvancedSearchResponse struct {
	Query  string              `json:"query"`
	Total  int                 `json:"total"`
	Hits   []AdvancedSearchHit `json:"hits"`
	Counts map[string]int      `json:"counts"` // tier -> count
}

// Recommendation holds line defaults, absent when none.
type Recommendation struct {
	ItemID int64 `db:"item_id" json:"itemId"`
	// Asked unit, and its product
	UnitID          *int16  `db:"unit_id"           json:"unitId,omitempty"`
	OfferItemID     int64   `db:"offer_item_id"     json:"offerItemId"`
	VendorProductID *int64  `db:"vendor_product_id" json:"vendorProductId,omitempty"`
	VendorID        *int64  `db:"vendor_id"         json:"vendorId,omitempty"`
	VendorName      *string `db:"vendor_name"       json:"vendorName,omitempty"`
	CostPrice       *string `db:"cost_price"        json:"costPrice,omitempty"`
	SellingPrice    *string `db:"selling_price"     json:"sellingPrice,omitempty"`
	// Cost came from this purchase
	PurchasedOn *string `db:"purchased_on" json:"purchasedOn,omitempty"`
	// Expired price date, else empty
	CostExpiredOn    *string     `db:"cost_expired_on"    json:"costExpiredOn,omitempty"`
	SellingExpiredOn *string     `db:"selling_expired_on" json:"sellingExpiredOn,omitempty"`
	Stock            []StockHint `db:"stock"              json:"stock,omitempty"`
	// Product's unit when another asked
	ProductUnitCode *string `db:"product_unit_code" json:"productUnitCode,omitempty"`
	// Median of other vendors
	UsualCost *string `db:"usual_cost" json:"usualCost,omitempty"`
	// Pengiriman may cost 0.
	Kind string `db:"kind" json:"kind"`
}

// StockHint is a positive balance.
type StockHint struct {
	UnitID   int16   `json:"unitId"`
	UnitCode string  `json:"unitCode"`
	Qty      string  `json:"qty"`
	AvgCost  *string `json:"avgCost,omitempty"`
}

// RecentQuotationCount caps the product's quotation list.
const RecentQuotationCount = 5

// ItemQuotation is a quotation line offering it.
type ItemQuotation struct {
	LineID        int64     `db:"line_id"        json:"lineId"`
	QuotationID   int64     `db:"quotation_id"   json:"quotationId"`
	QuotationNo   string    `db:"quotation_no"   json:"quotationNo"`
	QuotationDate time.Time `db:"quotation_date" json:"quotationDate"`
	Status        string    `db:"status"         json:"status"`
	ClientID      int64     `db:"client_id"      json:"clientId"`
	ClientName    string    `db:"client_name"    json:"clientName"`
	ContactName   *string   `db:"contact_name"   json:"contactName,omitempty"`
	VendorID      *int64    `db:"vendor_id"      json:"vendorId,omitempty"`
	VendorName    *string   `db:"vendor_name"    json:"vendorName,omitempty"`
	Qty           string    `db:"qty"            json:"qty"`
	CostPrice     *string   `db:"cost_price"     json:"costPrice,omitempty"`
	SellingPrice  string    `db:"selling_price"  json:"sellingPrice,omitempty"`
}

// Item kinds, items_kind_check mirrors.
const (
	KindGoods    = "goods"
	KindService  = "service"
	KindDelivery = "delivery"
)

const msgKindInvalid = "Jenis produk harus Barang, Jasa atau Pengiriman."

// kindError checks an optional kind.
func kindError(k *string) string {
	if k == nil {
		return ""
	}
	switch *k {
	case KindGoods, KindService, KindDelivery:
		return ""
	}
	return msgKindInvalid
}
