package dashboard_test

import (
	"context"
	"encoding/json"
	"fmt"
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
		                        discount_pct, product_total, total, total_discount,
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

// Terlambat and due soon share a rule.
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

// Each card matches its list.
func TestSummary_CardsMatchTheirLists(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	// Both year edges, then 2032.
	for i, at := range []string{"2031-01-01 00:00+07", "2031-06-15 10:00+07", "2031-12-31 23:30+07", "2032-01-01 00:00+07"} {
		for _, s := range []struct{ quotation, po, invoice string }{
			{"draft", "PENDING", "draft"}, {"sent", "UPLOADED", "sent"}, {"revision", "ON_PROGRESS", "overdue"},
			{"accepted", "DELIVERED", "paid"}, {"rejected", "CANCELLED", "cancelled"}, {"cancelled", "CANCELLED", "cancelled"},
		} {
			qid := insertQuotation(ctx, t, tx, fmt.Sprintf("SQ-CARD-%d-%s", i, s.quotation), s.quotation)
			_, err := tx.Exec(ctx, `UPDATE quotations SET created_at = $2::text::timestamptz WHERE id = $1`, qid, at)
			require.NoError(t, err)
			_, err = tx.Exec(ctx, `
				INSERT INTO purchase_orders (quotation_id, company_client_id, po_date, status, file_object_key, created_by, updated_by)
				VALUES ($1, 1, left($2, 10)::date, $3::text, CASE WHEN $3::text <> 'PENDING' THEN 'po/uji.pdf' END, 1, 1)`, qid, at, s.po)
			require.NoError(t, err)
			_, err = tx.Exec(ctx, `
				INSERT INTO invoices (invoice_no, quotation_id, company_client_id, buyer_name, invoice_date, due_date,
				                      total, status, created_by)
				VALUES ($1, $2, 1, 'PT Uji', left($3, 10)::date, '2032-06-30', 11100, $4, 1)`,
				fmt.Sprintf("INV-CARD-%d-%s", i, s.quotation), qid, at, s.invoice)
			require.NoError(t, err)
		}
	}
	get := openPages(t, tx)
	var s dashboard.Summary
	require.NoError(t, json.Unmarshal(get("/dashboard/summary?from=2031-01-01&to=2032-01-01").Body.Bytes(), &s))
	open := func(list, status string) int64 {
		return listed(t, get("/"+list+"?dateFrom=2031-01-01&dateTo=2031-12-31&status="+status))
	}
	assert.Equal(t, []int64{18, 12, 3}, []int64{s.TotalQuotations, s.TotalPo, s.TotalInvoicesPaid})
	assert.Equal(t, s.TotalQuotations, open("quotations", ""))
	assert.Equal(t, s.TotalPo, open("purchase-orders", "PENDING,UPLOADED,ON_PROGRESS,DELIVERED"))
	assert.Equal(t, s.TotalInvoicesPaid, open("invoices", "paid"))
	for list, tiles := range map[string][]dashboard.StatusCount{
		"quotations": s.QuotationStatuses, "purchase-orders": s.PoStatuses, "invoices": s.InvoiceStatuses,
	} {
		for _, tile := range tiles {
			assert.Positive(t, tile.Count, "%s %s", list, tile.Status)
			assert.Equal(t, tile.Count, open(list, tile.Status), "%s %s", list, tile.Status)
		}
	}
}
