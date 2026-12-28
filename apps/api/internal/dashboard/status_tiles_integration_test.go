package dashboard_test

import (
	"context"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/dashboard"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// tileCounts maps status to count.
func tileCounts(tiles []dashboard.StatusCount) map[string]int64 {
	out := make(map[string]int64, len(tiles))
	for _, c := range tiles {
		out[c.Status] = c.Count
	}
	return out
}

func tileKeys(tiles []dashboard.StatusCount) []string {
	out := make([]string, 0, len(tiles))
	for _, c := range tiles {
		out = append(out, c.Status)
	}
	return out
}

// insertQuotation adds a quotation.
func insertQuotation(ctx context.Context, t *testing.T, tx pgx.Tx, no, status string) int64 {
	t.Helper()
	var id int64
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO quotations (quotation_no, company_client_id, company_client_name,
		                        discount_pct, total_produk, total, total_discount,
		                        status, created_by, updated_by)
		VALUES ($1, 1, 'PT. IMC Ship Management', 0, 10000, 10000, 0, $2, 1, 1)
		RETURNING id`, no, status).Scan(&id))
	return id
}

// Every status has a tile, in order.
func TestRepo_Summary_TileOrder(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	s, err := dashboard.NewRepo(tx, testutil.Store(t)).Summary(ctx, nil, nil)
	require.NoError(t, err)

	assert.Equal(t, []string{"draft", "sent", "revision", "accepted", "rejected", "cancelled"}, tileKeys(s.QuotationStatuses))
	assert.Equal(t, []string{"PENDING", "UPLOADED", "ON_PROGRESS", "DELIVERED", "CANCELLED"}, tileKeys(s.PoStatuses))
	assert.Equal(t, []string{"draft", "sent", "overdue", "paid", "cancelled"}, tileKeys(s.InvoiceStatuses))

	labels := map[string]string{}
	for _, c := range s.QuotationStatuses {
		labels[c.Status] = c.Label
	}
	assert.Equal(t, "Ditolak", labels["rejected"])
	assert.Equal(t, "Dibatalkan", labels["cancelled"])
}

// Ditolak never counts cancelled.
func TestRepo_Summary_RejectedExcludesCancelled(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := dashboard.NewRepo(tx, testutil.Store(t))
	before, err := repo.Summary(ctx, nil, nil)
	require.NoError(t, err)

	insertQuotation(ctx, t, tx, "SQ-TILE-REJ", "rejected")
	insertQuotation(ctx, t, tx, "SQ-TILE-CAN", "cancelled")

	after, err := repo.Summary(ctx, nil, nil)
	require.NoError(t, err)
	assert.Equal(t, int64(1), after.TotalQuotationsRejected-before.TotalQuotationsRejected)

	b, a := tileCounts(before.QuotationStatuses), tileCounts(after.QuotationStatuses)
	assert.Equal(t, int64(1), a["rejected"]-b["rejected"])
	assert.Equal(t, int64(1), a["cancelled"]-b["cancelled"])
}

// Past-due sent is Terlambat.
func TestRepo_Summary_OverdueIsDerived(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := dashboard.NewRepo(tx, testutil.Store(t))
	before, err := repo.Summary(ctx, nil, nil)
	require.NoError(t, err)

	qid := insertQuotation(ctx, t, tx, "SQ-TILE-OVD", "accepted")
	_, err = tx.Exec(ctx, `
		INSERT INTO invoices (invoice_no, quotation_id, company_client_id, buyer_name,
		                      invoice_date, due_date, subtotal, dpp, total, status,
		                      created_by, updated_by)
		VALUES ('INV-TILE-OVD', $1, 1, 'PT Uji', CURRENT_DATE - 40, CURRENT_DATE - 10,
		        10000, 10000, 11100, 'sent', 1, 1)`, qid)
	require.NoError(t, err)

	after, err := repo.Summary(ctx, nil, nil)
	require.NoError(t, err)
	b, a := tileCounts(before.InvoiceStatuses), tileCounts(after.InvoiceStatuses)
	assert.Equal(t, int64(1), a["overdue"]-b["overdue"])
	assert.Equal(t, int64(0), a["sent"]-b["sent"])
}

// Terlambat and due soon share one rule.
func TestRepo_Summary_OverdueMatchesTile(t *testing.T) {
	cases := []struct {
		name          string
		status        string
		dueDays       int
		overdue, soon int64
	}{
		{name: "legacy stored overdue, due in 3 days", status: "overdue", dueDays: 3, overdue: 1},
		{name: "legacy stored overdue, due in 30 days", status: "overdue", dueDays: 30, overdue: 1},
		{name: "sent due in 3 days", status: "sent", dueDays: 3, soon: 1},
		{name: "draft due today", status: "draft", dueDays: 0, soon: 1},
		{name: "sent past due", status: "sent", dueDays: -1, overdue: 1},
		{name: "draft past due is never late", status: "draft", dueDays: -1},
		{name: "paid due in 3 days", status: "paid", dueDays: 3},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx, tx := testutil.BeginTx(t)
			repo := dashboard.NewRepo(tx, testutil.Store(t))
			before, err := repo.Summary(ctx, nil, nil)
			require.NoError(t, err)

			qid := insertQuotation(ctx, t, tx, "SQ-TILE-DUE", "accepted")
			_, err = tx.Exec(ctx, `
				INSERT INTO invoices (invoice_no, quotation_id, company_client_id, buyer_name,
				                      invoice_date, due_date, subtotal, dpp, total, status,
				                      created_by, updated_by)
				VALUES ('INV-TILE-DUE', $1, 1, 'PT Uji', CURRENT_DATE - 40, CURRENT_DATE + $2::int,
				        10000, 10000, 11100, $3, 1, 1)`, qid, tc.dueDays, tc.status)
			require.NoError(t, err)

			after, err := repo.Summary(ctx, nil, nil)
			require.NoError(t, err)
			b, a := tileCounts(before.InvoiceStatuses), tileCounts(after.InvoiceStatuses)
			assert.Equal(t, tc.overdue, after.InvoicesOverdue-before.InvoicesOverdue, "invoicesOverdue")
			assert.Equal(t, tc.overdue, a["overdue"]-b["overdue"], "Terlambat tile")
			assert.Equal(t, tc.soon, after.InvoicesDueSoon-before.InvoicesDueSoon, "invoicesDueSoon")
		})
	}
}

// A cancelled invoice without Pengganti is queued.
func TestRepo_Summary_AwaitingReplacement(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := dashboard.NewRepo(tx, testutil.Store(t))
	before, err := repo.Summary(ctx, nil, nil)
	require.NoError(t, err)

	qid := insertQuotation(ctx, t, tx, "SQ-TILE-AWAIT", "accepted")
	var poID int64
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO purchase_orders (quotation_id, company_client_id, po_date, status, discount_pct, created_by)
		VALUES ($1, 1, CURRENT_DATE, 'DELIVERED', 0, 1) RETURNING id`, qid).Scan(&poID))
	var invID int64
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO invoices (invoice_no, quotation_id, po_id, company_client_id, buyer_name,
		                      invoice_date, due_date, subtotal, dpp, total, status,
		                      created_by, updated_by)
		VALUES ('INV-TILE-AWAIT', $1, $2, 1, 'PT Uji', CURRENT_DATE, CURRENT_DATE + 30,
		        10000, 10000, 11100, 'cancelled', 1, 1) RETURNING id`, qid, poID).Scan(&invID))

	after, err := repo.Summary(ctx, nil, nil)
	require.NoError(t, err)
	assert.Equal(t, int64(1), after.InvoicesAwaitingReplacement-before.InvoicesAwaitingReplacement)

	// A live Pengganti clears it.
	_, err = tx.Exec(ctx, `
		INSERT INTO invoices (invoice_no, quotation_id, po_id, company_client_id, buyer_name,
		                      invoice_date, due_date, subtotal, dpp, total, status,
		                      replaces_invoice_id, created_by, updated_by)
		VALUES ('INV-TILE-AWAIT Rev.1', $1, $2, 1, 'PT Uji', CURRENT_DATE, CURRENT_DATE + 30,
		        10000, 10000, 11100, 'draft', $3, 1, 1)`, qid, poID, invID)
	require.NoError(t, err)
	cleared, err := repo.Summary(ctx, nil, nil)
	require.NoError(t, err)
	assert.Equal(t, before.InvoicesAwaitingReplacement, cleared.InvoicesAwaitingReplacement)
}

// A period cuts tiles by document date.
func TestRepo_Summary_PeriodCutsTiles(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	qid := insertQuotation(ctx, t, tx, "SQ-TILE-PER", "rejected")
	_, err := tx.Exec(ctx, `UPDATE quotations SET created_at = '2031-05-31 23:30+07' WHERE id = $1`, qid)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `
		INSERT INTO purchase_orders (quotation_id, company_client_id, po_date, status, created_by, updated_by)
		VALUES ($1, 1, '2031-05-31', 'PENDING', 1, 1)`, qid)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `
		INSERT INTO invoices (invoice_no, quotation_id, company_client_id, buyer_name,
		                      invoice_date, due_date, subtotal, dpp, total, status,
		                      created_by, updated_by)
		VALUES ('INV-TILE-PER', $1, 1, 'PT Uji', '2031-05-31', '2031-06-30',
		        10000, 10000, 11100, 'sent', 1, 1)`, qid)
	require.NoError(t, err)

	repo := dashboard.NewRepo(tx, testutil.Store(t))
	day := func(m time.Month) *time.Time { d := time.Date(2031, m, 1, 0, 0, 0, 0, time.UTC); return &d }
	for name, tc := range map[string]struct {
		from, to *time.Time
		want     int64
	}{
		"its month":      {day(5), day(6), 1},
		"the next month": {day(6), day(7), 0},
		"open end":       {day(5), nil, 1},
		"open start":     {nil, day(5), 0},
	} {
		t.Run(name, func(t *testing.T) {
			s, err := repo.Summary(ctx, tc.from, tc.to)
			require.NoError(t, err)
			if tc.from != nil {
				assert.Equal(t, tc.want, s.TotalQuotations)
				assert.Equal(t, tc.want, s.TotalPo)
				assert.Equal(t, tc.want, s.TotalInvoices)
				assert.Equal(t, tc.want, tileCounts(s.QuotationStatuses)["rejected"])
				assert.Equal(t, tc.want, tileCounts(s.PoStatuses)["PENDING"])
				assert.Equal(t, tc.want, tileCounts(s.InvoiceStatuses)["sent"])
				return
			}
			all, err := repo.Summary(ctx, nil, nil)
			require.NoError(t, err)
			assert.Less(t, s.TotalInvoices, all.TotalInvoices)
		})
	}
}
