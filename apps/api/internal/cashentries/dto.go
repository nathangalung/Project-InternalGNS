// Package cashentries keeps Kas Lain entries.
package cashentries

import "time"

// Direction is in or out.
type Direction string

const (
	DirectionIn  Direction = "in"
	DirectionOut Direction = "out"
)

// Entry is a movement.
type Entry struct {
	ID int64 `db:"id" json:"id"`
	// Day of the movement, YYYY-MM-DD
	EntryDate   string    `db:"entry_date"      json:"entryDate"`
	Direction   Direction `db:"direction"       json:"direction"`
	Category    string    `db:"category"        json:"category"`
	Amount      string    `db:"amount"          json:"amount"`
	Description string    `db:"description"     json:"description"`
	AccountID   int64     `db:"account_id"      json:"accountId"`
	AccountName string    `db:"account_name"    json:"accountName"`
	// The invoice it pays, by quotation
	InvoiceID   *int64  `db:"invoice_id"   json:"invoiceId,omitempty"`
	QuotationID *int64  `db:"quotation_id" json:"quotationId,omitempty"`
	InvoiceNo   *string `db:"invoice_no"   json:"invoiceNo,omitempty"`
	// The nota it pays
	PurchaseID *int64  `db:"purchase_id" json:"purchaseId,omitempty"`
	PurchaseNo *string `db:"purchase_no" json:"purchaseNo,omitempty"`
	// Withheld by the client
	PphAmount  *string   `db:"pph_amount" json:"pphAmount,omitempty"`
	PphDocNo   *string   `db:"pph_doc_no" json:"pphDocNo,omitempty"`
	HasProof   bool      `db:"has_proof"  json:"hasProof"`
	RowVersion int32     `db:"row_version"     json:"rowVersion"`
	CreatedAt  time.Time `db:"created_at"      json:"createdAt"`
	UpdatedAt  time.Time `db:"updated_at"      json:"updatedAt"`
	// Who entered it
	CreatedByName string `db:"created_by_name" json:"createdByName"`
}

// EntryInput creates or replaces entries.
type EntryInput struct {
	// Absent keeps it, or the first account
	AccountID   *int64    `json:"accountId,omitempty"`
	EntryDate   string    `json:"entryDate"`
	Direction   Direction `json:"direction"`
	Category    string    `json:"category"`
	Amount      string    `json:"amount"`
	Description string    `json:"description"`
}

// Summary totals the filtered entries.
type Summary struct {
	TotalIn  string `db:"total_in"  json:"totalIn"`
	TotalOut string `db:"total_out" json:"totalOut"`
	// In minus out
	Net string `db:"net" json:"net"`
}

// ListFilter narrows the list.
type ListFilter struct {
	Q         string
	Direction Direction
	Category  string
	AccountID *int64
	// Finance input never sees vendor payments
	HidePurchases bool
	DateFrom      *time.Time
	DateTo        *time.Time
	SortBy        string
	SortDir       string
	Limit         int
	Offset        int
}

// ListResult wraps rows with total.
type ListResult struct {
	Rows  []Entry
	Total int64
}

// HistoryAction is what a change did.
type HistoryAction string

const (
	ActionCreate HistoryAction = "create"
	ActionUpdate HistoryAction = "update"
	ActionDelete HistoryAction = "delete"
)

// EntryValues are an entry's fields at a single moment.
type EntryValues struct {
	EntryDate   string    `json:"entryDate"`
	Direction   Direction `json:"direction"`
	Category    string    `json:"category"`
	Amount      string    `json:"amount"`
	Description string    `json:"description"`
	// Absent before accounts existed
	AccountName string `json:"accountName,omitempty"`
	PphAmount   string `json:"pphAmount,omitempty"`
	PphDocNo    string `json:"pphDocNo,omitempty"`
}

// HistoryEntry is a create, edit or delete.
type HistoryEntry struct {
	ID      int64         `db:"id"       json:"id"`
	EntryID int64         `db:"entry_id" json:"entryId"`
	Action  HistoryAction `db:"action"   json:"action"`
	// Nil on create
	Before *EntryValues `db:"before" json:"before,omitempty"`
	// Nil on delete
	After         *EntryValues `db:"after"           json:"after,omitempty"`
	ChangedAt     time.Time    `db:"changed_at"      json:"changedAt"`
	ChangedByName string       `db:"changed_by_name" json:"changedByName"`
}
