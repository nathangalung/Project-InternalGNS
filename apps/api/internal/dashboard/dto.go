package dashboard

// Summary aggregates business totals.
type Summary struct {
	TotalRevenue            string `db:"total_revenue"             json:"totalRevenue"`
	TotalExpenses           string `db:"total_expenses"            json:"totalExpenses"`
	TotalProfit             string `db:"total_profit"              json:"totalProfit"`
	TotalPpn                string `db:"total_ppn"                 json:"totalPpn"`
	TotalQuotations         int64  `db:"total_quotations"          json:"totalQuotations"`
	TotalQuotationsRejected int64  `db:"total_quotations_rejected" json:"totalQuotationsRejected"`
	TotalPo                 int64  `db:"total_po"                  json:"totalPo"`
	TotalInvoices           int64  `db:"total_invoices"            json:"totalInvoices"`
	TotalInvoicesPaid       int64  `db:"total_invoices_paid"       json:"totalInvoicesPaid"`
	InvoicesDueSoon         int64  `db:"invoices_due_soon"         json:"invoicesDueSoon"`
	InvoicesOverdue         int64  `db:"invoices_overdue"          json:"invoicesOverdue"`
	// Delivered POs whose invoice awaits a Pengganti.
	InvoicesAwaitingReplacement int64 `db:"invoices_awaiting_replacement" json:"invoicesAwaitingReplacement"`

	// Status tiles, in order.
	QuotationStatuses []StatusCount `db:"-" json:"quotationStatuses"`
	PoStatuses        []StatusCount `db:"-" json:"poStatuses"`
	InvoiceStatuses   []StatusCount `db:"-" json:"invoiceStatuses"`
}

// Zero finance-only figures.
func (s *Summary) StripFinancial() {
	s.TotalRevenue = "0"
	s.TotalExpenses = "0"
	s.TotalProfit = "0"
	s.TotalPpn = "0"
	s.TotalInvoices = 0
	s.TotalInvoicesPaid = 0
	s.InvoicesDueSoon = 0
	s.InvoicesOverdue = 0
	s.InvoicesAwaitingReplacement = 0
	s.InvoiceStatuses = []StatusCount{}
}

// StatusCount is one status tile.
type StatusCount struct {
	Status string `json:"status"`
	Label  string `json:"label"`
	Count  int64  `json:"count"`
}

// TimeseriesPoint is one bucket.
type TimeseriesPoint struct {
	Month string `db:"month" json:"month"`
	Value string `db:"value" json:"value"`
}
