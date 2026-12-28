package migrations_test

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Old zeros on open delivery lines blank.
func TestMigration00147_BlanksOpenDeliveryZeros(t *testing.T) {
	block, _, found := strings.Cut(upSQL(t, "00147_delivery_cost_zero.sql"), "-- +goose StatementBegin")
	require.True(t, found)
	ctx, tx := testutil.BeginTx(t)
	_, err := tx.Exec(ctx, `
		SET LOCAL session_replication_role = replica;
		INSERT INTO items (id, name, kind, created_by, updated_by) VALUES
		  (990001, 'Kirim uji', 'delivery', 1, 1), (990002, 'Barang uji', 'goods', 1, 1);
		INSERT INTO company_client (id, name, number, created_by, updated_by) VALUES (990001, 'Klien uji', '9871', 1, 1);
		INSERT INTO quotations (id, quotation_no, company_client_id, company_client_name, status, discount_pct, created_by, updated_by) VALUES
		  (990001, 'UJI-1', 990001, 'Klien uji', 'draft', 0, 1, 1), (990002, 'UJI-2', 990001, 'Klien uji', 'sent', 0, 1, 1);
		INSERT INTO quotation_items (id, quotation_id, line_number, item_type, requested_name, offered_item_id, qty, selling_price, cost_price, discount_pct, created_by, updated_by) VALUES
		  (990001, 990001, 1, 'product', 'a', 990001, 1, 5, 0, 0, 1, 1),
		  (990002, 990001, 2, 'product', 'b', 990002, 1, 5, 0, 0, 1, 1),
		  (990003, 990001, 3, 'product', 'c', 990001, 1, 5, 7, 0, 1, 1),
		  (990004, 990002, 1, 'product', 'd', 990001, 1, 5, 0, 0, 1, 1);
		SET LOCAL session_replication_role = origin`)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, block)
	require.NoError(t, err)

	want := map[int64]*string{990001: nil, 990002: new("0.00"), 990003: new("7.00"), 990004: new("0.00")}
	for id, cost := range want {
		var got *string
		require.NoError(t, tx.QueryRow(ctx, `SELECT cost_price::text FROM quotation_items WHERE id = $1`, id).Scan(&got))
		assert.Equal(t, cost, got, id)
	}
}
