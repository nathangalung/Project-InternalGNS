package items_test

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// freshCases pin the edge.
var freshCases = []struct {
	name  string
	on    string // SQL date expression
	fresh bool
}{
	{"today", "CURRENT_DATE", true},
	{"yesterday", "CURRENT_DATE - 1", true},
	{"exactly 6 months", "(CURRENT_DATE - INTERVAL '6 months')::date", true},
	{"a day past 6 months", "(CURRENT_DATE - INTERVAL '6 months')::date - 1", false},
	{"after 7 months", "(CURRENT_DATE - INTERVAL '7 months')::date", false},
	{"no date", "NULL::date", false},
}

// freshMismatch names wrong case.
func freshMismatch(ctx context.Context, q pgx.Tx) string {
	for _, c := range freshCases {
		var got bool
		if err := q.QueryRow(ctx, `SELECT COALESCE(fn_price_is_fresh(`+c.on+`), FALSE)`).Scan(&got); err != nil {
			return c.name + ": " + err.Error()
		}
		if got != c.fresh {
			return c.name
		}
	}
	return ""
}

// A price lives 6 months.
func TestPriceIsFresh_Boundary(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	for _, c := range freshCases {
		t.Run(c.name, func(t *testing.T) {
			var got *bool
			require.NoError(t, tx.QueryRow(ctx, `SELECT fn_price_is_fresh(`+c.on+`)`).Scan(&got))
			require.NotNil(t, got, "never NULL")
			assert.Equal(t, c.fresh, *got)
		})
	}
}

// Each broken limit fails.
func TestMutation_PriceIsFresh(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	testutil.KillMutants(t, ctx, tx, "fn_price_is_fresh.sql", []testutil.Mutant{
		{"edge day excluded", "p_on >= CURRENT_DATE", "p_on > CURRENT_DATE"},
		{"after 7 months", "'6 months'", "'7 months'"},
		{"after 5 months", "'6 months'", "'5 months'"},
		{"no date counts", "p_on IS NOT NULL AND", "p_on IS NULL OR"},
	}, func(ctx context.Context, sp pgx.Tx) bool { return freshMismatch(ctx, sp) != "" })
}
