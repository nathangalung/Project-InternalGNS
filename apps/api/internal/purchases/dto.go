// Package purchases records seller notas.
package purchases

import "time"

// Status is a purchase state.
type Status string

const (
	StatusOrdered   Status = "ordered"
	StatusShipped   Status = "shipped"
	StatusReceived  Status = "received"
	StatusCancelled Status = "cancelled"
)

// Purchase is one seller nota.
type Purchase struct {
	ID           int64   `db:"id"            json:"id"`
	PurchaseNo   string  `db:"purchase_no"   json:"purchaseNo"`
	VendorID     int64   `db:"vendor_id"     json:"vendorId"`
	VendorName   string  `db:"vendor_name"   json:"vendorName"`
	PurchaseDate string  `db:"purchase_date" json:"purchaseDate"`
	ReceiptNo    *string `db:"receipt_no"    json:"receiptNo,omitempty"`
	// Perkiraan Tiba
	ExpectedDate *string `db:"expected_date" json:"expectedDate,omitempty"`
	ShippingCost string  `db:"shipping_cost" json:"shippingCost"`
	// Sum of line totals
	GoodsTotal string `db:"goods_total" json:"goodsTotal"`
	// PPN on the nota, never cost
	PpnAmount string `db:"ppn_amount" json:"ppnAmount"`
	// Refunds of goods sent back
	ReturnedAmount string `db:"returned_amount" json:"returnedAmount"`
	// Goods, ongkir, PPN, less returns
	Total       string  `db:"total"           json:"total"`
	Notes       *string `db:"notes"           json:"notes,omitempty"`
	Status      Status  `db:"status"          json:"status"`
	StatusLabel string  `db:"status_label"    json:"statusLabel"`
	// Open past Perkiraan Tiba
	Late bool `db:"late" json:"late"`
	// Uploaded nota file
	ReceiptObjectKey *string   `db:"receipt_object_key" json:"receiptObjectKey,omitempty"`
	CancelReason     *string   `db:"cancel_reason"   json:"cancelReason,omitempty"`
	RowVersion       int32     `db:"row_version"     json:"rowVersion"`
	CreatedByName    string    `db:"created_by_name" json:"createdByName"`
	CreatedAt        time.Time `db:"created_at"      json:"createdAt"`
	// Detail only
	Lines []Line `db:"-" json:"lines,omitempty"`
	// Detail and PO reads
	AllowedTransitions []Transition `db:"-" json:"allowedTransitions,omitempty"`
}

// Line is one nota line.
type Line struct {
	ID            int64   `db:"id"             json:"id"`
	ItemID        int64   `db:"item_id"        json:"itemId"`
	ItemName      string  `db:"item_name"      json:"itemName"`
	ItemCode      *string `db:"item_code"      json:"itemCode,omitempty"`
	Kind          string  `db:"kind"           json:"kind"`
	UnitID        int16   `db:"unit_id"        json:"unitId"`
	UnitCode      string  `db:"unit_code"      json:"unitCode"`
	Qty           string  `db:"qty"            json:"qty"`
	UnitPrice     string  `db:"unit_price"     json:"unitPrice"`
	LineTotal     string  `db:"line_total"     json:"lineTotal"`
	ShippingShare string  `db:"shipping_share" json:"shippingShare"`
	// Price plus ongkir, per unit
	LandedUnitCost string `db:"landed_unit_cost" json:"landedUnitCost"`
	// Qty minus po_qty
	StockQty string  `db:"stock_qty" json:"stockQty"`
	PoItemID *int64  `db:"po_item_id" json:"poItemId,omitempty"`
	PoQty    *string `db:"po_qty"     json:"poQty,omitempty"`
	PoID     *int64  `db:"po_id"      json:"poId,omitempty"`
	// Its number on the PO
	PoLineNumber *int16 `db:"po_line_number" json:"poLineNumber,omitempty"`
	// PO routes key on it
	QuotationID *int64  `db:"quotation_id"   json:"quotationId,omitempty"`
	PoNumber    *string `db:"po_number"      json:"poNumber,omitempty"`
	ClientName  *string `db:"client_name"    json:"clientName,omitempty"`
}

// Transition is one allowed move.
type Transition struct {
	To           Status `json:"to"`
	Label        string `json:"label"`
	RequiresNote bool   `json:"requiresNote"`
}

// Input creates or replaces nota.
type Input struct {
	VendorID     int64   `json:"vendorId"`
	PurchaseDate string  `json:"purchaseDate"`
	ExpectedDate *string `json:"expectedDate,omitempty"`
	ReceiptNo    *string `json:"receiptNo,omitempty"`
	ShippingCost string  `json:"shippingCost"`
	// Absent is a nota without PPN
	PpnAmount string      `json:"ppnAmount,omitempty"`
	Notes     *string     `json:"notes,omitempty"`
	Lines     []LineInput `json:"lines"`
}

// LineInput is one nota line.
type LineInput struct {
	ItemID    int64  `json:"itemId"`
	UnitID    int16  `json:"unitId"`
	Qty       string `json:"qty"`
	UnitPrice string `json:"unitPrice"`
	// Absent goes to stock
	PoItemID *int64 `json:"poItemId,omitempty"`
}

// StatusInput moves a nota.
type StatusInput struct {
	To     Status  `json:"to"`
	Reason *string `json:"reason,omitempty"`
}

// MoveToStockInput is Pindahkan ke Stok.
type MoveToStockInput struct {
	Qty string `json:"qty"`
}

// HistoryEntry is one status move.
type HistoryEntry struct {
	FromStatus    *Status   `db:"from_status"     json:"fromStatus,omitempty"`
	ToStatus      Status    `db:"to_status"       json:"toStatus"`
	Note          *string   `db:"note"            json:"note,omitempty"`
	ChangedByName string    `db:"changed_by_name" json:"changedByName"`
	ChangedAt     time.Time `db:"changed_at"      json:"changedAt"`
}

// Need is open PO line.
type Need struct {
	PoItemID    int64   `db:"po_item_id"   json:"poItemId"`
	PoID        int64   `db:"po_id"        json:"poId"`
	QuotationID int64   `db:"quotation_id" json:"quotationId"`
	PoNumber    *string `db:"po_number"    json:"poNumber,omitempty"`
	ClientName  string  `db:"client_name"  json:"clientName"`
	LineNumber  int16   `db:"line_number"  json:"lineNumber"`
	ItemID      int64   `db:"item_id"      json:"itemId"`
	ItemName    string  `db:"item_name"    json:"itemName"`
	ItemCode    *string `db:"item_code"    json:"itemCode,omitempty"`
	// Note Internal of its quotation line
	InternalNote *string `db:"internal_note" json:"internalNote,omitempty"`
	UnitID       int16   `db:"unit_id"      json:"unitId"`
	UnitCode     string  `db:"unit_code"    json:"unitCode"`
	Qty          string  `db:"qty"          json:"qty"`
	// Received plus taken
	CoveredQty string `db:"covered_qty" json:"coveredQty"`
	OrderedQty string `db:"ordered_qty" json:"orderedQty"`
	// Qty less covered and ordered
	NeedQty  string `db:"need_qty"  json:"needQty"`
	StockQty string `db:"stock_qty" json:"stockQty"`
	// PO vendor, else recommended
	VendorID   *int64  `db:"vendor_id"   json:"vendorId,omitempty"`
	VendorName *string `db:"vendor_name" json:"vendorName,omitempty"`
	UnitCost   *string `db:"unit_cost"   json:"unitCost,omitempty"`
}

// PoCoverage is PO purchase state.
type PoCoverage struct {
	PoID        int64          `db:"po_id"        json:"poId"`
	QuotationID int64          `db:"quotation_id" json:"quotationId"`
	PoNumber    *string        `db:"po_number"    json:"poNumber,omitempty"`
	PoDate      string         `db:"po_date"      json:"poDate"`
	ClientName  string         `db:"client_name"  json:"clientName"`
	Lines       []LineCoverage `db:"-"            json:"lines"`
	// Daftar barang, web and PDF
	Rows []MonitorRow `db:"-" json:"rows"`
	// Its notas, cancelled included
	Purchases []Purchase `db:"-" json:"purchases"`
}

// RowStatus is a barang state.
type RowStatus string

const (
	RowOpen      RowStatus = "open"
	RowStock     RowStatus = "stock"
	RowOrdered   RowStatus = "ordered"
	RowShipped   RowStatus = "shipped"
	RowLate      RowStatus = "late"
	RowReceived  RowStatus = "received"
	RowCancelled RowStatus = "cancelled"
)

// MonitorRow is one listed barang.
type MonitorRow struct {
	PoItemID    int64     `json:"poItemId"`
	LineNumber  int16     `json:"lineNumber"`
	ItemName    string    `json:"itemName"`
	ItemCode    *string   `json:"itemCode,omitempty"`
	Qty         string    `json:"qty"`
	UnitCode    *string   `json:"unitCode,omitempty"`
	VendorName  *string   `json:"vendorName,omitempty"`
	Status      RowStatus `json:"status"`
	StatusLabel string    `json:"statusLabel"`
	PurchaseID  *int64    `json:"purchaseId,omitempty"`
	PurchaseNo  *string   `json:"purchaseNo,omitempty"`
	// Note Internal of its quotation line
	InternalNote *string `json:"internalNote,omitempty"`
}

// OrderState is a PO's progress.
type OrderState string

const (
	OrderNeed    OrderState = "need"
	OrderWaiting OrderState = "waiting"
	OrderDone    OrderState = "done"
)

// PoOrder is one PO's purchasing.
type PoOrder struct {
	PoID        int64   `db:"po_id"        json:"poId"`
	QuotationID int64   `db:"quotation_id" json:"quotationId"`
	PoNumber    *string `db:"po_number"    json:"poNumber,omitempty"`
	PoDate      string  `db:"po_date"      json:"poDate"`
	ClientName  string  `db:"client_name"  json:"clientName"`
	LineCount   int32   `db:"line_count"   json:"lineCount"`
	// Lines fully received or taken
	DoneCount int32 `db:"done_count" json:"doneCount"`
	// Lines still to order
	NeedCount int32 `db:"need_count" json:"needCount"`
	// Notas past Perkiraan Tiba
	LateCount  int32      `db:"late_count"  json:"lateCount"`
	State      OrderState `db:"state"       json:"state"`
	StateLabel string     `db:"state_label" json:"stateLabel"`
}

// LineCoverage is one PO line.
type LineCoverage struct {
	PoItemID   int64   `db:"po_item_id"   json:"poItemId"`
	LineNumber int16   `db:"line_number"  json:"lineNumber"`
	ItemID     *int64  `db:"item_id"      json:"itemId,omitempty"`
	ItemName   string  `db:"item_name"    json:"itemName"`
	ItemCode   *string `db:"item_code"    json:"itemCode,omitempty"`
	// Note Internal of its quotation line
	InternalNote *string `db:"internal_note" json:"internalNote,omitempty"`
	// Vendor named on the PO
	PlannedVendor *string `db:"planned_vendor" json:"plannedVendor,omitempty"`
	Kind          string  `db:"kind"         json:"kind"`
	UnitCode      *string `db:"unit_code"    json:"unitCode,omitempty"`
	Qty           string  `db:"qty"          json:"qty"`
	Billed        bool    `db:"billed"       json:"billed"`
	ReceivedQty   string  `db:"received_qty" json:"receivedQty"`
	TakenQty      string  `db:"taken_qty"    json:"takenQty"`
	OrderedQty    string  `db:"ordered_qty"  json:"orderedQty"`
	OpenQty       string  `db:"open_qty"     json:"openQty"`
	// Received plus taken cost
	ActualCost string   `db:"actual_cost" json:"actualCost"`
	StockQty   string   `db:"stock_qty"   json:"stockQty"`
	Sources    []Source `db:"sources"     json:"sources"`
}

// Source: purchase or stock take.
type Source struct {
	// purchase or stock
	Kind               string  `json:"kind"`
	PurchaseID         *int64  `json:"purchaseId,omitempty"`
	PurchaseNo         *string `json:"purchaseNo,omitempty"`
	PurchaseLineID     *int64  `json:"purchaseLineId,omitempty"`
	PurchaseRowVersion *int32  `json:"purchaseRowVersion,omitempty"`
	PurchaseStatus     *Status `json:"purchaseStatus,omitempty"`
	PurchaseLate       bool    `json:"purchaseLate,omitempty"`
	VendorName         *string `json:"vendorName,omitempty"`
	Qty                string  `json:"qty"`
	Cost               string  `json:"cost"`
	Date               string  `json:"date"`
}
