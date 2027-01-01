package acceptance_test

import (
	"context"
	"fmt"
	"math/big"
	"strings"
	"time"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/tz"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

func lastYear() int { return tz.Now().Year() - 1 }

// yearRevenue reads a year's dashboard.
func (w *world) yearRevenue(year int) (*big.Rat, error) {
	var page struct {
		TotalRevenue string `json:"totalRevenue"`
	}
	if err := w.get(fmt.Sprintf("/dashboard/summary?from=%d-01-01&to=%d-01-01", year, year+1), &page); err != nil {
		return nil, err
	}
	out, ok := new(big.Rat).SetString(page.TotalRevenue)
	if !ok {
		return nil, fmt.Errorf("revenue of %d is %q", year, page.TotalRevenue)
	}
	return out, nil
}

// revenueOf counts since the year turned.
func (w *world) revenueOf(which, revenue string) error {
	year := lastYear()
	if which == "this" {
		year++
	}
	now, err := w.yearRevenue(year)
	if err != nil {
		return err
	}
	return same(which+" year's revenue", now.Sub(now, w.years[year]).RatString(), revenue)
}

// numberedIn checks a number's month and year.
func (w *world) numberedIn(kind, alias, when, revision string) error {
	query := map[string]string{
		"quotation":     `SELECT quotation_no FROM quotations WHERE id = $1`,
		"delivery note": `SELECT COALESCE(delivery_note_number, '') FROM purchase_orders WHERE quotation_id = $1`,
		"invoice":       `SELECT invoice_no FROM invoices WHERE quotation_id = $1 ORDER BY id DESC LIMIT 1`,
		"purchase":      `SELECT purchase_no FROM purchases WHERE id = $1`,
	}[kind]
	id := w.purchases[alias]
	if kind != "purchase" {
		id = w.orders[alias].quotation
	}
	var no, month string
	if err := w.sql(query, []any{id}, &no); err != nil {
		return err
	}
	if err := w.sql(`SELECT fn_month_to_roman(EXTRACT(MONTH FROM CURRENT_DATE)::int) || '/' || EXTRACT(YEAR FROM CURRENT_DATE)`, nil, &month); err != nil {
		return err
	}
	if when == "December" {
		month = fmt.Sprintf("XII/%d", lastYear())
	}
	if !strings.HasSuffix(no, "/GNS/"+month+revision) {
		return fmt.Errorf("%s of %s is %s", kind, alias, no)
	}
	return nil
}

// yearTurns ages every document into December.
func (w *world) yearTurns() error {
	w.trail = append(w.trail, "the year turned")
	before, err := w.yearRevenue(lastYear())
	if err != nil {
		return err
	}
	ctx := context.Background()
	tx, err := testutil.Pool(w.t).Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	// Filed rows refuse a plain update.
	if _, err := tx.Exec(ctx, `SET LOCAL session_replication_role = replica`); err != nil {
		return err
	}
	december := time.Date(lastYear(), time.December, 30, 0, 0, 0, 0, tz.Jakarta())
	days := int(tz.Now().Sub(december).Hours() / 24)
	for _, move := range []struct{ rows, dates string }{
		{"quotations WHERE id IN (SELECT id FROM q)", "created_at"},
		{"quotation_status_history WHERE quotation_id IN (SELECT id FROM q)", "changed_at"},
		{"purchase_orders WHERE id IN (SELECT id FROM po)", "po_date delivery_note_date created_at"},
		{"po_status_history WHERE po_id IN (SELECT id FROM po)", "changed_at"},
		{"invoices WHERE id IN (SELECT id FROM inv)", "invoice_date due_date created_at paid_at"},
		{"invoice_status_history WHERE invoice_id IN (SELECT id FROM inv)", "changed_at"},
		{"purchases WHERE id IN (SELECT id FROM purchase)", "purchase_date received_at created_at tax_invoice_date"},
		{"purchase_status_history WHERE purchase_id IN (SELECT id FROM purchase)", "changed_at"},
		{"stock_movements WHERE id IN (SELECT id FROM sm)", "movement_date created_at"},
		{"cash_entries WHERE id IN (SELECT id FROM cash)", "entry_date created_at"},
	} {
		table, where, _ := strings.Cut(move.rows, " ")
		set := make([]string, 0, 4)
		for _, c := range strings.Fields(move.dates) {
			set = append(set, fmt.Sprintf("%[1]s = %[1]s - INTERVAL '%[2]d days'", c, days))
		}
		if _, err := tx.Exec(ctx, touched+"UPDATE "+table+" SET "+strings.Join(set, ", ")+" "+where, w.scope()...); err != nil {
			return fmt.Errorf("age %s: %w", table, err)
		}
	}
	// December's own counters number them.
	for _, doc := range []struct{ kind, table, column string }{
		{"Q", "quotations", "quotation_no"}, {"DN", "purchase_orders", "delivery_note_number"}, {"PB", "purchases", "purchase_no"},
	} {
		scope := map[string]string{"Q": "q", "DN": "po", "PB": "purchase"}[doc.kind]
		rows, err := tx.Query(ctx, touched+fmt.Sprintf("SELECT id FROM %[1]s WHERE id IN (SELECT id FROM %[2]s) AND %[3]s IS NOT NULL ORDER BY id",
			doc.table, scope, doc.column), w.scope()...)
		if err != nil {
			return err
		}
		var ids []int64
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err != nil {
				return err
			}
			ids = append(ids, id)
		}
		for _, id := range ids {
			if _, err := tx.Exec(ctx, fmt.Sprintf(`WITH c AS (
				  INSERT INTO doc_counters AS d (doc_type, year, last_seq) VALUES ('%[1]s', $2, 1)
				  ON CONFLICT (doc_type, year) DO UPDATE SET last_seq = d.last_seq + 1 RETURNING last_seq)
				UPDATE %[2]s SET %[3]s = '%[1]s-' || lpad(c.last_seq::text, 5, '0') || '/GNS/XII/' || $2::int FROM c WHERE id = $1`,
				doc.kind, doc.table, doc.column), id, lastYear()); err != nil {
				return err
			}
		}
	}
	if _, err := tx.Exec(ctx, touched+`UPDATE invoices i SET invoice_no = 'INV' || substr(po.delivery_note_number, 3)
		FROM po WHERE po.id = i.po_id`, w.scope()...); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	w.years = map[int]*big.Rat{lastYear(): before}
	w.years[lastYear()+1], err = w.yearRevenue(lastYear() + 1)
	return err
}
