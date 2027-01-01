package acceptance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Files lines on a quotation.
func (s *scenarioState) quoteWithLines(lines int, status string) (int64, error) {
	pool := testutil.Pool(s.t)
	ctx := context.Background()
	var qid int64
	if err := pool.QueryRow(ctx, `
		INSERT INTO quotations (quotation_no, company_client_id, company_client_name, status,
		                        discount_pct, product_total, total, total_discount, created_by, updated_by)
		VALUES ($1, 1, 'PT. IMC Ship Management', $2, 0, 0, 0, 0, 1, 1) RETURNING id`,
		s.uniqueName("Q-ATDD-CV"), status).Scan(&qid); err != nil {
		return 0, fmt.Errorf("insert quotation: %w", err)
	}
	// Runs before Cleaner drops links.
	s.t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM purchase_orders WHERE quotation_id = $1`, qid)
		_, _ = pool.Exec(ctx, `DELETE FROM quotation_items WHERE quotation_id = $1`, qid)
		_, _ = pool.Exec(ctx, `DELETE FROM quotation_status_history WHERE quotation_id = $1`, qid)
		_, _ = pool.Exec(ctx, `DELETE FROM quotations WHERE id = $1`, qid)
	})
	for n := 1; n <= lines; n++ {
		if _, err := pool.Exec(ctx, `
			INSERT INTO quotation_items (quotation_id, line_number, item_type, requested_name,
			                             offered_item_id, vendor_product_id, qty,
			                             selling_price, cost_price, discount_pct, created_by)
			VALUES ($1, $2, 'product', 'Barang', $3, $4, 1, 2000, 1000, 0, 1)`,
			qid, n, s.itemID, s.linkID); err != nil {
			return 0, fmt.Errorf("insert line: %w", err)
		}
	}
	return qid, nil
}

// Files a PO line.
func (s *scenarioState) orderLine() error {
	qid, err := s.quoteWithLines(0, "accepted")
	if err != nil {
		return err
	}
	pool := testutil.Pool(s.t)
	ctx := context.Background()
	var poID int64
	if err := pool.QueryRow(ctx, `
		INSERT INTO purchase_orders (quotation_id, company_client_id, po_date, discount_pct, created_by, updated_by)
		VALUES ($1, 1, CURRENT_DATE, 0, 1, 1) RETURNING id`, qid).Scan(&poID); err != nil {
		return fmt.Errorf("insert PO: %w", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO purchase_order_items (po_id, line_number, item_type, offered_item_id, vendor_product_id,
		                                  qty, selling_price, cost_price, discount_pct, created_by)
		VALUES ($1, 1, 'product', $2, $3, 1, 2000, 1000, 0, 1)`, poID, s.itemID, s.linkID); err != nil {
		return fmt.Errorf("insert PO line: %w", err)
	}
	return nil
}

func (s *scenarioState) useVendor(q, po int) error {
	if err := s.linkVendor(false); err != nil {
		return err
	}
	for range q {
		if _, err := s.quoteWithLines(1, "sent"); err != nil {
			return err
		}
	}
	for range po {
		if err := s.orderLine(); err != nil {
			return err
		}
	}
	return nil
}

func (s *scenarioState) singleQuoteManyLines(lines int) error {
	if err := s.linkVendor(false); err != nil {
		return err
	}
	_, err := s.quoteWithLines(lines, "sent")
	return err
}

func (s *scenarioState) retireLinks() error {
	_, err := testutil.Pool(s.t).Exec(context.Background(),
		`UPDATE vendor_products SET is_active = FALSE WHERE vendor_id = $1`, s.vendorID)
	return err
}

func registerUsageSteps(sc *godog.ScenarioContext, state *scenarioState) {
	sc.Step(`^the vendor is on (\d+) quotation lines? and (\d+) PO lines?$`, state.useVendor)
	sc.Step(`^a quotation uses the vendor on (\d+) lines$`, state.singleQuoteManyLines)
	sc.Step(`^the vendor's links are retired$`, state.retireLinks)
}

func (s *scenarioState) quotesOnVendor(list string) error {
	if err := s.linkVendor(false); err != nil {
		return err
	}
	for _, status := range strings.Split(list, ", ") {
		if _, err := s.quoteWithLines(1, status); err != nil {
			return err
		}
	}
	return nil
}

func (s *scenarioState) recentRead(list string) error {
	var rows []struct {
		Status string `json:"status"`
	}
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	got := make([]string, len(rows))
	for i, r := range rows {
		got[i] = r.Status
	}
	if strings.Join(got, ", ") != list {
		return fmt.Errorf("want %q got %q", list, strings.Join(got, ", "))
	}
	return nil
}

func registerRecentSteps(sc *godog.ScenarioContext, state *scenarioState) {
	sc.Step(`^the vendor is quoted in order "([^"]+)"$`, state.quotesOnVendor)
	sc.Step(`^the user lists the vendor's recent quotations$`, func() error {
		return state.sendRequest(http.MethodGet, state.vendorPath("/quotations"), nil)
	})
	sc.Step(`^the recent quotations read "([^"]+)"$`, state.recentRead)
}
