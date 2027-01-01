package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Day counts read anywhere in the terms.
func TestMigration00128_TermsDays(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	days := func(n int) *int { return &n }
	str := func(s string) *string { return &s }
	cases := []struct {
		name  string
		terms *string
		want  *int
	}{
		{"prod 30 days", str("30 days"), days(30)},
		{"prod 30 Days", str("30 Days"), days(30)},
		{"prod 7 days", str("7 days"), days(7)},
		{"prod 1 days", str("1 days"), days(1)},
		{"singular day", str("1 day"), days(1)},
		{"net prefix", str("Net 45 days"), days(45)},
		{"upper case", str("NET 60 DAYS"), days(60)},
		{"indonesian", str("14 hari"), days(14)},
		{"last day of the year", str("365 days"), days(365)},
		{"padded", str(" 30 days "), days(30)},
		{"no space before the unit", str("30days"), days(30)},
		{"no space after net", str("net30 days"), days(30)},
		{"words after", str("14 days after delivery"), days(14)},
		{"from invoice date", str("45 days from invoice date"), days(45)},
		{"net without unit", str("Net 45"), days(45)},
		{"net glued", str("NET30"), days(30)},
		{"words before", str("Payment 30 days"), days(30)},
		{"percent first, days after", str("50% DP, 50% 30 days after delivery"), days(30)},
		{"first of 2 counts wins", str("7 days or 14 days"), days(7)},
		{"hari kerja", str("30 hari kerja"), days(42)},
		{"working days round up", str("14 working days"), days(20)},
		{"business days", str("10 business days"), days(14)},
		{"net working days", str("Net 30 working days"), days(42)},
		{"working days past a year", str("300 working days"), nil},
		{"advance payment", str("Payment in Advance (Before Delivery)"), nil},
		{"advance payment lower", str("Advance payment (before delivery)"), nil},
		{"transfer or cash", str("TRANSFER - CASH"), nil},
		{"count of 0 days", str("0 days"), nil},
		{"past a year", str("366 days"), nil},
		{"count of 4 digits", str("1000 days"), nil},
		{"count of 5 digits", str("12345 days"), nil},
		{"daily word is not a unit", str("30 harian"), nil},
		{"number without unit", str("Payment 30"), nil},
		{"blank", str("   "), nil},
		{"empty", str(""), nil},
		{"null", nil, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var got *int
			require.NoError(t, tx.QueryRow(ctx, `SELECT fn_terms_days($1)`, tc.terms).Scan(&got))
			assert.Equal(t, tc.want, got)
		})
	}
}
