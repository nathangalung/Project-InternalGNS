package purchaseorders_test

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Accept a quotation with terms and reference.
func acceptedWithTerms(t *testing.T, tx pgx.Tx, terms, ref *string) (int64, int64) {
	t.Helper()
	ctx := context.Background()
	qrepo := quotations.NewRepo(tx, testutil.Store(t))
	qid, err := qrepo.Create(ctx, quotations.CreateRequest{
		ValidityDays:    testutil.Validity(),
		CompanyClientID: seedCompanyID,
		DiscountPct:     "0",
		PaymentTerms:    terms,
		ClientRefNo:     ref,
		Items: testutil.OfferLines(t, ctx, tx, []quotations.CreateItem{{
			RequestedName: "Terms Product", Qty: "2", UnitID: seedUnitID, SellingPrice: "100000",
			ShipDestination: strPtr("Kapal Uji"),
		}}),
	}, seedUserID)
	require.NoError(t, err)
	require.NoError(t, qrepo.ChangeStatus(ctx, qid, "sent", nil, seedUserID))
	require.NoError(t, qrepo.ChangeStatus(ctx, qid, "accepted", nil, seedUserID))
	po, err := purchaseorders.NewRepo(tx, testutil.Store(t)).GetByQuotation(ctx, qid)
	require.NoError(t, err)
	return qid, po.ID
}

// Accepting copies terms and reference, trimmed.
func TestPO_TermsRefCopiedOnAccept(t *testing.T) {
	cases := []struct {
		name               string
		terms, ref         *string
		wantTerms, wantRef *string
	}{
		{"both", strPtr("  14 days "), strPtr(" RFQ-77 "), strPtr("14 days"), strPtr("RFQ-77")},
		{"none", nil, nil, nil, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx, tx := testutil.BeginTx(t)
			_, poID := acceptedWithTerms(t, tx, tc.terms, tc.ref)
			po, err := purchaseorders.NewRepo(tx, testutil.Store(t)).GetByID(ctx, poID)
			require.NoError(t, err)
			assert.Equal(t, tc.wantTerms, po.PaymentTerms)
			assert.Equal(t, tc.wantRef, po.ClientRefNo)
		})
	}
}

// Ubah PO sets PPN, terms and reference.
func TestRepo_UpdateItems_TermsRefPPN(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	qid, poID := acceptedWithTerms(t, tx, strPtr("14 days"), strPtr("RFQ-1"))
	testutil.EnterPONumber(t, ctx, tx, poID)
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))
	lines, err := repo.ListItems(ctx, poID)
	require.NoError(t, err)
	line := lines[0]
	edit := func(ppn *bool, terms, ref *string) purchaseorders.PurchaseOrder {
		t.Helper()
		po, err := repo.GetByID(ctx, poID)
		require.NoError(t, err)
		_, err = repo.UpdateItems(ctx, poID, purchaseorders.UpdateItemsRequest{
			DiscountPct: "0", PPNEnabled: ppn, PaymentTerms: terms, ClientRefNo: ref,
			Items: []purchaseorders.UpdateItemsLine{{
				ID: &line.ID, QuotationItemID: line.QuotationItemID, OfferedItemID: line.OfferedItemID,
				ItemName: line.ItemName, Qty: "2", UnitID: line.UnitID, SellingPrice: "100000",
				CostPrice: line.CostPrice, VendorProductID: line.VendorProductID,
			}},
		}, seedUserID, po.RowVersion)
		require.NoError(t, err)
		po, err = repo.GetByID(ctx, poID)
		require.NoError(t, err)
		return po
	}

	po := edit(boolPtr(false), strPtr(" Net 45 "), strPtr("PO-9"))
	assert.False(t, po.PPNEnabled)
	assert.Equal(t, "0.00", po.PoPpnAmount, "totals follow the PO's PPN")
	assert.Equal(t, po.PoSubtotal, po.PoGrandTotal)
	assert.Equal(t, strPtr("Net 45"), po.PaymentTerms)
	assert.Equal(t, strPtr("PO-9"), po.ClientRefNo)

	po = edit(nil, nil, nil)
	assert.False(t, po.PPNEnabled, "absent keeps the PPN")
	assert.Equal(t, strPtr("Net 45"), po.PaymentTerms, "absent keeps the terms")
	assert.Equal(t, strPtr("PO-9"), po.ClientRefNo)

	po = edit(boolPtr(true), strPtr("  "), strPtr(""))
	assert.True(t, po.PPNEnabled)
	assert.Equal(t, "22000.00", po.PoPpnAmount)
	assert.Nil(t, po.PaymentTerms, "blank clears")
	assert.Nil(t, po.ClientRefNo)

	// The quotation keeps its own.
	q, err := quotations.NewRepo(tx, testutil.Store(t)).GetDetail(ctx, qid)
	require.NoError(t, err)
	assert.Equal(t, strPtr("14 days"), q.PaymentTerms)
	assert.Equal(t, strPtr("RFQ-1"), q.ClientRefNo)
	assert.True(t, q.PPNEnabled)
}

// The head saves PPN, terms and reference.
func TestHandler_POHeadSetsTermsRefPPN(t *testing.T) {
	ctx, tx, srv := txServer(t)
	_, poID := acceptedWithTerms(t, tx, strPtr("14 days"), strPtr("RFQ-1"))
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))
	lines, err := repo.ListItems(ctx, poID)
	require.NoError(t, err)
	line := lines[0]
	before, err := repo.GetByID(ctx, poID)
	require.NoError(t, err)
	h := map[string]string{"If-Match": strconv.Itoa(int(before.RowVersion)), roleHeader: roles.Operational}
	res := doJSONWithHeaders(t, srv, http.MethodPut, fmt.Sprintf("/purchase-orders/%d/items", poID),
		purchaseorders.UpdateItemsRequest{
			DiscountPct: "0", PPNEnabled: boolPtr(false), PaymentTerms: strPtr("Net 60"),
			ClientRefNo: strPtr("PO-HEAD"),
			Items: []purchaseorders.UpdateItemsLine{{
				ID: &line.ID, QuotationItemID: line.QuotationItemID, OfferedItemID: line.OfferedItemID,
				ItemName: line.ItemName, Qty: "2", UnitID: line.UnitID, SellingPrice: "100000",
				CostPrice: line.CostPrice, VendorProductID: line.VendorProductID,
			}},
		}, h)
	res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	po, err := repo.GetByID(ctx, poID)
	require.NoError(t, err)
	assert.False(t, po.PPNEnabled)
	assert.Equal(t, strPtr("Net 60"), po.PaymentTerms)
	assert.Equal(t, strPtr("PO-HEAD"), po.ClientRefNo)
}

// Ubah PO writes the quotation's shipping line.
func TestRepo_UpdateItems_ShippingLineAsQuotation(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, poID := acceptedWithTerms(t, tx, nil, nil)
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))
	lines, err := repo.ListItems(ctx, poID)
	require.NoError(t, err)
	line := lines[0]
	po, err := repo.GetByID(ctx, poID)
	require.NoError(t, err)
	_, err = repo.UpdateItems(ctx, poID, purchaseorders.UpdateItemsRequest{
		DiscountPct: "0", ShippingAddress: strPtr(" Gudang Priok "), ShippingCost: strPtr("75000"),
		Items: []purchaseorders.UpdateItemsLine{{
			ID: &line.ID, QuotationItemID: line.QuotationItemID, OfferedItemID: line.OfferedItemID,
			ItemName: line.ItemName, Qty: "2", UnitID: line.UnitID, SellingPrice: "100000",
			CostPrice: line.CostPrice, VendorProductID: line.VendorProductID,
		}},
	}, seedUserID, po.RowVersion)
	require.NoError(t, err)

	var name, unit string
	require.NoError(t, tx.QueryRow(ctx, `
		SELECT pi.item_name, u.code FROM purchase_order_items pi JOIN units u ON u.id = pi.unit_id
		WHERE pi.po_id = $1 AND pi.item_type = 'shipping'`, poID).Scan(&name, &unit))
	assert.Equal(t, "SHIPPING - Gudang Priok", name)
	assert.Equal(t, "UNIT", unit)
}
