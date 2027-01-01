package purchaseorders_test

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// storedLines resends each product line.
func storedLines(t *testing.T, ctx context.Context, repo *purchaseorders.Repo, poID int64) []purchaseorders.UpdateItemsLine {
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
			ItemName: l.ItemName, ItemCode: l.ItemCode, Qty: l.Qty, UnitID: l.UnitID,
			SellingPrice: l.SellingPrice, CostPrice: l.CostPrice, ShipDestination: l.ShipDestination,
			VendorProductID: l.VendorProductID,
		})
	}
	return out
}

// putLines saves lines as a role.
func putLines(t *testing.T, ctx context.Context, srv *httptest.Server, repo *purchaseorders.Repo, poID int64, role string, lines []purchaseorders.UpdateItemsLine) *http.Response {
	t.Helper()
	po, err := repo.GetByID(ctx, poID)
	require.NoError(t, err)
	h := asRole(role)
	h["If-Match"] = strconv.Itoa(int(po.RowVersion))
	return testutil.DoJSON(t, srv, http.MethodPut, fmt.Sprintf("/purchase-orders/%d/items", poID),
		purchaseorders.UpdateItemsRequest{DiscountPct: "0", Items: lines}, h)
}

func firstRequest(t *testing.T, ctx context.Context, repo *purchaseorders.Repo, poID int64) (string, string) {
	t.Helper()
	lines, err := repo.ListItems(ctx, poID)
	require.NoError(t, err)
	for _, l := range lines {
		if l.ItemType == "product" {
			var name, code string
			if l.RequestedName != nil {
				name = *l.RequestedName
			}
			if l.RequestedImpa != nil {
				code = *l.RequestedImpa
			}
			return name, code
		}
	}
	t.Fatal("no product line")
	return "", ""
}

func poWithRequest(t *testing.T) (context.Context, pgx.Tx, *httptest.Server, *purchaseorders.Repo, int64) {
	t.Helper()
	ctx, tx, srv := txServer(t)
	_, poID := acceptedQuotationWithPO(t, tx)
	return ctx, tx, srv, purchaseorders.NewRepo(tx, testutil.Store(t)), poID
}

// The PO line keeps the client's request.
func TestHandler_UpdateItems_Request(t *testing.T) {
	t.Run("acceptance copies the quotation request", func(t *testing.T) {
		ctx, _, _, repo, poID := poWithRequest(t)
		name, code := firstRequest(t, ctx, repo, poID)
		assert.Equal(t, "Test Product", name)
		assert.Empty(t, code)
	})

	t.Run("a head rewrites the request apart from the offer", func(t *testing.T) {
		ctx, _, srv, repo, poID := poWithRequest(t)
		lines := storedLines(t, ctx, repo, poID)
		offer := lines[0].ItemName
		lines[0].RequestedName = new("Lampu LED 13W E27 sesuai PO klien IMPA 790269")
		res := putLines(t, ctx, srv, repo, poID, roles.Superadmin, lines)
		defer res.Body.Close()
		require.Less(t, res.StatusCode, 300)
		name, code := firstRequest(t, ctx, repo, poID)
		// The marked code moves out of the text.
		assert.Equal(t, "Lampu LED 13W E27 sesuai PO klien", name)
		assert.Equal(t, "790269", code)
		after := storedLines(t, ctx, repo, poID)
		assert.Equal(t, offer, after[0].ItemName)
	})

	t.Run("a blank request clears it", func(t *testing.T) {
		ctx, _, srv, repo, poID := poWithRequest(t)
		lines := storedLines(t, ctx, repo, poID)
		lines[0].RequestedName = new("  ")
		res := putLines(t, ctx, srv, repo, poID, roles.Superadmin, lines)
		defer res.Body.Close()
		require.Less(t, res.StatusCode, 300)
		name, _ := firstRequest(t, ctx, repo, poID)
		assert.Empty(t, name)
	})

	t.Run("an absent request keeps the stored request", func(t *testing.T) {
		ctx, _, srv, repo, poID := poWithRequest(t)
		lines := storedLines(t, ctx, repo, poID)
		lines[0].Qty = "5"
		res := putLines(t, ctx, srv, repo, poID, roles.Superadmin, lines)
		defer res.Body.Close()
		require.Less(t, res.StatusCode, 300)
		name, _ := firstRequest(t, ctx, repo, poID)
		assert.Equal(t, "Test Product", name)
	})

	t.Run("operational input keeps the request", func(t *testing.T) {
		ctx, _, srv, repo, poID := poWithRequest(t)
		lines := storedLines(t, ctx, repo, poID)
		lines[0].RequestedName = new("Diubah input")
		lines[0].SellingPrice = ""
		res := putLines(t, ctx, srv, repo, poID, roles.OperationalInput, lines)
		defer res.Body.Close()
		require.Less(t, res.StatusCode, 300)
		name, _ := firstRequest(t, ctx, repo, poID)
		assert.Equal(t, "Test Product", name)
	})

	t.Run("a bad request code is a 422 on its field", func(t *testing.T) {
		ctx, _, srv, repo, poID := poWithRequest(t)
		lines := storedLines(t, ctx, repo, poID)
		lines[0].RequestedName = new("Barang")
		lines[0].RequestedImpa = new("12AB")
		res := putLines(t, ctx, srv, repo, poID, roles.Superadmin, lines)
		defer res.Body.Close()
		require.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
		assert.Equal(t, map[string]string{"items[0].requestedImpa": validate.IMPAMessage}, readProblem(t, res).Fields)
	})

	t.Run("the request survives a product swap", func(t *testing.T) {
		ctx, tx, srv, repo, poID := poWithRequest(t)
		lines := storedLines(t, ctx, repo, poID)
		var other int64
		require.NoError(t, tx.QueryRow(ctx,
			`INSERT INTO items (name, created_by, updated_by) VALUES ('Produk Ganti PO', $1, $1) RETURNING id`,
			seedUserID).Scan(&other))
		lines[0].OfferedItemID, lines[0].ItemName, lines[0].ItemCode = &other, "Produk Ganti PO", nil
		lines[0].VendorProductID = nil
		lines[0].RequestedName = new("Test Product")
		res := putLines(t, ctx, srv, repo, poID, roles.Superadmin, lines)
		defer res.Body.Close()
		require.Less(t, res.StatusCode, 300)
		after, err := repo.ListItems(ctx, poID)
		require.NoError(t, err)
		require.NotNil(t, after[0].RequestedName)
		assert.Equal(t, "Test Product", *after[0].RequestedName)
		assert.Equal(t, "Produk Ganti PO", after[0].ItemName)
		assert.Equal(t, lines[0].QuotationItemID, after[0].QuotationItemID)
	})
}
