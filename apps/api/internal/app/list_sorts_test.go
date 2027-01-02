package app_test

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/cashentries"
	"github.com/nathangalung/internalgns/apps/api/internal/clients"
	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/ledger"
	"github.com/nathangalung/internalgns/apps/api/internal/profit"
	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/purchases"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/listq"
	"github.com/nathangalung/internalgns/apps/api/internal/stock"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
	"github.com/nathangalung/internalgns/apps/api/internal/users"
	"github.com/nathangalung/internalgns/apps/api/internal/vendors"
)

type row = map[string]any

// How a column's values rank.
const (
	text   = "SELECT x FROM unnest($1::text[]) x ORDER BY x"
	number = "SELECT x FROM unnest($1::text[]) x ORDER BY x::numeric"
)

var docNo = "SELECT x FROM unnest($1::text[]) x ORDER BY " + listq.DocNoOrder("x")

// ranked orders by a fixed list.
func ranked(steps ...string) string {
	return "SELECT x FROM unnest($1::text[]) x ORDER BY " + listq.Rank("x", steps...)
}

var (
	active   = ranked("true", "false")
	billSort = ranked("unpaid", "partial", "over", "paid")
)

// column reads and ranks a sort key.
type column struct {
	field, order string
	// Turns the stored id into text
	lookup string
}

// sortFixture varies every sorted column.
func sortFixture(t *testing.T, ctx context.Context, tx pgx.Tx) {
	t.Helper()
	exec := func(sql string, args ...any) {
		t.Helper()
		_, err := tx.Exec(ctx, sql, args...)
		require.NoError(t, err, sql)
	}
	exec(`INSERT INTO company_client (number, name, country_code, is_active, created_by, updated_by) VALUES
		('9801', 'Sortir Alfa', 'SGP', FALSE, 1, 1), ('9802', 'Sortir Beta', 'IDN', TRUE, 1, 1)`)
	exec(`INSERT INTO vendors (name, location, phone, is_active, created_by) VALUES
		('Sortir Vendor Alfa', 'Batam', '081234567890', TRUE, 1), ('Sortir Vendor Beta', NULL, '081234567891', FALSE, 1)`)
	exec(`INSERT INTO users (name, email, role, is_active, password_hash, created_at) VALUES
		('Sortir Ayu', 'z.sortir@example.com', 'finance_input', FALSE, 'x', '2026-01-02'),
		('Sortir Zaki', 'a.sortir@example.com', 'operational', TRUE, 'x', '2026-02-02')`)
	exec(`INSERT INTO bank_accounts (name, opening_balance, opening_date, created_by, updated_by) VALUES ('Sortir Kas', 0, '2026-01-01', 1, 1)`)
	exec(`INSERT INTO cash_entries (entry_date, direction, category, description, amount, account_id, created_by, updated_by)
		SELECT d::date, k, c, c, a, (SELECT id FROM bank_accounts WHERE (name = 'Sortir Kas') = o LIMIT 1), 1, 1
		FROM (VALUES ('2026-03-01', 'in', 'Modal', 500, TRUE), ('2026-03-02', 'out', 'Gaji', 90, FALSE)) v(d, k, c, a, o)`)

	for i, l := range []struct{ name, qty, price, cost string }{
		{"Sortir Baut", "2", "20000", "9000"}, {"Sortir Mur", "10", "3000", "2500"}, {"Sortir Ring", "5", "90000", "40000"},
	} {
		po, lines := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{{Name: l.name, Qty: l.qty, Price: l.price, Cost: l.cost}}, "")
		var item int64
		require.NoError(t, tx.QueryRow(ctx, `SELECT id FROM items WHERE name = $1`, l.name).Scan(&item))
		status := []string{"ordered", "received", "ordered"}[i]
		nota := testutil.RecordPurchase(t, ctx, tx, status, []testutil.PurchaseLine{
			{ItemID: item, Qty: l.qty, Price: l.cost, PoItemID: lines[0], PoQty: l.qty}})
		exec(`INSERT INTO stock_movements (item_id, unit_id, kind, qty, amount, movement_date, created_by, created_at)
			VALUES ($1, (SELECT id FROM units WHERE code = $2), 'opening', $3::int, $4::int, $5::date, 1, $5::date)`,
			item, []string{"PCS", "SET", "PCS"}[i], i+3, 1000*(i+1)*(i+1), fmt.Sprintf("2026-0%d-10", 9-i))
		day := fmt.Sprintf("2026-0%d-10", 9-i)
		exec(`UPDATE purchase_orders SET po_number = $2, po_date = $3, file_object_key = 'x',
			status = $4, company_client_id = COALESCE((SELECT id FROM company_client WHERE name = $5), company_client_id)
			WHERE id = $1`, po, []any{"SRT-B", "SRT-A", nil}[i], day, []string{"PENDING", "ON_PROGRESS", "UPLOADED"}[i], []string{"", "Sortir Alfa", ""}[i])
		exec(`UPDATE quotations SET created_at = $2, company_client_name = $3, status = $4 WHERE id = (SELECT quotation_id FROM purchase_orders WHERE id = $1)`,
			po, day, []string{"Sortir C", "Sortir A", "Sortir B"}[i], []string{"accepted", "sent", "draft"}[i])
		exec(`UPDATE purchases SET purchase_date = $2, expected_date = $3, receipt_no = $4, purchase_no = $5,
			vendor_id = COALESCE((SELECT id FROM vendors WHERE name = $6), vendor_id) WHERE id = $1`,
			nota, day, []any{"2026-09-20", nil, "2099-01-01"}[i], []any{nil, "N-2", "N-1"}[i],
			fmt.Sprintf("PB-0990%d/GNS/IX/2026", 3-i), []string{"", "Sortir Vendor Alfa", ""}[i])
		exec(`UPDATE items SET impa_code = $2, is_active = $3, default_unit_id = (SELECT id FROM units WHERE code = $4) WHERE id = $1`,
			item, []any{"990102", nil, "990101"}[i], i != 1, []string{"PCS", "SET", "PCS"}[i])
		exec(`INSERT INTO vendor_products (vendor_id, item_id, cost_price, created_by, updated_by) VALUES ($1, $2, $3, 1, 1)
			ON CONFLICT (vendor_id, item_id) DO UPDATE SET cost_price = EXCLUDED.cost_price`, testutil.SeedVendorID, item, l.cost)
		var inv int64
		require.NoError(t, tx.QueryRow(ctx, `SELECT fn_opening_invoice_create(COALESCE((SELECT id FROM company_client WHERE name = $1), 1), $2, $3, $4, $5, 1)`,
			[]string{"", "Sortir Beta", ""}[i], fmt.Sprintf("SRT-INV-%d", 3-i), day,
			[]any{"2026-09-25", "2099-05-01", "2099-04-01"}[i], []string{"5000", "70000", "300"}[i]).Scan(&inv))
		if i == 0 {
			exec(`SELECT fn_invoice_pay(v.id, v.row_version, b.id, CURRENT_DATE, 100, 0, NULL, NULL, NULL, 1)
				FROM bank_accounts b, invoices v WHERE b.name = 'Sortir Kas' AND v.id = $1`, inv)
			exec(`SELECT fn_purchase_pay(p.id, p.row_version, b.id, CURRENT_DATE, 'out', 100, NULL, 1)
				FROM bank_accounts b, purchases p WHERE b.name = 'Sortir Kas' AND p.id = $1`, nota)
		}
	}
}

// Every offered column really sorts.
func TestLists_EveryColumnSorts(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	sortFixture(t, ctx, tx)
	st := testutil.Store(t)
	all := listq.Unbounded
	entries := items.NewRepo(tx, st)

	type list struct {
		columns map[string]column
		read    func(by, dir string) (any, error)
	}
	lists := map[string]list{
		"quotations": {map[string]column{
			"quotationNo": {"quotationNo", docNo, ""}, "client": {"companyName", text, ""},
			"createdAt": {"createdAt", text, ""}, "totalCost": {"totalCost", number, ""}, "grandTotal": {"grandTotal", number, ""},
			"status": {"status", ranked("draft", "sent", "revision", "accepted", "rejected", "cancelled"), ""},
		}, func(by, dir string) (any, error) {
			r, err := quotations.NewRepo(tx, st).List(ctx, quotations.ListFilter{SortBy: by, SortDir: dir, Limit: all})
			return r.Rows, err
		}},
		"purchase-orders": {map[string]column{
			"poNumber": {"poNumber", text, ""}, "quotationNo": {"quotationNo", docNo, ""}, "client": {"companyName", text, ""},
			"poDate": {"poDate", text, ""}, "total": {"poGrandTotal", number, ""},
			"status": {"status", ranked("PENDING", "UPLOADED", "ON_PROGRESS", "DELIVERED", "CANCELLED"), ""},
		}, func(by, dir string) (any, error) {
			r, err := purchaseorders.NewRepo(tx, st).List(ctx, purchaseorders.ListFilter{SortBy: by, SortDir: dir, Limit: all})
			return r.Rows, err
		}},
		"invoices": {map[string]column{
			"invoiceNo": {"invoiceNo", docNo, ""}, "client": {"companyName", text, ""}, "invoiceDate": {"invoiceDate", text, ""},
			"dueDate": {"dueDate", text, ""}, "total": {"total", number, ""},
			"status": {"effectiveStatus", ranked("draft", "sent", "overdue", "paid", "cancelled"), ""},
		}, func(by, dir string) (any, error) {
			r, err := invoices.NewRepo(tx, st).List(ctx, invoices.ListFilter{SortBy: by, SortDir: dir, Limit: all})
			return r.Rows, err
		}},
		"clients": {map[string]column{
			"name": {"name", text, ""}, "country": {"countryCode", text, "SELECT name FROM countries WHERE code = $1"},
			"status": {"isActive", active, ""}, "totalPurchase": {"totalPurchase", number, ""}, "quotationCount": {"quotationCount", number, ""},
		}, func(by, dir string) (any, error) {
			r, err := clients.NewRepo(tx, st).List(ctx, clients.ListFilter{SortBy: by, SortDir: dir, Limit: all})
			return r.Rows, err
		}},
		"vendors": {map[string]column{
			"name": {"name", text, ""}, "location": {"location", text, ""}, "status": {"isActive", active, ""},
			"totalPurchase": {"totalPurchase", number, ""}, "productCount": {"productCount", number, ""},
		}, func(by, dir string) (any, error) {
			r, err := vendors.NewRepo(tx, st).List(ctx, vendors.ListFilter{SortBy: by, SortDir: dir, Limit: all})
			return r.Rows, err
		}},
		"vendors/items": {map[string]column{
			"name": {"itemName", text, ""}, "impaCode": {"impaCode", text, ""}, "costPrice": {"costPrice", number, ""},
		}, func(by, dir string) (any, error) {
			r, err := vendors.NewRepo(tx, st).ListItems(ctx, testutil.SeedVendorID, vendors.ItemPage{SortBy: by, SortDir: dir, Limit: all})
			return r.Rows, err
		}},
		"items": {map[string]column{
			"name": {"name", text, ""}, "impaCode": {"impaCode", text, ""}, "status": {"isActive", active, ""},
			"unit": {"defaultUnitId", text, "SELECT code FROM units WHERE id::text = $1"},
		}, func(by, dir string) (any, error) {
			r, err := entries.List(ctx, items.ListFilter{SortBy: by, SortDir: dir, Limit: all})
			return r.Rows, err
		}},
		"items/search": {map[string]column{
			"name": {"Name", text, ""}, "impaCode": {"IMPACode", text, ""}, "status": {"Active", active, ""},
			"unit": {"DefaultUnitID", text, "SELECT code FROM units WHERE id::text = $1"},
		}, func(by, dir string) (any, error) {
			var ids []int64
			if err := tx.QueryRow(ctx, `SELECT array_agg(id) FROM items WHERE name LIKE 'Sortir %'`).Scan(&ids); err != nil {
				return nil, err
			}
			found, err := entries.CatalogEntriesByIDs(ctx, ids, by, dir)
			out := make([]items.CatalogEntry, len(found))
			for _, e := range found {
				out[e.Place-1] = e
			}
			return out, err
		}},
		"users": {map[string]column{
			"name": {"name", text, ""}, "email": {"email", text, ""}, "status": {"isActive", active, ""}, "createdAt": {"createdAt", text, ""},
			"role": {"role", ranked("superadmin", "operational", "operational_input", "finance", "finance_input"), ""},
		}, func(by, dir string) (any, error) {
			r, err := users.NewRepo(tx, st).List(ctx, users.ListFilter{SortBy: by, SortDir: dir, Limit: all})
			return r.Rows, err
		}},
		"cash-entries": {map[string]column{
			"date": {"entryDate", text, ""}, "direction": {"direction", ranked("in", "out"), ""}, "account": {"accountName", text, ""},
			"category": {"category", text, ""}, "amount": {"amount", number, ""},
		}, func(by, dir string) (any, error) {
			r, err := cashentries.NewRepo(tx, st).List(ctx, cashentries.ListFilter{SortBy: by, SortDir: dir, Limit: all})
			return r.Rows, err
		}},
		"purchases": {map[string]column{
			"no": {"purchaseNo", docNo, ""}, "date": {"purchaseDate", text, ""}, "vendor": {"vendorName", text, ""},
			"expected": {"expectedDate", text, ""}, "receipt": {"receiptNo", text, ""}, "total": {"total", number, ""},
			"status": {"view", ranked("late", "ordered", "shipped", "received", "cancelled"), ""},
		}, func(by, dir string) (any, error) {
			r, _, err := purchases.NewRepo(tx, st).List(ctx, purchases.ListFilter{SortBy: by, SortDir: dir, Limit: all})
			return r, err
		}},
		"purchases/by-po": {map[string]column{
			"no": {"poNumber", text, ""}, "client": {"clientName", text, ""}, "date": {"poDate", text, ""},
			"done": {"done", number, ""}, "status": {"state", ranked("need", "waiting", "done"), ""},
		}, func(by, dir string) (any, error) {
			r, _, err := purchases.NewRepo(tx, st).ListByPO(ctx, purchases.PoProgressFilter{SortBy: by, SortDir: dir, Limit: all})
			return r, err
		}},
		"stock": {map[string]column{
			"name": {"itemName", text, ""}, "unit": {"unitCode", text, ""}, "qty": {"qty", number, ""}, "avgCost": {"avgCost", number, ""},
			"value": {"value", number, ""}, "lastMoved": {"lastMovedAt", text, ""},
		}, func(by, dir string) (any, error) {
			r, _, err := stock.NewRepo(tx, st).List(ctx, stock.ListFilter{SortBy: by, SortDir: dir, Limit: all})
			return r, err
		}},
		"profit": {map[string]column{
			"no": {"poNumber", text, ""}, "date": {"poDate", text, ""}, "client": {"clientName", text, ""}, "sales": {"salesValue", number, ""},
			"cost": {"cost", number, ""}, "estimated": {"estimatedProfit", number, ""}, "profit": {"profit", number, ""},
			"margin": {"marginPct", number, ""}, "status": {"isActual", active, ""},
		}, func(by, dir string) (any, error) {
			r, _, err := profit.NewRepo(tx, st).Report(ctx, profit.ReportFilter{SortBy: by, SortDir: dir, Limit: all})
			return r, err
		}},
		"receivables": {map[string]column{
			"no": {"invoiceNo", docNo, ""}, "party": {"clientName", text, ""}, "date": {"invoiceDate", text, ""}, "due": {"dueDate", text, ""},
			"total": {"total", number, ""}, "amount": {"due", number, ""}, "state": {"state", billSort, ""},
		}, func(by, dir string) (any, error) {
			r, _, err := ledger.NewRepo(tx, st).Receivables(ctx, ledger.BillFilter{SortBy: by, SortDir: dir, Limit: all})
			return r, err
		}},
		"payables": {map[string]column{
			"no": {"purchaseNo", docNo, ""}, "party": {"vendorName", text, ""}, "date": {"purchaseDate", text, ""}, "due": {"dueDate", text, ""},
			"total": {"total", number, ""}, "amount": {"due", number, ""}, "state": {"state", billSort, ""},
		}, func(by, dir string) (any, error) {
			r, _, err := ledger.NewRepo(tx, st).Payables(ctx, ledger.BillFilter{SortBy: by, SortDir: dir, Limit: all})
			return r, err
		}},
	}

	// Values shown, missing as "".
	values := func(c column, out any) []string {
		t.Helper()
		raw, err := json.Marshal(out)
		require.NoError(t, err)
		var rows []row
		require.NoError(t, json.Unmarshal(raw, &rows))
		got := make([]string, len(rows))
		for i, r := range rows {
			// Derived on the page
			if late, _ := r["late"].(bool); late {
				r["view"] = "late"
			} else {
				r["view"] = r["status"]
			}
			if n, ok := r["lineCount"].(float64); ok {
				r["done"] = r["doneCount"].(float64) / n
			}
			if v := r[c.field]; v != nil {
				got[i] = fmt.Sprint(v)
			}
			if c.lookup != "" && got[i] != "" {
				require.NoError(t, tx.QueryRow(ctx, c.lookup, got[i]).Scan(&got[i]))
			}
		}
		return got
	}

	raw, err := os.ReadFile("testdata/list_sorts.json")
	require.NoError(t, err)
	var offered map[string][]string
	require.NoError(t, json.Unmarshal(raw, &offered))
	require.Len(t, offered, len(lists))
	for name, keys := range offered {
		require.Len(t, lists[name].columns, len(keys), name)
		for _, key := range keys {
			t.Run(name+"/"+key, func(t *testing.T) {
				c, ok := lists[name].columns[key]
				require.True(t, ok)
				up, err := lists[name].read(key, "asc")
				require.NoError(t, err)
				down, err := lists[name].read(key, "desc")
				require.NoError(t, err)
				asc, desc := values(c, up), values(c, down)
				filled := slices.DeleteFunc(slices.Clone(asc), func(v string) bool { return v == "" })
				require.Greater(t, len(slices.Compact(slices.Clone(filled))), 1, "the rows must differ")
				assert.Equal(t, filled, asc[:len(filled)], "a missing value comes last")

				rows, err := tx.Query(ctx, c.order, filled)
				require.NoError(t, err)
				want, err := pgx.CollectRows(rows, pgx.RowTo[string])
				require.NoError(t, err)
				assert.Equal(t, want, filled)
				slices.Reverse(want)
				assert.Equal(t, want, desc[:len(want)], "a missing value comes last")
			})
		}
	}
}
