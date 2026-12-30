package cashentries_test

import (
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

// vendorPayment links an entry to a nota.
func vendorPayment(t *testing.T, tx pgx.Tx) int64 {
	t.Helper()
	ctx := t.Context()
	var item int64
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO items (name, default_unit_id, kind, created_by, updated_by)
		VALUES ('Barang Kas ' || clock_timestamp(), $1, 'goods', 1, 1) RETURNING id`, testutil.FixtureUnitID).Scan(&item))
	nota := testutil.RecordPurchase(t, ctx, tx, "ordered", []testutil.PurchaseLine{{ItemID: item, Qty: "1", Price: "90000"}})
	var id int64
	require.NoError(t, tx.QueryRow(ctx,
		`SELECT fn_purchase_pay($1, 0, NULL, CURRENT_DATE, 'out', 90000, 'Bayar Uji Tertaut', 1)`, nota).Scan(&id))
	return id
}

// Payments show for the head, never change here.
func TestHandler_LinkedEntries(t *testing.T) {
	staff, tx := server(t, roles.FinanceInput)
	head := httptest.NewServer(headRouter(t, tx))
	t.Cleanup(head.Close)
	id := vendorPayment(t, tx)

	find := func(srv *httptest.Server) (rows []cashentries.Entry, out string) {
		code, raw, _ := call(t, srv, http.MethodGet, "/cash-entries/?q=Bayar+Uji+Tertaut", nil, nil)
		require.Equal(t, http.StatusOK, code)
		require.NoError(t, json.Unmarshal(raw, &rows))
		var s cashentries.Summary
		_, raw, _ = call(t, srv, http.MethodGet, "/cash-entries/summary?q=Bayar+Uji+Tertaut", nil, nil)
		require.NoError(t, json.Unmarshal(raw, &s))
		return rows, s.TotalOut
	}
	rows, out := find(head)
	require.Len(t, rows, 1)
	assert.NotNil(t, rows[0].PurchaseNo)
	assert.Equal(t, "90000.00", out)
	rows, out = find(staff)
	assert.Empty(t, rows, "vendor money stays with the head")
	assert.Equal(t, "0", out)

	path := "/cash-entries/" + strconv.FormatInt(id, 10)
	code, _, _ := call(t, head, http.MethodPut, path, valid(), map[string]string{"If-Match": "0"})
	assert.Equal(t, http.StatusConflict, code)
	code, raw, _ := call(t, head, http.MethodGet, path+"/proof/download-url", nil, nil)
	assert.Equal(t, http.StatusNotFound, code)
	assert.Contains(t, string(raw), "tidak punya bukti")
	code, _, _ = call(t, head, http.MethodDelete, path, nil, nil)
	assert.Equal(t, http.StatusNoContent, code)
	code, _, _ = call(t, head, http.MethodDelete, path, nil, nil)
	assert.Equal(t, http.StatusNotFound, code)
}

// An entry moves between accounts, or stays.
func TestHandler_EntryAccount(t *testing.T) {
	srv, tx := server(t, roles.Superadmin)
	var bank int64
	require.NoError(t, tx.QueryRow(t.Context(), `
		SELECT fn_bank_account_save(NULL, 0, 'Bank Kas Uji', NULL, 0, CURRENT_DATE, TRUE, 1)`).Scan(&bank))
	e := create(t, srv, valid())
	assert.Equal(t, "Rekening Utama", e.AccountName)
	put := func(in cashentries.EntryInput) cashentries.Entry {
		code, raw, _ := call(t, srv, http.MethodPut, "/cash-entries/"+strconv.FormatInt(e.ID, 10), in,
			map[string]string{"If-Match": strconv.Itoa(int(e.RowVersion))})
		require.Equal(t, http.StatusOK, code, string(raw))
		require.NoError(t, json.Unmarshal(raw, &e))
		return e
	}
	moved := valid()
	moved.AccountID = &bank
	assert.Equal(t, "Bank Kas Uji", put(moved).AccountName)
	_, err := tx.Exec(t.Context(), `UPDATE bank_accounts SET is_active = FALSE WHERE id = $1`, bank)
	require.NoError(t, err)
	assert.Equal(t, bank, put(valid()).AccountID, "absent keeps it, retired too")

	code, raw, _ := call(t, srv, http.MethodGet, "/cash-entries/?accountId="+strconv.FormatInt(bank, 10), nil, nil)
	require.Equal(t, http.StatusOK, code)
	var rows []cashentries.Entry
	require.NoError(t, json.Unmarshal(raw, &rows))
	assert.Len(t, rows, 1)

	code, raw, _ = call(t, srv, http.MethodPost, "/cash-entries/", moved, nil)
	assert.Equal(t, http.StatusUnprocessableEntity, code)
	assert.Contains(t, string(raw), "accountId", "a retired account takes no new entry")
}

func TestRepo_ProofKey(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := cashentries.NewRepo(tx, testutil.Store(t))
	id := vendorPayment(t, tx)
	key, err := repo.ProofKey(ctx, id)
	require.NoError(t, err)
	assert.Empty(t, key)
	_, err = tx.Exec(ctx, `UPDATE cash_entries SET proof_key = 'a.pdf' WHERE id = $1`, id)
	require.NoError(t, err)
	key, err = repo.ProofKey(ctx, id)
	require.NoError(t, err)
	assert.Equal(t, "a.pdf", key)
	_, err = repo.ProofKey(ctx, 1<<40)
	require.ErrorIs(t, err, cashentries.ErrNotFound)
	_, err = cashentries.NewRepo(testutil.FakeExec{}, testutil.Store(t)).ProofKey(ctx, id)
	require.ErrorIs(t, err, testutil.ErrFake)
}
