package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const moneyMigration = "00151_money_records.sql"

// Old Kas Lain rows join the first account.
func TestMigration00151_MoneyRecords(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, err := tx.Exec(ctx, downSQL(t, moneyMigration))
	require.NoError(t, err)
	var check string
	require.NoError(t, tx.QueryRow(ctx, `SELECT pg_get_constraintdef(oid) FROM pg_constraint
		WHERE conname = 'cash_entries_amount_check'`).Scan(&check))
	assert.Equal(t, "CHECK ((amount > (0)::numeric))", check)

	var id int64
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO cash_entries (entry_date, direction, category, amount, description, created_by, updated_by)
		VALUES ('2020-01-15', 'in', 'Modal', 5000, 'Setoran awal', 1, 1) RETURNING id`).Scan(&id))

	_, err = tx.Exec(ctx, upSQL(t, moneyMigration))
	require.NoError(t, err)

	var name, opening string
	var version, accounts int
	require.NoError(t, tx.QueryRow(ctx, `
		SELECT a.name, a.opening_date::text, c.row_version, (SELECT count(*) FROM bank_accounts)
		FROM cash_entries c JOIN bank_accounts a ON a.id = c.account_id WHERE c.id = $1`, id).
		Scan(&name, &opening, &version, &accounts))
	assert.Equal(t, "Rekening Utama", name)
	assert.LessOrEqual(t, opening, "2020-01-15", "the balance counts every old entry")
	assert.Zero(t, version, "no entry changed")
	assert.Equal(t, 1, accounts)
}

// Undoing it never drops a payment.
func TestMigration00151_DownKeepsPayments(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	purchase := testutil.RecordPurchase(t, ctx, tx, "ordered", nil)
	_, err := tx.Exec(ctx, `SELECT fn_cash_record(NULL, CURRENT_DATE, 'out', 'Uji', 1, 'Uji', NULL, $1, 0, NULL, NULL, 1)`, purchase)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, downSQL(t, moneyMigration))
	assert.ErrorContains(t, err, "recorded payments")
}
