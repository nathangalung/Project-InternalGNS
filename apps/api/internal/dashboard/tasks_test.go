package dashboard_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/dashboard"
	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/ledger"
	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/purchases"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/tz"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// taskLists are what each task opens.
var taskLists = map[string]string{
	"receivables_late":              "/receivables?late=1",
	"payables_late":                 "/payables?late=1",
	"invoices_due_soon":             "/invoices?status=draft,sent&dueFrom=%[1]s&dueTo=%[2]s",
	"invoices_awaiting_replacement": "/invoices?status=cancelled&awaitingReplacement=true",
	"quotations_unanswered":         "/quotations?status=sent&dateFrom=%[1]s&dateTo=%[2]s",
	"purchases_late":                "/purchases?status=late",
	"lines_to_order":                "/purchases/needs",
	"purchases_without_receipt":     "/purchases?noReceipt=1",
}

// openPages serves dashboard and lists.
func openPages(t *testing.T, tx pgx.Tx) func(path string) *httptest.ResponseRecorder {
	t.Helper()
	r := chi.NewRouter()
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			next.ServeHTTP(w, req.WithContext(deps.WithUserRole(req.Context(), "superadmin")))
		})
	})
	d := deps.Deps{Pool: tx, Queries: testutil.Store(t)}
	r.Mount("/dashboard", dashboard.Routes(d))
	r.Mount("/quotations", quotations.Routes(d))
	r.Mount("/purchase-orders", purchaseorders.Routes(d))
	r.Mount("/invoices", invoices.Routes(d))
	r.Mount("/purchases", purchases.Routes(d))
	r.Mount("/receivables", ledger.ReceivableRoutes(d))
	r.Mount("/payables", ledger.PayableRoutes(d))
	return func(path string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		require.Equal(t, http.StatusOK, rec.Code, path+rec.Body.String())
		return rec
	}
}

// listed is a list's total.
func listed(t *testing.T, res *httptest.ResponseRecorder) int64 {
	t.Helper()
	total, err := strconv.ParseInt(res.Header().Get("X-Total-Count"), 10, 64)
	require.NoError(t, err)
	return total
}

// Every task counts exactly its list.
func TestTasks_MatchTheirLists(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)

	get := openPages(t, tx)
	read := func() map[string]dashboard.Task {
		var rows []dashboard.Task
		require.NoError(t, json.Unmarshal(get("/dashboard/tasks").Body.Bytes(), &rows))
		out := map[string]dashboard.Task{}
		for _, row := range rows {
			out[row.Key] = row
		}
		return out
	}
	before := read()
	require.Len(t, before, len(taskLists))

	line := func(name string) []testutil.POLine {
		return []testutil.POLine{{Name: fmt.Sprintf("%s %d", name, time.Now().UnixNano()), Qty: "2", Price: "2000", Cost: "1000"}}
	}
	// Late, due soon, and awaiting a Pengganti.
	for i, inv := range []struct{ status, due string }{
		{"sent", day(-1)}, {"draft", day(-1)}, {"sent", day(0)}, {"draft", day(7)}, {"sent", day(8)}, {"cancelled", day(9)},
	} {
		po, _ := testutil.AcceptedPO(t, ctx, tx, line("Tugas"), "")
		_, err := tx.Exec(ctx, `
			INSERT INTO invoices (invoice_no, quotation_id, po_id, company_client_id, buyer_name, invoice_date,
			                      due_date, total, status, created_by)
			SELECT 'INV-TUGAS-' || $2::int, quotation_id, id, company_client_id, 'PT Uji', $3::date, $4::date, 5000, $5, 1
			FROM purchase_orders WHERE id = $1`, po, i, day(-40), inv.due, inv.status)
		require.NoError(t, err)
		_, err = tx.Exec(ctx, `UPDATE purchase_orders SET status = 'DELIVERED' WHERE id = $1`, po)
		require.NoError(t, err)
	}
	// Made 7 to 90 days ago.
	for i, q := range []struct {
		status string
		age    int
	}{{"sent", 6}, {"sent", 7}, {"sent", 90}, {"sent", 91}, {"accepted", 30}, {"draft", 30}} {
		id := insertQuotation(ctx, t, tx, fmt.Sprintf("SQ-JAWAB-%d", i), q.status)
		_, err := tx.Exec(ctx, `UPDATE quotations SET created_at = $2::date + TIME '23:30' WHERE id = $1`, id, day(-q.age))
		require.NoError(t, err)
	}
	// An open line, a cancelled PO.
	testutil.AcceptedPO(t, ctx, tx, line("Pesan"), "")
	gone, _ := testutil.AcceptedPO(t, ctx, tx, line("Batal"), "")
	_, err := tx.Exec(ctx, `UPDATE purchase_orders SET status = 'CANCELLED' WHERE id = $1`, gone)
	require.NoError(t, err)
	// An older PO buys outside.
	old, _ := testutil.AcceptedPO(t, ctx, tx, line("Lama"), "")
	_, err = tx.Exec(ctx, `UPDATE purchase_orders SET purchase_tracked = FALSE WHERE id = $1`, old)
	require.NoError(t, err)
	// Late arrival, late payment, filed, cancelled.
	var item int64
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO items (name, default_unit_id, kind, created_by, updated_by)
		VALUES ('Barang Tugas ' || clock_timestamp(), $1, 'goods', 1, 1) RETURNING id`, testutil.FixtureUnitID).Scan(&item))
	for _, n := range []struct {
		status, bought string
		expected, file *string
	}{
		{"ordered", day(-5), ptr(day(-1)), nil},
		{"received", day(-31), nil, ptr("nota.pdf")},
		{"received", day(-30), nil, nil},
		{"cancelled", day(-60), ptr(day(-50)), nil},
	} {
		id := testutil.RecordPurchase(t, ctx, tx, n.status, []testutil.PurchaseLine{{ItemID: item, Qty: "1", Price: "7000"}})
		_, err := tx.Exec(ctx, `UPDATE purchases SET purchase_date = $2::date, expected_date = $3::date, receipt_object_key = $4 WHERE id = $1`,
			id, n.bought, n.expected, n.file)
		require.NoError(t, err)
	}

	after := read()
	for key, added := range map[string]int64{
		"receivables_late": 1, "payables_late": 1, "invoices_due_soon": 2, "invoices_awaiting_replacement": 1,
		"purchases_late": 1, "lines_to_order": 1, "purchases_without_receipt": 2, "quotations_unanswered": 2,
	} {
		t.Run(key, func(t *testing.T) {
			path := taskLists[key]
			switch key {
			case "invoices_due_soon":
				path = fmt.Sprintf(path, day(0), day(7))
			case "quotations_unanswered":
				path = fmt.Sprintf(path, day(-90), day(-7))
			}
			assert.Equal(t, listed(t, get(path)), after[key].Count, "the task and its list agree")
			assert.Equal(t, added, after[key].Count-before[key].Count)
		})
	}
	for key, want := range map[string]string{"receivables_late": "5000", "payables_late": "7000", "quotations_unanswered": "20000"} {
		diff := mustDecimal(t, *after[key].Amount).Sub(mustDecimal(t, *before[key].Amount))
		assert.True(t, diff.Equal(mustDecimal(t, want)), "%s adds %s", key, diff)
	}
	assert.Nil(t, after["purchases_late"].Amount, "purchasing shows no rupiah")
}

func ptr(s string) *string { return &s }

// Each role sees only its work.
func TestTasks_ByRole(t *testing.T) {
	buying := []string{"purchases_late", "lines_to_order", "purchases_without_receipt"}
	asking := []string{"quotations_unanswered"}
	money := []string{"receivables_late", "payables_late", "invoices_due_soon", "invoices_awaiting_replacement"}
	for role, want := range map[string][]string{
		"superadmin":        slices.Concat(money, asking, buying),
		"finance":           money,
		"finance_input":     {"receivables_late", "invoices_due_soon"},
		"operational":       slices.Concat(asking, buying),
		"operational_input": buying,
		"unknown":           {},
	} {
		t.Run(role, func(t *testing.T) {
			res := testutil.DoJSON(t, testutil.DashboardServerAs(t, role), http.MethodGet, "/dashboard/tasks", nil, nil)
			defer res.Body.Close()
			require.Equal(t, http.StatusOK, res.StatusCode)
			var rows []dashboard.Task
			require.NoError(t, json.NewDecoder(res.Body).Decode(&rows))
			keys := make([]string, 0, len(rows))
			for _, row := range rows {
				keys = append(keys, row.Key)
			}
			assert.Equal(t, want, keys)
		})
	}
}

// A failed count is a 500.
func TestTasks_ReadFailure(t *testing.T) {
	rec := httptest.NewRecorder()
	financeRouter(t, testutil.FakeExec{}).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/dashboard/tasks", nil))
	assert.Equal(t, http.StatusInternalServerError, rec.Code)
}

// day counts from today, WIB.
func day(n int) string { return tz.Now().AddDate(0, 0, n).Format(time.DateOnly) }
