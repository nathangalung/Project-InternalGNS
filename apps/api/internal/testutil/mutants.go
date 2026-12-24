package testutil

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Mutant is name, from, to.
type Mutant [3]string

// KillMutants breaks one SQL function.
func KillMutants(t *testing.T, ctx context.Context, tx pgx.Tx, file string, mutants []Mutant,
	caught func(context.Context, pgx.Tx) bool) {
	t.Helper()
	raw, err := os.ReadFile("../../db/functions/" + file)
	require.NoError(t, err)
	body := string(raw)
	run := func(t *testing.T, sql string) bool {
		sp, err := tx.Begin(ctx)
		require.NoError(t, err)
		defer func() { _ = sp.Rollback(ctx) }()
		_, err = sp.Exec(ctx, sql)
		require.NoError(t, err)
		return caught(ctx, sp)
	}
	require.False(t, run(t, body), "the real body must pass")
	for _, m := range mutants {
		t.Run(m[0], func(t *testing.T) {
			require.Equal(t, 1, strings.Count(body, m[1]), "mutant site must be unique")
			assert.True(t, run(t, strings.Replace(body, m[1], m[2], 1)), "mutant survived")
		})
	}
}
