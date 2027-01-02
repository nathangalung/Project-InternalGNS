package dashboard_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/xuri/excelize/v2"

	"github.com/nathangalung/internalgns/apps/api/internal/dashboard"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

func financeRouter(t *testing.T, exec db.Executor) http.Handler {
	return roleRouter(t, exec, "finance")
}

// roleRouter mounts dashboard as a role.
func roleRouter(t *testing.T, exec db.Executor, role string) http.Handler {
	t.Helper()
	r := chi.NewRouter()
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			next.ServeHTTP(w, req.WithContext(deps.WithUserRole(req.Context(), role)))
		})
	})
	r.Mount("/dashboard", dashboard.Routes(deps.Deps{Pool: exec, Queries: testutil.Store(t)}))
	return r
}

// Export failures map to statuses.
func TestHandler_Export_Failures(t *testing.T) {
	pool := testutil.Pool(t)
	cases := []struct {
		name   string
		exec   db.Executor
		query  string
		want   int
		detail string
	}{
		{name: "from is not a day", exec: pool, query: "?from=abc", want: http.StatusBadRequest, detail: "invalid from date"},
		{name: "the range is reversed", exec: pool, query: "?from=2031-02-01&to=2031-01-01", want: http.StatusBadRequest, detail: "to must be after from"},
		{name: "totals read fails", exec: testutil.FakeExec{}, query: "?from=2031-01-01&to=2032-01-01", want: http.StatusInternalServerError},
		{name: "series read fails", exec: &testutil.CountingExec{Inner: pool, FailAfter: 1}, query: "?from=2031-01-01&to=2032-01-01", want: http.StatusInternalServerError},
		{name: "last series read fails", exec: &testutil.CountingExec{Inner: pool, FailAfter: 5}, query: "?from=2031-01-01&to=2032-01-01", want: http.StatusInternalServerError},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			financeRouter(t, tc.exec).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/dashboard/export.xlsx"+tc.query, nil))
			assert.Equal(t, tc.want, rec.Code, rec.Body.String())
			assert.Contains(t, rec.Header().Get("Content-Type"), "application/problem+json")
			if tc.detail != "" {
				var p struct {
					Detail string `json:"detail"`
				}
				require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &p))
				assert.Equal(t, tc.detail, p.Detail)
			}
		})
	}
}

// The export names its last day.
func TestHandler_Export_Period(t *testing.T) {
	rec := httptest.NewRecorder()
	financeRouter(t, testutil.Pool(t)).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/dashboard/export.xlsx?from=2031-01-01&to=2031-04-01", nil))
	require.Equal(t, http.StatusOK, rec.Code)
	assert.Equal(t, `attachment; filename="dashboard-export-2031-01-01_2031-03-31.xlsx"`, rec.Header().Get("Content-Disposition"))

	f, err := excelize.OpenReader(rec.Body)
	require.NoError(t, err)
	period, err := f.GetCellValue("Ringkasan", "B2")
	require.NoError(t, err)
	assert.Equal(t, "01/01/2031 sampai 31/03/2031", period)
}

// Tile read failure fails summary.
func TestSummary_TileReadFailure(t *testing.T) {
	exec := &testutil.CountingExec{Inner: testutil.Pool(t), FailAfter: 1}

	_, err := dashboard.NewRepo(exec, testutil.Store(t)).Summary(context.Background(), nil, nil)
	assert.ErrorIs(t, err, testutil.ErrFake)

	rec := httptest.NewRecorder()
	exec = &testutil.CountingExec{Inner: testutil.Pool(t), FailAfter: 1}
	financeRouter(t, exec).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/dashboard/summary", nil))
	assert.Equal(t, http.StatusInternalServerError, rec.Code)
}

// Broken streams fail the summary.
func TestSummary_BrokenStreams(t *testing.T) {
	cases := []struct {
		name       string
		skip       int
		rowsBefore int
	}{
		{name: "totals", skip: 0},
		{name: "tile row", skip: 1, rowsBefore: 1},
		{name: "tile stream end", skip: 1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			exec := &testutil.BrokenStreamExec{Inner: testutil.Pool(t), Skip: tc.skip, RowsBefore: tc.rowsBefore}
			s, err := dashboard.NewRepo(exec, testutil.Store(t)).Summary(context.Background(), nil, nil)
			assert.ErrorIs(t, err, testutil.ErrFake)
			assert.Empty(t, s.QuotationStatuses, "no tiles from a broken read")
		})
	}
}
