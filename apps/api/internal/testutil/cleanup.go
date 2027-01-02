package testutil

import (
	"context"
	"sync"
	"testing"
)

// cleanupPlan orders FK-safe deletes.
var cleanupPlan = []struct {
	key   string
	stmts []string
}{
	// First, since these reference clients and items.
	{"quotations", []string{
		`DELETE FROM invoices WHERE quotation_id = ANY($1)
		   OR po_id IN (SELECT id FROM purchase_orders WHERE quotation_id = ANY($1))`,
		`DELETE FROM purchase_orders WHERE quotation_id = ANY($1)`,
		`DELETE FROM quotations WHERE id = ANY($1)`,
	}},
	{"company_client", []string{
		`DELETE FROM invoices WHERE quotation_id IS NULL AND company_client_id = ANY($1)`,
		`DELETE FROM company_contacts WHERE company_id = ANY($1)`,
		`DELETE FROM company_client WHERE id = ANY($1)`,
	}},
	{"items", []string{
		`DELETE FROM vendor_products WHERE item_id = ANY($1)`,
		`DELETE FROM items WHERE id = ANY($1)`,
	}},
	{"vendors", []string{
		`DELETE FROM vendor_products WHERE vendor_id = ANY($1)`,
		`DELETE FROM vendors WHERE id = ANY($1)`,
	}},
	{"users", []string{
		`DELETE FROM refresh_tokens WHERE user_id = ANY($1)`,
		`DELETE FROM users WHERE id = ANY($1)`,
	}},
}

// purgePurchasing drops ledger rows first.
const purgePurchasing = `
WITH po AS (SELECT id FROM purchase_orders WHERE quotation_id = ANY($1)),
poi AS (SELECT id FROM purchase_order_items WHERE po_id IN (SELECT id FROM po)),
p AS (
  SELECT id FROM purchases
   WHERE vendor_id = ANY($3) OR created_by = ANY($4) OR received_by = ANY($4) OR updated_by = ANY($4)
  UNION
  SELECT purchase_id FROM purchase_lines
   WHERE item_id = ANY($2) OR po_item_id IN (SELECT id FROM poi)),
inv AS (SELECT id FROM invoices WHERE quotation_id = ANY($1) OR po_id IN (SELECT id FROM po)),
c AS (DELETE FROM cash_entries
       WHERE invoice_id IN (SELECT id FROM inv) OR purchase_id IN (SELECT id FROM p) OR created_by = ANY($4)
      RETURNING id),
ch AS (DELETE FROM cash_entry_history WHERE entry_id IN (SELECT id FROM c) OR changed_by = ANY($4) RETURNING 1),
b AS (DELETE FROM bank_accounts WHERE created_by = ANY($4) RETURNING 1),
m AS (DELETE FROM stock_movements
       WHERE item_id = ANY($2) OR created_by = ANY($4)
          OR po_id IN (SELECT id FROM po) OR po_item_id IN (SELECT id FROM poi)
          OR purchase_line_id IN (SELECT id FROM purchase_lines WHERE purchase_id IN (SELECT id FROM p))
      RETURNING 1),
rn AS (DELETE FROM purchase_return_notes
        WHERE created_by = ANY($4) OR purchase_id IN (SELECT id FROM p) RETURNING 1),
pr AS (DELETE FROM purchase_returns
        WHERE created_by = ANY($4)
           OR purchase_line_id IN (SELECT id FROM purchase_lines WHERE purchase_id IN (SELECT id FROM p)) RETURNING 1),
l AS (DELETE FROM purchase_lines WHERE purchase_id IN (SELECT id FROM p) RETURNING 1),
h AS (DELETE FROM purchase_status_history
       WHERE purchase_id IN (SELECT id FROM p) OR changed_by = ANY($4) RETURNING 1)
DELETE FROM purchases WHERE id IN (SELECT id FROM p)`

// Cleaner deletes rows suites created, by id.
type Cleaner struct {
	mu  sync.Mutex
	ids map[string][]int64
}

// NewCleaner registers teardown, call before servers.
func NewCleaner(t testing.TB) *Cleaner {
	t.Helper()
	c := &Cleaner{ids: make(map[string][]int64)}
	t.Cleanup(func() { c.run(t) })
	return c
}

// Client tracks a company_client row.
func (c *Cleaner) Client(id int64) { c.add("company_client", id) }

// Item tracks an items row.
func (c *Cleaner) Item(id int64) { c.add("items", id) }

// Vendor tracks a vendors row.
func (c *Cleaner) Vendor(id int64) { c.add("vendors", id) }

// Quotation tracks a quotation, revisions tracked separately.
func (c *Cleaner) Quotation(id int64) { c.add("quotations", id) }

// User tracks a users row.
func (c *Cleaner) User(id int64) { c.add("users", id) }

func (c *Cleaner) add(key string, id int64) {
	if id == 0 {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.ids[key] = append(c.ids[key], id)
}

// run deletes tracked rows.
func (c *Cleaner) run(t testing.TB) {
	c.mu.Lock()
	defer c.mu.Unlock()
	// Nil when postgres was unreachable.
	if sharedPool == nil {
		return
	}
	ctx := context.Background()
	if err := c.purge(ctx); err != nil {
		reportCleanupErr(t, "purchasing cleanup: %v", err)
	}
	for _, step := range cleanupPlan {
		ids := c.ids[step.key]
		if len(ids) == 0 {
			continue
		}
		for _, stmt := range step.stmts {
			if _, err := sharedPool.Exec(ctx, stmt, ids); err != nil {
				reportCleanupErr(t, "acceptance cleanup %q: %v", stmt, err)
				break
			}
		}
	}
}

// reportCleanupErr only logs after a failure.
func reportCleanupErr(t testing.TB, format string, args ...any) {
	if t.Failed() {
		t.Logf(format, args...)
		return
	}
	t.Errorf(format, args...)
}

// Bypasses triggers, ledger is immutable.
func (c *Cleaner) purge(ctx context.Context) error {
	q, i, v, u := c.ids["quotations"], c.ids["items"], c.ids["vendors"], c.ids["users"]
	if len(q)+len(i)+len(v)+len(u) == 0 {
		return nil
	}
	tx, err := sharedPool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `SET LOCAL session_replication_role = replica`); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, purgePurchasing, q, i, v, u); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
