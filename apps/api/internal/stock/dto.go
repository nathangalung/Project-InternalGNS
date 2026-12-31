// Package stock keeps goods ledger.
package stock

import "time"

// Balance: one product unit.
type Balance struct {
	ItemID   int64   `db:"item_id"   json:"itemId"`
	ItemName string  `db:"item_name" json:"itemName"`
	ItemCode *string `db:"item_code" json:"itemCode,omitempty"`
	UnitID   int16   `db:"unit_id"   json:"unitId"`
	UnitCode string  `db:"unit_code" json:"unitCode"`
	Qty      string  `db:"qty"       json:"qty"`
	// Absent at zero qty
	AvgCost     *string   `db:"avg_cost"      json:"avgCost,omitempty"`
	Value       string    `db:"value"         json:"value"`
	LastMovedAt time.Time `db:"last_moved_at" json:"lastMovedAt"`
}

// Summary totals the filtered balances.
type Summary struct {
	TotalValue   string `db:"total_value"   json:"totalValue"`
	ProductCount int64  `db:"product_count" json:"productCount"`
}

// MovementKind is ledger row type.
type MovementKind string

const (
	KindOpening        MovementKind = "opening"
	KindPurchase       MovementKind = "purchase"
	KindPurchaseCancel MovementKind = "purchase_cancel"
	KindPurchaseReturn MovementKind = "purchase_return"
	KindTake           MovementKind = "take"
	KindReturn         MovementKind = "return"
	KindAdjust         MovementKind = "adjust"
)

// Movement is one ledger row.
type Movement struct {
	ID           int64        `db:"id"            json:"id"`
	Kind         MovementKind `db:"kind"          json:"kind"`
	KindLabel    string       `db:"kind_label"    json:"kindLabel"`
	MovementDate string       `db:"movement_date" json:"movementDate"`
	Qty          string       `db:"qty"           json:"qty"`
	Amount       string       `db:"amount"        json:"amount"`
	// Running, by id
	BalanceQty    string  `db:"balance_qty"     json:"balanceQty"`
	BalanceValue  string  `db:"balance_value"   json:"balanceValue"`
	Reason        *string `db:"reason"          json:"reason,omitempty"`
	PurchaseID    *int64  `db:"purchase_id"     json:"purchaseId,omitempty"`
	PurchaseNo    *string `db:"purchase_no"     json:"purchaseNo,omitempty"`
	PoID          *int64  `db:"po_id"           json:"poId,omitempty"`
	QuotationID   *int64  `db:"quotation_id"    json:"quotationId,omitempty"`
	PoNumber      *string `db:"po_number"       json:"poNumber,omitempty"`
	CreatedByName string  `db:"created_by_name" json:"createdByName"`
}

// OpeningInput is Stok Awal.
type OpeningInput struct {
	ItemID       int64   `json:"itemId"`
	UnitID       int16   `json:"unitId"`
	Qty          string  `json:"qty"`
	UnitCost     string  `json:"unitCost"`
	MovementDate *string `json:"movementDate,omitempty"`
}

// AdjustInput is Sesuaikan.
type AdjustInput struct {
	ItemID      int64   `json:"itemId"`
	UnitID      int16   `json:"unitId"`
	ExpectedQty string  `json:"expectedQty"`
	CountedQty  string  `json:"countedQty"`
	Reason      string  `json:"reason"`
	UnitCost    *string `json:"unitCost,omitempty"`
}

// TakeInput takes or returns stock.
type TakeInput struct {
	PoItemID int64  `json:"poItemId"`
	Qty      string `json:"qty"`
}
