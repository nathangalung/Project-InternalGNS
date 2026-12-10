package cashentries_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/cashentries"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// readHistory decodes one history list.
func readHistory(t *testing.T, srv *httptest.Server, path string) ([]cashentries.HistoryEntry, http.Header) {
	t.Helper()
	code, raw, header := call(t, srv, http.MethodGet, path, nil, nil)
	require.Equal(t, http.StatusOK, code, string(raw))
	var out []cashentries.HistoryEntry
	require.NoError(t, json.Unmarshal(raw, &out))
	return out, header
}

// Create, edit and delete each leave a row.
func TestHandler_HistoryTrail(t *testing.T) {
	// Finance input keeps adding and editing.
	srv, tx := server(t, roles.FinanceInput)
	head := httptest.NewServer(headRouter(t, tx))
	t.Cleanup(head.Close)

	e := create(t, srv, valid())
	path := "/cash-entries/" + strconv.FormatInt(e.ID, 10)
	edited := valid()
	edited.Amount = "5000000"
	edited.Category = "Sewa Gudang"
	code, raw, _ := call(t, srv, http.MethodPut, path, edited,
		map[string]string{"If-Match": strconv.Itoa(int(e.RowVersion))})
	require.Equal(t, http.StatusOK, code, string(raw))

	// A stale edit logs nothing.
	code, _, _ = call(t, srv, http.MethodPut, path, valid(),
		map[string]string{"If-Match": strconv.Itoa(int(e.RowVersion))})
	require.Equal(t, http.StatusConflict, code)

	code, _, _ = call(t, head, http.MethodDelete, path, nil, nil)
	require.Equal(t, http.StatusNoContent, code)

	list, _ := readHistory(t, head, path+"/history")
	require.Len(t, list, 3)
	want := []struct {
		action        cashentries.HistoryAction
		before, after string
	}{
		{cashentries.ActionCreate, "", "4500000.00"},
		{cashentries.ActionUpdate, "4500000.00", "5000000.00"},
		{cashentries.ActionDelete, "5000000.00", ""},
	}
	amount := func(v *cashentries.EntryValues) string {
		if v == nil {
			return ""
		}
		return v.Amount
	}
	for i, w := range want {
		assert.Equal(t, e.ID, list[i].EntryID)
		assert.Equal(t, w.action, list[i].Action)
		assert.Equal(t, w.before, amount(list[i].Before))
		assert.Equal(t, w.after, amount(list[i].After))
		assert.NotEmpty(t, list[i].ChangedByName)
	}
	assert.Equal(t, "Sewa Kantor", list[1].Before.Category)
	assert.Equal(t, "Sewa Gudang", list[1].After.Category)
	assert.Equal(t, "2026-09-15", list[2].Before.EntryDate)

	deleted, header := readHistory(t, head, "/cash-entries/deleted?limit=100")
	require.NotEmpty(t, deleted)
	assert.Equal(t, e.ID, deleted[0].EntryID, "newest delete first")
	assert.Equal(t, cashentries.ActionDelete, deleted[0].Action)
	total, err := strconv.Atoi(header.Get("X-Total-Count"))
	require.NoError(t, err)
	assert.GreaterOrEqual(t, total, 1)
}

// An entry without history reads empty.
func TestHandler_HistoryEmpty(t *testing.T) {
	srv, _ := server(t, roles.Superadmin)
	list, _ := readHistory(t, srv, "/cash-entries/999999999/history")
	assert.Empty(t, list)
	assert.NotNil(t, list)
	code, _, _ := call(t, srv, http.MethodGet, "/cash-entries/x/history", nil, nil)
	assert.Equal(t, http.StatusBadRequest, code)
}

// queryFails breaks Query, keeps QueryRow.
type queryFails struct{ pgx.Tx }

func (queryFails) Query(context.Context, string, ...any) (pgx.Rows, error) {
	return nil, testutil.ErrFake
}

// A failed page read after the count.
func TestRepo_DeletedPageFails(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, _, err := cashentries.NewRepo(queryFails{tx}, testutil.Store(t)).Deleted(ctx, 10, 0)
	assert.ErrorIs(t, err, testutil.ErrFake)
}
