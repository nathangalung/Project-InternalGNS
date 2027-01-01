package invoices_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Terms, reference and PPN follow the PO.
func TestInvoice_TermsRefFromPO(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	str := func(s string) *string { return &s }
	_, poID, invID := deliverQuotation(t, tx, quotations.CreateRequest{
		ValidityDays:    testutil.Validity(),
		CompanyClientID: seedCompanyID,
		DiscountPct:     "0",
		PaymentTerms:    str("7 days"),
		ClientRefNo:     str("RFQ-Q"),
		Items: []quotations.CreateItem{{
			RequestedName: "Terms Product", Qty: "1", UnitID: seedUnitID, SellingPrice: "100000",
		}},
	})
	store := testutil.Store(t)
	repo := invoices.NewRepo(tx, store)
	porepo := purchaseorders.NewRepo(tx, store)
	det, err := repo.GetDetail(ctx, invID)
	require.NoError(t, err)
	assert.Equal(t, str("7 days"), det.PaymentTerms)
	assert.Equal(t, str("RFQ-Q"), det.ClientRefNo, "the client card shows the reference")

	edit := singleLine("1")
	edit.PaymentTerms, edit.ClientRefNo, edit.PPNEnabled = str("Net 45"), str("PO-REF"), new(bool)
	// A live invoice locks the PO.
	sp, err := tx.Begin(ctx)
	require.NoError(t, err)
	_, err = purchaseorders.NewRepo(sp, store).UpdateItems(ctx, poID, edit, seedUserID, poVersion(t, ctx, purchaseorders.NewRepo(sp, store), poID))
	require.ErrorIs(t, err, purchaseorders.ErrLocked)
	require.NoError(t, sp.Rollback(ctx))

	note := "Salah termin"
	require.NoError(t, repo.ChangeStatus(ctx, invID, invoices.ChangeStatusRequest{
		Status: invoices.StatusCancelled, Note: &note,
	}, seedUserID))
	_, err = porepo.UpdateItems(ctx, poID, edit, seedUserID, poVersion(t, ctx, porepo, poID))
	require.NoError(t, err)

	old, err := repo.GetDetail(ctx, invID)
	require.NoError(t, err)
	assert.Equal(t, str("7 days"), old.PaymentTerms, "a filed invoice keeps its terms")
	assert.Equal(t, str("RFQ-Q"), old.ClientRefNo, "a filed invoice keeps its reference")
	assert.True(t, old.PPNEnabled)

	replacement, err := repo.Replace(ctx, invID, seedUserID)
	require.NoError(t, err)
	assert.Equal(t, str("Net 45"), replacement.PaymentTerms)
	assert.Equal(t, 45, dueAfter(t, replacement))
	assert.Equal(t, str("PO-REF"), replacement.ClientRefNo)
	assert.False(t, replacement.PPNEnabled)
}
