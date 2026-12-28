// Package profit reads PO profit.
package profit

// POProfit is one PO's profit.
type POProfit struct {
	PoID            int64   `db:"po_id"            json:"poId"`
	SalesValue      string  `db:"sales_value"      json:"salesValue"`
	EstimatedCost   string  `db:"estimated_cost"   json:"estimatedCost"`
	Cost            string  `db:"cost"             json:"cost"`
	EstimatedProfit string  `db:"estimated_profit" json:"estimatedProfit"`
	Profit          string  `db:"profit"           json:"profit"`
	MarginPct       *string `db:"margin_pct"       json:"marginPct,omitempty"`
	IsActual        bool    `db:"is_actual"        json:"isActual"`
	LinesTotal      int     `db:"lines_total"      json:"linesTotal"`
	LinesCovered    int     `db:"lines_covered"    json:"linesCovered"`
	// Planned Jasa not bought yet
	ServiceUncounted bool `db:"service_uncounted" json:"serviceUncounted"`
}

// ReportRow is a report row.
type ReportRow struct {
	PoID               int64   `db:"po_id"                json:"poId"`
	QuotationID        int64   `db:"quotation_id"         json:"quotationId"`
	PoNumber           *string `db:"po_number"            json:"poNumber,omitempty"`
	DeliveryNoteNumber *string `db:"delivery_note_number" json:"deliveryNoteNumber,omitempty"`
	PoDate             string  `db:"po_date"              json:"poDate"`
	PoStatus           string  `db:"po_status"            json:"poStatus"`
	ClientID           int64   `db:"client_id"            json:"clientId"`
	ClientName         string  `db:"client_name"          json:"clientName"`
	SalesValue         string  `db:"sales_value"          json:"salesValue"`
	EstimatedCost      string  `db:"estimated_cost"       json:"estimatedCost"`
	Cost               string  `db:"cost"                 json:"cost"`
	EstimatedProfit    string  `db:"estimated_profit"     json:"estimatedProfit"`
	Profit             string  `db:"profit"               json:"profit"`
	MarginPct          *string `db:"margin_pct"           json:"marginPct,omitempty"`
	IsActual           bool    `db:"is_actual"            json:"isActual"`
	LinesTotal         int     `db:"lines_total"          json:"linesTotal"`
	LinesCovered       int     `db:"lines_covered"        json:"linesCovered"`
}

// ReportSummary totals the filtered rows.
type ReportSummary struct {
	SalesValue    string  `db:"sales_value"      json:"salesValue"`
	Profit        string  `db:"profit"           json:"profit"`
	MarginPct     *string `db:"margin_pct"       json:"marginPct,omitempty"`
	ActualCount   int64   `db:"actual_count"     json:"actualCount"`
	EstimateCount int64   `db:"estimate_count"   json:"estimateCount"`
}
