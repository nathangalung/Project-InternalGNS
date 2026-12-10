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
