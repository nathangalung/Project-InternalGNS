package acceptance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// historyFixture is one past quotation.
type historyFixture struct {
	clientID int64
	requests []string
	offered  []int64
	at       []int
}

// Seeds a sent quotation, one line per request.
func (s *scenarioState) seedPastQuotation(n int) error {
	ctx := context.Background()
	pool := testutil.Pool(s.t)
	tag := testutil.LetterTag(time.Now().UnixNano())
	s.hist = historyFixture{}
	if err := pool.QueryRow(ctx, `
		INSERT INTO company_client (number, name, country_code, created_by, updated_by)
		VALUES (fn_next_client_number(), $1, 'IDN', 1, 1) RETURNING id`,
		"PT Riwayat RFQ "+tag).Scan(&s.hist.clientID); err != nil {
		return fmt.Errorf("insert client: %w", err)
	}
	s.cleaner.Client(s.hist.clientID)
	var qid int64
	if err := pool.QueryRow(ctx, `
		INSERT INTO quotations (quotation_no, company_client_id, company_client_name, discount_pct,
		                        total_produk, total, total_discount, status, created_by, updated_by)
		VALUES ($1, $2, 'PT Riwayat RFQ', 0, 0, 0, 0, 'sent', 1, 1) RETURNING id`,
		"SQ-RFQ-"+tag, s.hist.clientID).Scan(&qid); err != nil {
		return fmt.Errorf("insert quotation: %w", err)
	}
	s.cleaner.Quotation(qid)
	for i := range n {
		req := fmt.Sprintf("REQUEST LAMA %d %s", i+1, tag)
		var itemID, linkID int64
		if err := pool.QueryRow(ctx, `INSERT INTO items (name, created_by, updated_by) VALUES ($1, 1, 1) RETURNING id`,
			fmt.Sprintf("Produk Riwayat %d %s", i+1, tag)).Scan(&itemID); err != nil {
			return fmt.Errorf("insert item: %w", err)
		}
		s.cleaner.Item(itemID)
		if err := pool.QueryRow(ctx, `
			INSERT INTO vendor_products (vendor_id, item_id, cost_price, created_by, updated_by)
			VALUES (1, $1, 100, 1, 1) RETURNING id`, itemID).Scan(&linkID); err != nil {
			return fmt.Errorf("insert vendor product: %w", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO quotation_items (quotation_id, line_number, item_type, requested_name, offered_item_id,
			                             vendor_product_id, qty, unit_id, selling_price, cost_price,
			                             is_available, discount_pct, created_by)
			VALUES ($1, $2, 'product', $3, $4, $5, 1, (SELECT id FROM units ORDER BY id LIMIT 1),
			        150, 100, TRUE, 0, 1)`, qid, i+1, req, itemID, linkID); err != nil {
			return fmt.Errorf("insert line: %w", err)
		}
		s.hist.requests = append(s.hist.requests, req)
		s.hist.offered = append(s.hist.offered, itemID)
	}
	return nil
}

// Same RFQ, new rows before each request.
func (s *scenarioState) importWithInsertedRows(extra int) error {
	rows := make([]items.MatchRowInput, 0, (extra+1)*len(s.hist.requests))
	s.hist.at = s.hist.at[:0]
	for i, req := range s.hist.requests {
		for j := range extra {
			rows = append(rows, items.MatchRowInput{Name: fmt.Sprintf("BARIS SISIPAN %d %d", i, j), Qty: 1})
		}
		s.hist.at = append(s.hist.at, len(rows))
		rows = append(rows, items.MatchRowInput{Name: req, Qty: 2})
	}
	return s.sendRequest(http.MethodPost, "/items/match-rows", items.MatchRowsRequest{Rows: rows, ClientID: &s.hist.clientID})
}

func (s *scenarioState) importedRows() ([]items.MatchRowResult, error) {
	if s.last.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("want 200 got %d body=%s", s.last.StatusCode, s.body)
	}
	var out items.MatchRowsResponse
	if err := json.Unmarshal(s.body, &out); err != nil {
		return nil, err
	}
	return out.Rows, nil
}

func (s *scenarioState) requestsTakePastOffer() error {
	rows, err := s.importedRows()
	if err != nil {
		return err
	}
	for k, i := range s.hist.at {
		r := rows[i]
		if r.Matched == nil || r.Matched.ItemID != s.hist.offered[k] || r.Source != "HISTORY" {
			return fmt.Errorf("row %d: want item %d from HISTORY got %+v", i, s.hist.offered[k], r)
		}
		if r.Requested.Name != s.hist.requests[k] {
			return fmt.Errorf("row %d echoes %q", i, r.Requested.Name)
		}
	}
	return nil
}

func (s *scenarioState) insertedRowsTakeNoPastOffer() error {
	rows, err := s.importedRows()
	if err != nil {
		return err
	}
	old := map[int]bool{}
	for _, i := range s.hist.at {
		old[i] = true
	}
	for i, r := range rows {
		if !old[i] && r.Source == "HISTORY" {
			return fmt.Errorf("inserted row %d took a past offer %+v", i, r)
		}
	}
	return nil
}

func registerHistorySteps(sc *godog.ScenarioContext, s *scenarioState) {
	sc.Step(`^a client's sent quotation offered (\d+) requests$`, s.seedPastQuotation)
	sc.Step(`^the user imports that RFQ again with (\d+) new rows? before each request$`, s.importWithInsertedRows)
	sc.Step(`^each request takes the product it was offered before$`, s.requestsTakePastOffer)
	sc.Step(`^no inserted row takes a past offer$`, s.insertedRowsTakeNoPastOffer)
}
