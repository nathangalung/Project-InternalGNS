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
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const (
	seedItemID            int64 = 1
	incompleteVendorID    int64 = 2
	incompleteVendorLabel       = "CV Marine Supply"
)

// Accept a one-vendor catalog quote.
func acceptedQuotationWithVendor(t *testing.T, tx pgx.Tx, companyID int64) int64 {
	t.Helper()
	ctx := context.Background()

	var vendorProductID int64
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO vendor_products (vendor_id, item_id, cost_price, created_by, updated_by)
		VALUES ($1, $2, 50000, $3, $3)
		RETURNING id`, incompleteVendorID, seedItemID, seedUserID).Scan(&vendorProductID))

	qrepo := quotations.NewRepo(tx, testutil.Store(t))
	offered := seedItemID
	qid, err := qrepo.Create(ctx, quotations.CreateRequest{
		ValidityDays:    testutil.Validity(),
		CompanyClientID: companyID,
		DiscountPct:     "0",
		Items: []quotations.CreateItem{{
			RequestedName:   "Test Product",
			OfferedItemID:   &offered,
			VendorProductID: &vendorProductID,
			Qty:             "2",
			UnitID:          seedUnitID,
			SellingPrice:    "100000",
			ShipDestination: strPtr("Kapal Uji"),
			CostPrice:       strPtr("50000"),
		}},
	}, seedUserID)
	require.NoError(t, err)
	require.NoError(t, qrepo.ChangeStatus(ctx, qid, "sent", nil, seedUserID))
	require.NoError(t, qrepo.ChangeStatus(ctx, qid, "accepted", nil, seedUserID))

	po, err := purchaseorders.NewRepo(tx, testutil.Store(t)).GetByQuotation(ctx, qid)
	require.NoError(t, err)
	testutil.EnterPONumber(t, ctx, tx, po.ID)
	return po.ID
}

// Lines carry their supplying vendor.
func TestRepo_ListItems_CarriesVendor(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	poID := acceptedQuotationWithVendor(t, tx, seedCompanyID)

	items, err := purchaseorders.NewRepo(tx, testutil.Store(t)).ListItems(ctx, poID)
	require.NoError(t, err)
	require.NotEmpty(t, items)

	require.NotNil(t, items[0].VendorID)
	assert.Equal(t, incompleteVendorID, *items[0].VendorID)
	require.NotNil(t, items[0].VendorName)
	assert.Equal(t, incompleteVendorLabel, *items[0].VendorName)
}

// Server answers the ON_PROGRESS gate.
func TestRepo_Completeness(t *testing.T) {
	t.Run("complete client and no vendor", func(t *testing.T) {
		ctx, tx := testutil.BeginTx(t)
		_, poID := acceptedQuotationWithPO(t, tx)

		issues, err := purchaseorders.NewRepo(tx, testutil.Store(t)).Completeness(ctx, poID)
		require.NoError(t, err)
		assert.Empty(t, issues)
	})

	t.Run("vendor without Link Toko is reported", func(t *testing.T) {
		ctx, tx := testutil.BeginTx(t)
		poID := acceptedQuotationWithVendor(t, tx, seedCompanyID)

		issues, err := purchaseorders.NewRepo(tx, testutil.Store(t)).Completeness(ctx, poID)
		require.NoError(t, err)
		require.Len(t, issues, 1)
		assert.Equal(t, purchaseorders.KindVendor, issues[0].Kind)
		assert.Equal(t, incompleteVendorID, issues[0].ID)
		assert.Equal(t, []purchaseorders.GapCode{purchaseorders.GapVendorReach}, gapCodes(issues[0]))
		assert.Equal(t, "Data vendor CV Marine Supply belum lengkap: Telepon, Email, Link Toko atau Alamat", issues[0].Message)
	})

	t.Run("vendor address is enough", func(t *testing.T) {
		ctx, tx := testutil.BeginTx(t)
		poID := acceptedQuotationWithVendor(t, tx, seedCompanyID)
		_, err := tx.Exec(ctx, `UPDATE vendors SET location = 'Jl. Pluit Raya 1' WHERE id = $1`, incompleteVendorID)
		require.NoError(t, err)

		issues, err := purchaseorders.NewRepo(tx, testutil.Store(t)).Completeness(ctx, poID)
		require.NoError(t, err)
		assert.Empty(t, issues)
	})

	t.Run("PO before 00136 skips vendor reach", func(t *testing.T) {
		ctx, tx := testutil.BeginTx(t)
		poID := acceptedQuotationWithVendor(t, tx, seedCompanyID)
		_, err := tx.Exec(ctx, `UPDATE purchase_orders SET vendor_reach_gated = FALSE WHERE id = $1`, poID)
		require.NoError(t, err)

		issues, err := purchaseorders.NewRepo(tx, testutil.Store(t)).Completeness(ctx, poID)
		require.NoError(t, err)
		assert.Empty(t, issues)
	})

	t.Run("linked vendor without address or contact passes", func(t *testing.T) {
		ctx, tx := testutil.BeginTx(t)
		poID := acceptedQuotationWithVendor(t, tx, seedCompanyID)
		_, err := tx.Exec(ctx, `UPDATE vendors SET store_url = 'https://toko.example/marine',
			location = NULL, phone = NULL, email = NULL WHERE id = $1`, incompleteVendorID)
		require.NoError(t, err)

		issues, err := purchaseorders.NewRepo(tx, testutil.Store(t)).Completeness(ctx, poID)
		require.NoError(t, err)
		assert.Empty(t, issues)
	})

	t.Run("incomplete client is reported", func(t *testing.T) {
		ctx, tx := testutil.BeginTx(t)
		poID := acceptedQuotationForCompany(t, tx, secondCompanyID)

		issues, err := purchaseorders.NewRepo(tx, testutil.Store(t)).Completeness(ctx, poID)
		require.NoError(t, err)
		require.Len(t, issues, 1)
		assert.Equal(t, purchaseorders.KindClient, issues[0].Kind)
		assert.Equal(t, secondCompanyID, issues[0].ID)
		assert.Equal(t, []purchaseorders.GapCode{
			purchaseorders.GapClientNpwp, purchaseorders.GapClientAddress,
			purchaseorders.GapContactName, purchaseorders.GapContactReach,
		}, gapCodes(issues[0]))
	})

	t.Run("unknown PO is not found", func(t *testing.T) {
		ctx, tx := testutil.BeginTx(t)
		_, err := purchaseorders.NewRepo(tx, testutil.Store(t)).Completeness(ctx, 99999999)
		assert.ErrorIs(t, err, purchaseorders.ErrNotFound)
	})
}

// insertContact adds a client contact.
func insertContact(t *testing.T, tx pgx.Tx, companyID int64, name string, email *string) int64 {
	t.Helper()
	var id int64
	require.NoError(t, tx.QueryRow(context.Background(), `
		INSERT INTO company_contacts (company_id, name, email, country_code, created_by, updated_by)
		VALUES ($1, $2, $3, 'IDN', $4, $4)
		RETURNING id`, companyID, name, email, seedUserID).Scan(&id))
	return id
}

// quoteLine is one addressed line.
func quoteLine(ship *string) quotations.CreateItem {
	return quotations.CreateItem{
		RequestedName: "Test Product", Qty: "1", UnitID: seedUnitID,
		SellingPrice: "100000", ShipDestination: ship,
	}
}

// Gate checks the quotation's chosen contact.
func TestRepo_Completeness_ChosenContact(t *testing.T) {
	tests := []struct {
		name       string
		email      *string
		deactivate bool
		want       []purchaseorders.GapCode
	}{
		{"chosen contact without a channel", nil, false, []purchaseorders.GapCode{purchaseorders.GapContactReach}},
		{"chosen contact complete", strPtr("pilihan@gns.test"), false, nil},
		{"chosen contact deactivated", strPtr("pilihan@gns.test"), true, []purchaseorders.GapCode{purchaseorders.GapContactInactive}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ctx, tx := testutil.BeginTx(t)
			contactID := insertContact(t, tx, seedCompanyID, "Ibu Pilihan", tc.email)
			_, poID := createQuotation(t, tx, quotations.CreateRequest{
				ValidityDays:    testutil.Validity(),
				CompanyClientID: seedCompanyID, ContactID: &contactID, DiscountPct: "0",
				Items: []quotations.CreateItem{quoteLine(strPtr("Kapal Uji"))},
			})
			if tc.deactivate {
				_, err := tx.Exec(ctx, `UPDATE company_contacts SET is_active = FALSE WHERE id = $1`, contactID)
				require.NoError(t, err)
			}

			issues, err := purchaseorders.NewRepo(tx, testutil.Store(t)).Completeness(ctx, poID)
			require.NoError(t, err)
			if tc.want == nil {
				assert.Empty(t, issues)
				return
			}
			require.Len(t, issues, 1)
			assert.Equal(t, purchaseorders.KindClient, issues[0].Kind)
			assert.Equal(t, tc.want, gapCodes(issues[0]))
		})
	}
}

// Unaddressed goods block the gate.
func TestRepo_Completeness_ShipDestination(t *testing.T) {
	days := 5
	tests := []struct {
		name    string
		address *string
		cost    *string
		lines   []quotations.CreateItem
		gap     bool
	}{
		{"products addressed, no shipping line", nil, nil,
			[]quotations.CreateItem{quoteLine(strPtr("Kapal Uji")), quoteLine(strPtr("Kapal Dua"))}, false},
		{"blank product, no shipping line", nil, nil,
			[]quotations.CreateItem{quoteLine(strPtr("Kapal Uji")), quoteLine(strPtr("  "))}, true},
		{"blank product, shipping line without address", nil, strPtr("75000"),
			[]quotations.CreateItem{quoteLine(nil)}, true},
		{"blank product, addressed shipping line", strPtr("Jl. Pelabuhan No. 1, Jakarta Utara"), strPtr("75000"),
			[]quotations.CreateItem{quoteLine(nil)}, false},
		{"blank product, addressed shipping line without cost", strPtr("Jl. Pelabuhan No. 1, Jakarta Utara"), nil,
			[]quotations.CreateItem{quoteLine(nil)}, false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ctx, tx := testutil.BeginTx(t)
			_, poID := createQuotation(t, tx, quotations.CreateRequest{
				ValidityDays:    testutil.Validity(),
				CompanyClientID: seedCompanyID, DiscountPct: "0",
				ShippingAddress: tc.address, ShippingDays: &days, ShippingCost: tc.cost,
				Items: tc.lines,
			})
			repo := purchaseorders.NewRepo(tx, testutil.Store(t))
			if tc.address != nil {
				// The PO snapshot carries the quotation's address.
				items, err := repo.ListItems(ctx, poID)
				require.NoError(t, err)
				ship := items[len(items)-1]
				assert.Equal(t, "shipping", ship.ItemType)
				assert.Equal(t, tc.address, ship.ShipDestination)
			}
			issues, err := repo.Completeness(ctx, poID)
			require.NoError(t, err)
			if !tc.gap {
				assert.Empty(t, issues)
				return
			}
			require.Len(t, issues, 1)
			assert.Equal(t, purchaseorders.KindShipping, issues[0].Kind)
			assert.Equal(t, poID, issues[0].ID)
			assert.Equal(t, []purchaseorders.GapCode{purchaseorders.GapShippingAddress}, gapCodes(issues[0]))
		})
	}
}

// Addressless quote passes once filled.
func TestHandler_OnProgressGate_FillsAddresses(t *testing.T) {
	ctx, tx, srv := txServer(t)
	clientID, _ := probeClient(t, tx, "PT Tanpa Alamat")
	_, err := tx.Exec(ctx, `UPDATE company_client SET npwp = '0612345678901000' WHERE id = $1`, clientID)
	require.NoError(t, err)
	contactID := insertContact(t, tx, clientID, "Bp. Tanpa Alamat", strPtr("tanpa.alamat@gns.test"))

	// No address or contact, only no link.
	var vendorID, vendorProductID int64
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO vendors (name, created_by, updated_by)
		VALUES ('CV Tanpa Lokasi', $1, $1)
		RETURNING id`, seedUserID).Scan(&vendorID))
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO vendor_products (vendor_id, item_id, cost_price, created_by, updated_by)
		VALUES ($1, $2, 50000, $3, $3)
		RETURNING id`, vendorID, seedItemID, seedUserID).Scan(&vendorProductID))

	offered, days := seedItemID, 5
	_, poID := createQuotation(t, tx, quotations.CreateRequest{
		ValidityDays:    testutil.Validity(),
		CompanyClientID: clientID, ContactID: &contactID, DiscountPct: "0",
		ShippingDays: &days, ShippingCost: strPtr("75000"),
		Items: []quotations.CreateItem{{
			RequestedName: "Test Product", OfferedItemID: &offered, VendorProductID: &vendorProductID,
			Qty: "2", UnitID: seedUnitID, SellingPrice: "100000", CostPrice: strPtr("50000"),
		}},
	})
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))
	require.NoError(t, repo.UpdateFile(ctx, poID, ownedPOFile(poID), seedUserID))
	items, err := repo.ListItems(ctx, poID)
	require.NoError(t, err)
	require.Len(t, items, 2)
	shipKey := fmt.Sprintf("pengiriman:%d", poID)
	clientKey := fmt.Sprintf("klien:%d", clientID)
	vendorKey := fmt.Sprintf("vendor:%d", vendorID)

	promote := func() *http.Response {
		return doJSON(t, srv, http.MethodPatch, fmt.Sprintf("/purchase-orders/%d/status", poID),
			purchaseorders.ChangeStatusRequest{Status: purchaseorders.StatusOnProgress})
	}
	refused := func(want map[string]string) {
		t.Helper()
		res := promote()
		defer res.Body.Close()
		require.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
		require.Contains(t, res.Header.Get("Content-Type"), "application/problem+json")
		var p purchaseorders.IncompleteProblem
		readJSON(t, res, &p)
		assert.Equal(t, want, p.Fields)
		assert.Equal(t, purchaseorders.IncompleteCode, p.Code)
		// Each issue carries its field's sentence.
		byKey := map[string]string{}
		for _, is := range p.Issues {
			byKey[fieldKey(is)] = is.Message
		}
		assert.Equal(t, want, byKey)
	}

	refused(map[string]string{
		clientKey: "Data klien PT Tanpa Alamat belum lengkap: Alamat",
		vendorKey: "Data vendor CV Tanpa Lokasi belum lengkap: Telepon, Email, Link Toko atau Alamat",
		shipKey:   "Alamat pengiriman belum diisi",
	})

	_, err = tx.Exec(ctx, `UPDATE company_client SET address = 'Jl. Pelabuhan No. 1, Jakarta Utara' WHERE id = $1`, clientID)
	require.NoError(t, err)
	refused(map[string]string{
		vendorKey: "Data vendor CV Tanpa Lokasi belum lengkap: Telepon, Email, Link Toko atau Alamat",
		shipKey:   "Alamat pengiriman belum diisi",
	})

	_, err = tx.Exec(ctx, `UPDATE vendors SET store_url = 'https://toko.example/lokasi' WHERE id = $1`, vendorID)
	require.NoError(t, err)
	refused(map[string]string{shipKey: "Alamat pengiriman belum diisi"})

	// The editor resends stored days and cost.
	po, err := repo.GetByID(ctx, poID)
	require.NoError(t, err)
	line := items[0]
	edit := purchaseorders.UpdateItemsRequest{
		DiscountPct:     "0",
		ShippingAddress: strPtr("Kapal Uji, Dermaga 3, Tanjung Priok"),
		ShippingDays:    &days,
		ShippingCost:    strPtr("75000"),
		Items: []purchaseorders.UpdateItemsLine{{
			QuotationItemID: line.QuotationItemID, OfferedItemID: line.OfferedItemID,
			ItemName: line.ItemName, Qty: line.Qty, UnitID: line.UnitID,
			SellingPrice: line.SellingPrice, CostPrice: line.CostPrice,
			VendorProductID: line.VendorProductID,
		}},
	}
	res := doJSONWithHeaders(t, srv, http.MethodPut, fmt.Sprintf("/purchase-orders/%d/items", poID),
		edit, map[string]string{"If-Match": strconv.Itoa(int(po.RowVersion))})
	res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)

	res = promote()
	res.Body.Close()
	require.Equal(t, http.StatusNoContent, res.StatusCode)
	po, err = repo.GetByID(ctx, poID)
	require.NoError(t, err)
	assert.Equal(t, purchaseorders.StatusOnProgress, po.Status)

	// The charge survives the address fill.
	items, err = repo.ListItems(ctx, poID)
	require.NoError(t, err)
	require.Len(t, items, 2)
	assert.Equal(t, "shipping", items[1].ItemType)
	assert.Equal(t, "75000.00", items[1].SellingPrice)
	assert.Equal(t, &days, items[1].ShippingDays)
}

// gapCodes lists an issue's codes.
func gapCodes(is purchaseorders.CompletenessIssue) []purchaseorders.GapCode {
	out := make([]purchaseorders.GapCode, 0, len(is.Missing))
	for _, g := range is.Missing {
		out = append(out, g.Code)
	}
	return out
}

// fieldKey is the legacy key.
func fieldKey(is purchaseorders.CompletenessIssue) string {
	scope := map[purchaseorders.IssueKind]string{
		purchaseorders.KindPurchaseOrder: "po",
		purchaseorders.KindClient:        "klien",
		purchaseorders.KindVendor:        "vendor",
		purchaseorders.KindShipping:      "pengiriman",
		purchaseorders.KindLine:          "baris",
	}[is.Kind]
	return fmt.Sprintf("%s:%d", scope, is.ID)
}

// The client's number gates work.
func TestHandler_OnProgressGate_NeedsPONumber(t *testing.T) {
	ctx, tx, srv := txServer(t)
	_, poID := acceptedQuotationWithBarePO(t, tx)
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))
	require.NoError(t, repo.UpdateFile(ctx, poID, ownedPOFile(poID), seedUserID))

	issues, err := repo.Completeness(ctx, poID)
	require.NoError(t, err)
	require.Len(t, issues, 1)
	assert.Equal(t, purchaseorders.CompletenessIssue{
		Kind: purchaseorders.KindPurchaseOrder, ID: poID, Message: "No. PO klien belum diisi",
		Missing: []purchaseorders.CompletenessGap{{Code: purchaseorders.GapPoNumber, Label: "No. PO Klien"}},
	}, issues[0])

	promote := func() *http.Response {
		return doJSON(t, srv, http.MethodPatch, fmt.Sprintf("/purchase-orders/%d/status", poID),
			purchaseorders.ChangeStatusRequest{Status: purchaseorders.StatusOnProgress})
	}
	res := promote()
	var p purchaseorders.IncompleteProblem
	readJSON(t, res, &p)
	res.Body.Close()
	require.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
	assert.Equal(t, purchaseorders.IncompleteCode, p.Code)
	assert.Equal(t, map[string]string{fmt.Sprintf("po:%d", poID): "No. PO klien belum diisi"}, p.Fields)

	require.NoError(t, repo.UpdateDetails(ctx, poID, "PO/KLIEN/88", poDateFixture(), seedUserID, nil))
	res = promote()
	res.Body.Close()
	require.Equal(t, http.StatusNoContent, res.StatusCode)
}

// Delivery checks the number again.
func TestHandler_DeliveredGate_NeedsPONumber(t *testing.T) {
	ctx, tx, srv := txServer(t)
	_, poID := poAt(t, tx, purchaseorders.StatusOnProgress)
	_, err := tx.Exec(ctx, `UPDATE purchase_orders SET po_number = NULL WHERE id = $1`, poID)
	require.NoError(t, err)

	res := doJSON(t, srv, http.MethodPatch, fmt.Sprintf("/purchase-orders/%d/status", poID),
		purchaseorders.ChangeStatusRequest{Status: purchaseorders.StatusDelivered})
	defer res.Body.Close()
	require.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
	var p purchaseorders.IncompleteProblem
	readJSON(t, res, &p)
	require.Len(t, p.Issues, 1)
	assert.Equal(t, purchaseorders.KindPurchaseOrder, p.Issues[0].Kind)
}

// fn_change_po_status refuses a numberless PO.
func TestRepo_Transition_NeedsPONumber(t *testing.T) {
	tests := []struct {
		name   string
		from   purchaseorders.Status
		target purchaseorders.Status
	}{
		{"on progress", purchaseorders.StatusUploaded, purchaseorders.StatusOnProgress},
		{"delivered", purchaseorders.StatusOnProgress, purchaseorders.StatusDelivered},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ctx, tx := testutil.BeginTx(t)
			_, poID := poAt(t, tx, tc.from)
			_, err := tx.Exec(ctx, `UPDATE purchase_orders SET po_number = NULL WHERE id = $1`, poID)
			require.NoError(t, err)

			err = purchaseorders.NewRepo(tx, testutil.Store(t)).Transition(ctx, poID, tc.target, "", seedUserID)
			require.ErrorIs(t, err, purchaseorders.ErrInvalidTransition)
			assert.EqualError(t, err, "No. PO klien belum diisi. Isi No. PO terlebih dahulu.")
		})
	}
}

// Readiness names blockers early.
func TestHandler_Readiness(t *testing.T) {
	ctx, tx, srv := txServer(t)
	_, poID := poAt(t, tx, purchaseorders.StatusOnProgress)
	read := func(id int64) (int, purchaseorders.ReadinessResponse) {
		res := doJSON(t, srv, http.MethodGet, fmt.Sprintf("/purchase-orders/%d/readiness", id), nil)
		defer res.Body.Close()
		var out purchaseorders.ReadinessResponse
		if res.StatusCode == http.StatusOK {
			readJSON(t, res, &out)
		}
		return res.StatusCode, out
	}

	code, ready := read(poID)
	require.Equal(t, http.StatusOK, code)
	assert.Empty(t, ready.Issues)

	var lineID int64
	var name string
	require.NoError(t, tx.QueryRow(ctx, `
		UPDATE purchase_order_items SET selling_price = 0
		WHERE id = (SELECT id FROM purchase_order_items
		            WHERE po_id = $1 AND item_type = 'product' ORDER BY line_number LIMIT 1)
		RETURNING id, item_name`, poID).Scan(&lineID, &name))
	want := purchaseorders.CompletenessIssue{
		Kind: purchaseorders.KindLine, ID: lineID, Name: name, Position: 1,
		Message: "Produk 1 (" + name + "): harga jual belum diisi",
		Missing: []purchaseorders.CompletenessGap{{Code: purchaseorders.GapLinePrice, Label: "Harga Jual"}},
	}
	code, ready = read(poID)
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, []purchaseorders.CompletenessIssue{want}, ready.Issues)

	// The move names the same line.
	res := doJSON(t, srv, http.MethodPatch, fmt.Sprintf("/purchase-orders/%d/status", poID),
		purchaseorders.ChangeStatusRequest{Status: purchaseorders.StatusDelivered})
	var p purchaseorders.IncompleteProblem
	readJSON(t, res, &p)
	res.Body.Close()
	require.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
	assert.Equal(t, purchaseorders.IncompleteCode, p.Code)
	assert.Equal(t, []purchaseorders.CompletenessIssue{want}, p.Issues)

	_, delivered := poAt(t, tx, purchaseorders.StatusDelivered)
	code, ready = read(delivered)
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, []purchaseorders.CompletenessIssue{}, ready.Issues)

	code, _ = read(999999999)
	assert.Equal(t, http.StatusNotFound, code)
}
