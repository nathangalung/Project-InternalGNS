package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Clients follow the corrected code.
func TestQatarCountryCode_RoundTrip(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	var client int64
	require.NoError(t, tx.QueryRow(ctx, `INSERT INTO company_client (name, country_code, created_by, updated_by)
		VALUES ('Doha Marine', 'QAT', 1, 1) RETURNING id`).Scan(&client))
	check := func(want string) {
		t.Helper()
		var code string
		var listed int
		require.NoError(t, tx.QueryRow(ctx, `SELECT country_code,
			(SELECT COUNT(*) FROM countries WHERE code IN ('OAT', 'QAT'))
			FROM company_client WHERE id = $1`, client).Scan(&code, &listed))
		assert.Equal(t, want, code)
		assert.Equal(t, 1, listed)
	}
	_, err := tx.Exec(ctx, downSQL(t, "00161_qatar_country_code.sql"))
	require.NoError(t, err)
	check("OAT")
	_, err = tx.Exec(ctx, upSQL(t, "00161_qatar_country_code.sql"))
	require.NoError(t, err)
	check("QAT")
}

// Only an open invoice gets a date.
func TestInvoiceDueDates_Backfill(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	cases := []struct{ status, terms, want string }{
		{"sent", "14 days", "2026-09-15"},
		{"sent", "", "2026-10-01"},
		{"overdue", "", "2026-10-01"},
		{"paid", "", ""},
		{"draft", "", ""},
	}
	ids := make([]int64, len(cases))
	for i, tc := range cases {
		_, ids[i] = billedPO(t, ctx, tx, "", []string{"goods"}, nil)
		_, err := tx.Exec(ctx, `UPDATE invoices SET status = $2::text, payment_terms = NULLIF($3, ''),
			invoice_date = '2026-09-01', due_date = NULL,
			paid_at = CASE WHEN $2::text = 'paid' THEN NOW() END WHERE id = $1`, ids[i], tc.status, tc.terms)
		require.NoError(t, err)
	}
	_, err := tx.Exec(ctx, upSQL(t, "00163_invoice_due_dates.sql"))
	require.NoError(t, err)
	for i, tc := range cases {
		var got string
		require.NoError(t, tx.QueryRow(ctx, `SELECT COALESCE(due_date::text, '') FROM invoices WHERE id = $1`, ids[i]).Scan(&got))
		assert.Equal(t, tc.want, got, tc.status+" "+tc.terms)
	}
}
