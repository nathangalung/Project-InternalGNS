package clients

import "github.com/nathangalung/internalgns/apps/api/internal/shared/roles"

// Selling figures, hidden from operational input.

func (c *Client) redact(role string) {
	if !roles.SeesSelling(role) {
		c.TotalPurchase = ""
	}
}

func (q *ClientQuotation) redact(role string) {
	if !roles.SeesSelling(role) {
		q.GrandTotal = ""
	}
}

// probesSelling reports a total probe.
func (f ListFilter) probesSelling() bool {
	return f.MinTotal != nil || sortable.Columns[f.SortBy].Expr == totalPurchaseExpr
}
