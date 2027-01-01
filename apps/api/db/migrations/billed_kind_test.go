package migrations_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// billedPO bills, then changes kinds.
func billedPO(t *testing.T, ctx context.Context, tx pgx.Tx, shipping string, filed, now []string) (po, inv int64) {
	t.Helper()
	lines := make([]testutil.POLine, len(filed))
	for i, kind := range filed {
		lines[i] = testutil.POLine{Name: fmt.Sprintf("Billed kind %d %d", i, time.Now().UnixNano()),
			Kind: kind, Qty: "1", Price: "10000", Cost: "6000"}
	}
	po, ids := testutil.AcceptedPO(t, ctx, tx, lines, shipping)
	_, err := tx.Exec(ctx, `UPDATE purchase_orders SET status = 'DELIVERED',
		delivery_note_number = fn_next_doc_no('DN') WHERE id = $1`, po)
	require.NoError(t, err)
	require.NoError(t, tx.QueryRow(ctx, `SELECT fn_create_invoice($1, 1)`, po).Scan(&inv))
	for i, kind := range now {
		_, err := tx.Exec(ctx, `UPDATE items SET kind = $2
			WHERE id = (SELECT offered_item_id FROM purchase_order_items WHERE id = $1)`, ids[i], kind)
		require.NoError(t, err)
	}
	return po, inv
}

// Billed lines keep their kind.
func TestBilledKind_BackfillFollowsInvoice(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	cases := []struct {
		name       string
		shipping   string
		filed, now []string
		after      string // extra SQL, PO and invoice
		want       []string
	}{
		{"unchanged", "", []string{"goods", "service"}, nil, "", []string{"goods", "service"}},
		{"billed goods now delivery", "", []string{"goods", "goods"}, []string{"goods", "delivery"}, "", []string{"goods", "goods"}},
		{"billed goods now service", "", []string{"goods"}, []string{"service"}, "", []string{"goods"}},
		{"billed service now goods", "", []string{"goods", "service"}, []string{"goods", "goods"}, "", []string{"goods", "service"}},
		{"unbilled delivery now goods", "", []string{"goods", "delivery"}, []string{"goods", "goods"}, "", []string{"goods", "delivery"}},
		{"delivery order now goods", "5000", []string{"delivery"}, []string{"goods"}, "", []string{"delivery"}},
		{"earlier service filed as goods", "", []string{"goods", "goods"}, []string{"delivery", "service"},
			`UPDATE purchase_orders SET purchase_tracked = FALSE WHERE id = $1 AND $2::bigint > 0`, []string{"goods", "service"}},
		{"earlier delivery order", "", []string{"goods"}, []string{"delivery"},
			`UPDATE purchase_orders SET purchase_tracked = FALSE WHERE id = $1 AND $2::bigint > 0`, []string{"delivery"}},
		{"lines that do not match", "", []string{"goods", "goods"}, []string{"goods", "delivery"},
			`UPDATE invoice_items SET line_number = NULL WHERE invoice_id = $2 AND line_number = 1 AND $1::bigint > 0`, []string{"goods", "delivery"}},
		{"cancelled invoice", "", []string{"goods"}, nil,
			`UPDATE invoices SET status = 'cancelled' WHERE id = $2 AND po_id = $1`, []string{""}},
	}
	pos := make([]int64, len(cases))
	for i, tc := range cases {
		po, inv := billedPO(t, ctx, tx, tc.shipping, tc.filed, tc.now)
		if tc.after != "" {
			_, err := tx.Exec(ctx, tc.after, po, inv)
			require.NoError(t, err, tc.name)
		}
		pos[i] = po
	}
	_, err := tx.Exec(ctx, downSQL(t, "00156_billed_kind.sql"))
	require.NoError(t, err)
	_, err = tx.Exec(ctx, upSQL(t, "00156_billed_kind.sql"))
	require.NoError(t, err)
	for i, tc := range cases {
		var got []string
		require.NoError(t, tx.QueryRow(ctx, `SELECT array_agg(COALESCE(billed_kind, '') ORDER BY line_number)
			FROM purchase_order_items WHERE po_id = $1 AND item_type = 'product'`, pos[i]).Scan(&got))
		assert.Equal(t, tc.want, got, tc.name)
	}
}
