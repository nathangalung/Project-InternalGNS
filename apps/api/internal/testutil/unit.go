package testutil

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
)

// UnitID reads a code.
func UnitID(t testing.TB, ctx context.Context, q db.Executor, code string) int16 {
	t.Helper()
	var id int16
	require.NoError(t, q.QueryRow(ctx, `SELECT id FROM units WHERE code = $1`, code).Scan(&id))
	return id
}
