package invoices_test

import (
	"context"
	"net/http"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// noBuyerExec returns no buyer rows.
type noBuyerExec struct {
	db.Executor
	sql string
}

func (e noBuyerExec) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	if sql == e.sql {
		return e.Executor.Query(ctx, sql, []int64{})
	}
	return e.Executor.Query(ctx, sql, args...)
}

// Reminder read failures refuse the whole export.
func TestHandler_ExportReminderFaults(t *testing.T) {
	_, tx := testutil.BeginTx(t)
	deliveredPOWithInvoice(t, tx)
	cases := []struct {
		name string
		exec db.Executor
	}{
		// Count and rows pass, contacts fail.
		{"contact query", &testutil.CountingExec{Inner: tx, FailAfter: 2}},
		// List rows stream, the contact stream drops.
		{"contact stream", &testutil.BrokenStreamExec{Inner: tx, Skip: 1}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := serve(coretaxRouter(t, tc.exec, coretaxSettings, ""), "/invoices/export.xlsx")
			require.Equal(t, http.StatusInternalServerError, rec.Code, rec.Body.String())
			assert.Equal(t, "Server sedang bermasalah. Coba lagi sebentar lagi.", problemDetail(t, rec))
		})
	}
}

// A missing buyer refuses the workbook.
func TestCoretaxXLSX_MissingBuyer(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	require.NoError(t, testutil.ResetCommercialDomain(ctx, tx))
	deliveredPOWithInvoice(t, tx)
	exec := noBuyerExec{Executor: tx, sql: testutil.Store(t).Get("clients.get_by_ids")}

	rec := serve(coretaxRouter(t, exec, coretaxSettings, templatesRoot(t)), "/invoices/coretax.xlsx")
	require.Equal(t, http.StatusInternalServerError, rec.Code, rec.Body.String())
	assert.Equal(t, "Server sedang bermasalah. Coba lagi sebentar lagi.", problemDetail(t, rec))
}

// Reminder reads surface failures.
func TestRepo_ReminderContactsFaults(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, _, invID := deliveredPOWithInvoice(t, tx)
	store := testutil.Store(t)
	cases := []struct {
		name string
		exec db.Executor
	}{
		{"query", testutil.FakeExec{}},
		{"stream", &testutil.BrokenStreamExec{Inner: tx}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := invoices.NewRepo(tc.exec, store).ReminderContacts(ctx, []int64{invID})
			assert.ErrorIs(t, err, testutil.ErrFake)
			assert.ErrorContains(t, err, "reminder contacts")
		})
	}
}
