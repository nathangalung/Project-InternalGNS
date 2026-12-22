package migrations_test

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Names sort into delivery, service, goods.
func TestMigration00142_ClassifiesItemNames(t *testing.T) {
	_, block, found := strings.Cut(upSQL(t, bagMigration), "-- Catalog names")
	require.True(t, found)
	_, block, _ = strings.Cut(block, "\n")
	block, _, found = strings.Cut(block, "-- +goose StatementBegin")
	require.True(t, found)

	want := map[string]string{
		"Delivery to Pelabuhan Uji":  "delivery",
		"Transport to Kota Uji":      "delivery",
		"Air Freight to Kota Uji":    "delivery",
		"Biaya Pengangkutan via Uji": "delivery",
		"Boat to Vessel Uji":         "delivery",
		"Pengiriman item ke Uji":     "delivery",
		"Jasa pemasangan uji":        "service",
		"Kalibrasi alat uji":         "service",
		"Service Panel Uji":          "service",
		"REPAIR KIT UJI":             "goods",
		"BOAT SHOES UJI":             "goods",
		"Cleaning Gun Uji":           "goods",
		"Kawat Las Uji":              "goods",
	}
	ctx, tx := testutil.BeginTx(t)
	_, err := tx.Exec(ctx, `UPDATE items SET kind = 'goods'`)
	require.NoError(t, err)
	for name := range want {
		_, err := tx.Exec(ctx, `INSERT INTO items (name, created_by, updated_by) VALUES ($1, 1, 1)`, name)
		require.NoError(t, err)
	}
	_, err = tx.Exec(ctx, block)
	require.NoError(t, err)
	for name, kind := range want {
		var got string
		require.NoError(t, tx.QueryRow(ctx, `SELECT kind FROM items WHERE name = $1`, name).Scan(&got))
		assert.Equal(t, kind, got, name)
	}
}
