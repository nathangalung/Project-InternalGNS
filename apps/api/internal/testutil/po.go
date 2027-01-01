package testutil

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
)

// EnterPONumber numbers a PO.
func EnterPONumber(t testing.TB, ctx context.Context, exec db.Executor, poID int64) {
	t.Helper()
	_, err := exec.Exec(ctx,
		`UPDATE purchase_orders SET po_number = 'PO-UJI-' || id WHERE id = $1 AND po_number IS NULL`, poID)
	require.NoError(t, err)
}

// MarkItemsAsDelivery marks a quotation's products delivery.
func MarkItemsAsDelivery(t testing.TB, ctx context.Context, exec db.Executor, quotationID int64) {
	t.Helper()
	_, err := exec.Exec(ctx, `UPDATE items SET kind = 'delivery'
		WHERE id IN (SELECT offered_item_id FROM quotation_items WHERE quotation_id = $1)`, quotationID)
	require.NoError(t, err)
}
