package invoices_test

import (
	"context"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// poVersion reads the PO's row version.
func poVersion(t *testing.T, ctx context.Context, repo *purchaseorders.Repo, id int64) int32 {
	t.Helper()
	po, err := repo.GetByID(ctx, id)
	require.NoError(t, err)
	return po.RowVersion
}

// singleLine bills qty at 100000.
func singleLine(qty string) purchaseorders.UpdateItemsRequest {
	unit := seedUnitID
	address := "Jl. Pelabuhan 1, Jakarta"
	// The Pengganti gate needs a supplier.
	item, vendor, cost := int64(1), testutil.SeedVendorID, "50000"
	return purchaseorders.UpdateItemsRequest{
		DiscountPct: "0", ShippingAddress: &address,
		Items: []purchaseorders.UpdateItemsLine{{
			ItemName: "Test Product", Qty: qty, UnitID: &unit, SellingPrice: "100000",
			OfferedItemID: &item, VendorID: &vendor, CostPrice: &cost,
		}},
	}
}

// No Rp 0 Pengganti is issued.
func TestReplace_RefusesPOWithoutProduct(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, poID, invID := deliveredPOWithInvoice(t, tx)
	repo := invoices.NewRepo(tx, testutil.Store(t))
	note := "Salah jumlah"
	require.NoError(t, repo.ChangeStatus(ctx, invID, invoices.ChangeStatusRequest{
		Status: invoices.StatusCancelled, Note: &note,
	}, seedUserID))
	_, err := tx.Exec(ctx, `
		UPDATE purchase_order_items SET qty = 0 WHERE po_id = $1 AND item_type = 'product'`, poID)
	require.NoError(t, err)

	_, err = repo.Replace(ctx, invID, seedUserID)
	// The PO gate names the 0 quantity.
	var gate *invoices.GateError
	require.ErrorAs(t, err, &gate)
	require.Len(t, gate.Issues, 1)
	assert.Equal(t, purchaseorders.GapLinesQty, gate.Issues[0].Missing[0].Code)
}

// Pengganti bills the corrected PO lines.
func TestReplace_BillsCorrectedPoLines(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, poID, invID := deliveredPOWithInvoice(t, tx)
	store := testutil.Store(t)
	repo := invoices.NewRepo(tx, store)
	porepo := purchaseorders.NewRepo(tx, store)

	note := "Salah jumlah"
	require.NoError(t, repo.ChangeStatus(ctx, invID, invoices.ChangeStatusRequest{
		Status: invoices.StatusCancelled, Note: &note,
	}, seedUserID))
	_, err := porepo.UpdateItems(ctx, poID, singleLine("1"), seedUserID, poVersion(t, ctx, porepo, poID))
	require.NoError(t, err)

	det, err := repo.Replace(ctx, invID, seedUserID)
	require.NoError(t, err)
	require.NotNil(t, det.Dpp)
	assert.Equal(t, "100000.00", *det.Dpp)

	// The live Pengganti locks the lines again.
	_, err = porepo.UpdateItems(ctx, poID, singleLine("5"), seedUserID, poVersion(t, ctx, porepo, poID))
	require.ErrorIs(t, err, purchaseorders.ErrLocked)
}

// Pengganti waits on the PO row lock.
func TestReplace_SerialisesWithPoEdit(t *testing.T) {
	ctx := context.Background()
	pool := testutil.Pool(t)
	store := testutil.Store(t)
	cleaner := testutil.NewCleaner(t)
	note := "Salah jumlah"
	cancelled := func(t *testing.T) (int64, int64) {
		t.Helper()
		poID, invID := committedInvoice(t, cleaner)
		require.NoError(t, invoices.NewRepo(pool, store).ChangeStatus(ctx, invID, invoices.ChangeStatusRequest{
			Status: invoices.StatusCancelled, Note: &note,
		}, seedUserID))
		return poID, invID
	}

	t.Run("a replacement in flight refuses the edit", func(t *testing.T) {
		poID, invID := cancelled(t)

		tx, err := pool.Begin(ctx)
		require.NoError(t, err)
		defer func() { _ = tx.Rollback(ctx) }()
		_, err = invoices.NewRepo(tx, store).Replace(ctx, invID, seedUserID)
		require.NoError(t, err)

		porepo := purchaseorders.NewRepo(pool, store)
		seen := poVersion(t, ctx, porepo, poID)
		done := make(chan error, 1)
		go func() {
			_, err := porepo.UpdateItems(ctx, poID, singleLine("1"), seedUserID, seen)
			done <- err
		}()
		select {
		case err := <-done:
			t.Fatalf("edit did not wait for the pengganti: %v", err)
		case <-time.After(raceWait):
		}
		require.NoError(t, tx.Commit(ctx))
		require.ErrorIs(t, <-done, purchaseorders.ErrLocked)
	})

	t.Run("an edit in flight is billed by the replacement", func(t *testing.T) {
		poID, invID := cancelled(t)

		tx, err := pool.Begin(ctx)
		require.NoError(t, err)
		defer func() { _ = tx.Rollback(ctx) }()
		_, err = purchaseorders.NewRepo(tx, store).UpdateItems(ctx, poID, singleLine("1"), seedUserID, poVersion(t, ctx, purchaseorders.NewRepo(tx, store), poID))
		require.NoError(t, err)

		type replaced struct {
			det invoices.InvoiceDetail
			err error
		}
		done := make(chan replaced, 1)
		go func() {
			det, err := invoices.NewRepo(pool, store).Replace(ctx, invID, seedUserID)
			done <- replaced{det, err}
		}()
		select {
		case r := <-done:
			t.Fatalf("pengganti did not wait for the edit: %v", r.err)
		case <-time.After(raceWait):
		}
		require.NoError(t, tx.Commit(ctx))
		r := <-done
		require.NoError(t, r.err)
		require.NotNil(t, r.det.Dpp)
		assert.Equal(t, "100000.00", *r.det.Dpp)
	})
}

// A Pengganti passes the delivery gate.
func TestHandler_Replace_RunsPoGate(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, poID, invID := deliveredPOWithInvoice(t, tx)
	repo := invoices.NewRepo(tx, testutil.Store(t))
	require.NoError(t, repo.ChangeStatus(ctx, invID, move(invoices.StatusCancelled), seedUserID))
	// Ubah PO dropped the line's vendor.
	_, err := tx.Exec(ctx, `
		UPDATE purchase_order_items SET vendor_product_id = NULL
		WHERE po_id = $1 AND item_type = 'product'`, poID)
	require.NoError(t, err)

	srv := assetServer(t, tx)
	code, body := call(t, srv, http.MethodPost, fmt.Sprintf("/invoices/%d/replacement", invID), nil)
	require.Equal(t, http.StatusUnprocessableEntity, code)
	assert.Equal(t, purchaseorders.IncompleteCode, body["code"])
	issues, ok := body["issues"].([]any)
	require.True(t, ok, "issues %v", body)
	require.Len(t, issues, 1)
	issue := issues[0].(map[string]any)
	assert.Equal(t, "line", issue["kind"])
	assert.Equal(t, "Produk 1 (Test Product): vendor belum dipilih", issue["message"])

	// Nothing was issued.
	det, err := repo.GetDetail(ctx, invID)
	require.NoError(t, err)
	assert.Nil(t, det.ReplacedByInvoiceID)
}
