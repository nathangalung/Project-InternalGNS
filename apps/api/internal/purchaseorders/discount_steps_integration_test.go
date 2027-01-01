package purchaseorders_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// stepsPO: 10% then 100.01.
func stepsPO(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
	t.Helper()
	off := false
	qrepo := quotations.NewRepo(tx, testutil.Store(t))
	qid, err := qrepo.Create(ctx, quotations.CreateRequest{
		ValidityDays: testutil.Validity(), CompanyClientID: seedCompanyID,
		DiscountPct: "0", DiscountSteps: percentThenNominal(),
		Items: testutil.OfferLines(t, ctx, tx, []quotations.CreateItem{
			{RequestedName: "TALI TAMBAT", Qty: "1.5", UnitID: seedUnitID, SellingPrice: "3333.33", ShipDestination: new("Kapal Uji")},
			{RequestedName: "BAUT M12", Qty: "1", UnitID: seedUnitID, SellingPrice: "9999", IsAvailable: &off},
			{RequestedName: "SEGEL KARET", Qty: "2", UnitID: seedUnitID, SellingPrice: "2500", ShipDestination: new("Kapal Uji")},
		}),
	}, seedUserID)
	require.NoError(t, err)
	require.NoError(t, qrepo.ChangeStatus(ctx, qid, "sent", nil, seedUserID))
	require.NoError(t, qrepo.ChangeStatus(ctx, qid, "accepted", nil, seedUserID))
	po, err := purchaseorders.NewRepo(tx, testutil.Store(t)).GetByQuotation(ctx, qid)
	require.NoError(t, err)
	return po.ID
}

// subtotals lists product line nets.
func subtotals(t *testing.T, ctx context.Context, repo *purchaseorders.Repo, poID int64) []string {
	t.Helper()
	lines, err := repo.ListItems(ctx, poID)
	require.NoError(t, err)
	var out []string
	for _, l := range lines {
		if l.ItemType == "product" {
			out = append(out, l.Subtotal)
		}
	}
	return out
}

// editLines resends stored lines.
func editLines(t *testing.T, ctx context.Context, repo *purchaseorders.Repo, poID int64) []purchaseorders.UpdateItemsLine {
	t.Helper()
	lines, err := repo.ListItems(ctx, poID)
	require.NoError(t, err)
	var out []purchaseorders.UpdateItemsLine
	for _, l := range lines {
		if l.ItemType != "product" {
			continue
		}
		out = append(out, purchaseorders.UpdateItemsLine{
			ID: &l.ID, QuotationItemID: l.QuotationItemID, OfferedItemID: l.OfferedItemID,
			ItemName: l.ItemName, Qty: l.Qty, UnitID: l.UnitID, SellingPrice: l.SellingPrice,
			CostPrice: l.CostPrice, VendorProductID: l.VendorProductID,
		})
	}
	return out
}

// Acceptance copies, Ubah respreads.
func TestDiscountSteps_POCreateAndEdit(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	poID := stepsPO(t, ctx, tx)
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))
	po, err := repo.GetByID(ctx, poID)
	require.NoError(t, err)
	assert.Equal(t, []validate.DiscountStep{
		{Kind: "pct", Value: "10.00", Amount: "1000.00"},
		{Kind: "nominal", Value: "100.01", Amount: "100.01"},
	}, po.DiscountSteps)
	assert.Equal(t, "0.00", po.DiscountPct)
	assert.Equal(t, "1100.01", po.PoTotalDiscount)
	assert.Equal(t, []string{"4449.99", "4450.00"}, subtotals(t, ctx, repo, poID), "the unoffered line stays out")

	// Qty 0 takes no share.
	lines := editLines(t, ctx, repo, poID)
	qty0 := lines[1]
	qty0.ID, qty0.QuotationItemID, qty0.Qty, qty0.SellingPrice = nil, nil, "0", "7000"
	lines = append(lines, qty0)
	save := func(req purchaseorders.UpdateItemsRequest) error {
		_, err := repo.UpdateItems(ctx, poID, req, seedUserID, poVersion(t, ctx, repo, poID))
		return err
	}
	require.NoError(t, save(purchaseorders.UpdateItemsRequest{DiscountPct: "0", DiscountSteps: percentThenNominal(), Items: lines}))
	assert.Equal(t, []string{"4449.99", "4450.00", "0.00"}, subtotals(t, ctx, repo, poID))

	// Repriced spread follows lines.
	lines = editLines(t, ctx, repo, poID)
	lines[1].SellingPrice = "5000"
	require.NoError(t, save(purchaseorders.UpdateItemsRequest{DiscountPct: "0", DiscountSteps: percentThenNominal(), Items: lines}))
	assert.Equal(t, []string{"4466.66", "8933.33", "0.00"}, subtotals(t, ctx, repo, poID))

	// Over the gross is refused.
	_, err = tx.Exec(ctx, `SAVEPOINT s`)
	require.NoError(t, err)
	over := []validate.DiscountStep{{Kind: "nominal", Value: "15000.01"}}
	err = save(purchaseorders.UpdateItemsRequest{DiscountPct: "0", DiscountSteps: over, Items: lines})
	var pgErr *pgconn.PgError
	require.True(t, errors.As(err, &pgErr), "got %v", err)
	assert.Equal(t, "discountSteps", pgErr.ColumnName)
	_, err = tx.Exec(ctx, `ROLLBACK TO SAVEPOINT s`)
	require.NoError(t, err)

	// Percent mode clears steps.
	require.NoError(t, save(purchaseorders.UpdateItemsRequest{DiscountPct: "10", Items: lines}))
	po, err = repo.GetByID(ctx, poID)
	require.NoError(t, err)
	assert.Nil(t, po.DiscountSteps)
	assert.Equal(t, "1500.00", po.PoTotalDiscount)
}

// Input neither sees nor changes.
func TestHandler_POInputKeepsSteps(t *testing.T) {
	ctx, tx, srv := txServer(t)
	poID := stepsPO(t, ctx, tx)
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))
	path := fmt.Sprintf("/purchase-orders/%d", poID)
	assert.Len(t, decodeMap[map[string]any](t, srv, path, roles.Operational)["discountSteps"], 2)
	assert.NotContains(t, decodeMap[map[string]any](t, srv, path, roles.OperationalInput), "discountSteps")

	po, err := repo.GetByID(ctx, poID)
	require.NoError(t, err)
	h := map[string]string{"If-Match": strconv.Itoa(int(po.RowVersion)), roleHeader: roles.OperationalInput}
	res := testutil.DoJSON(t, srv, http.MethodPut, path+"/items", purchaseorders.UpdateItemsRequest{
		DiscountPct: "50", Items: editLines(t, ctx, repo, poID),
	}, h)
	res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	po, err = repo.GetByID(ctx, poID)
	require.NoError(t, err)
	assert.Len(t, po.DiscountSteps, 2)
	assert.Equal(t, "1100.01", po.PoTotalDiscount)

	// Negative step is field error.
	h = map[string]string{"If-Match": strconv.Itoa(int(po.RowVersion))}
	res = testutil.DoJSON(t, srv, http.MethodPut, path+"/items", purchaseorders.UpdateItemsRequest{
		DiscountPct: "0", DiscountSteps: []validate.DiscountStep{{Kind: "pct", Value: "5"}, {Kind: "nominal", Value: "-5"}}, Items: editLines(t, ctx, repo, poID),
	}, h)
	p := readProblem(t, res)
	res.Body.Close()
	assert.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
	assert.Equal(t, validate.MsgDiscountNominal, p.Fields["discountSteps[1].value"])
}

// percentThenNominal is 10% then 100.01.
func percentThenNominal() []validate.DiscountStep {
	return []validate.DiscountStep{{Kind: "pct", Value: "10"}, {Kind: "nominal", Value: "100.01"}}
}

// A single pct step: percent mode.
func TestHandler_POSinglePctStepIsPercent(t *testing.T) {
	ctx, tx, srv := txServer(t)
	poID := stepsPO(t, ctx, tx)
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))
	po, err := repo.GetByID(ctx, poID)
	require.NoError(t, err)
	h := map[string]string{"If-Match": strconv.Itoa(int(po.RowVersion))}
	res := testutil.DoJSON(t, srv, http.MethodPut, fmt.Sprintf("/purchase-orders/%d/items", poID),
		purchaseorders.UpdateItemsRequest{
			DiscountPct: "0", DiscountSteps: []validate.DiscountStep{{Kind: "pct", Value: "7.5"}},
			Items: editLines(t, ctx, repo, poID),
		}, h)
	res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	po, err = repo.GetByID(ctx, poID)
	require.NoError(t, err)
	assert.Nil(t, po.DiscountSteps)
	assert.Equal(t, "7.50", po.DiscountPct)
	assert.Equal(t, "750.00", po.PoTotalDiscount)
}
