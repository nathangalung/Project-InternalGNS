package acceptance_test

import (
	"context"
	"fmt"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Inserted documents, dropped first.
type docs struct {
	s                        *scenarioState
	quotes, orders, invoices []int64
}

func (s *scenarioState) docs() *docs {
	d := &docs{s: s}
	pool := testutil.Pool(s.t)
	ctx := context.Background()
	// Runs before Cleaner drops clients.
	s.t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM invoices WHERE id = ANY($1)`, d.invoices)
		_, _ = pool.Exec(ctx, `DELETE FROM purchase_orders WHERE id = ANY($1)`, d.orders)
		_, _ = pool.Exec(ctx, `DELETE FROM quotation_status_history WHERE quotation_id = ANY($1)`, d.quotes)
		_, _ = pool.Exec(ctx, `DELETE FROM quotations WHERE id = ANY($1)`, d.quotes)
	})
	return d
}

func (d *docs) quotation(clientID int64, contactID *int64, status string) (int64, error) {
	var id int64
	err := testutil.Pool(d.s.t).QueryRow(context.Background(), `
		INSERT INTO quotations (quotation_no, company_client_id, company_client_name, contact_id, status,
		                        discount_pct, product_total, total, total_discount, created_by, updated_by)
		VALUES ($1, $2, 'ATDD', $3, $4, 0, 0, 0, 0, 1, 1) RETURNING id`,
		d.s.uniqueName("Q-ATDD-CV"), clientID, contactID, status).Scan(&id)
	if err != nil {
		return 0, fmt.Errorf("insert quotation: %w", err)
	}
	d.quotes = append(d.quotes, id)
	return id, nil
}

func (d *docs) order(quoteID, clientID int64, contactID *int64) (int64, error) {
	var id int64
	err := testutil.Pool(d.s.t).QueryRow(context.Background(), `
		INSERT INTO purchase_orders (quotation_id, company_client_id, contact_id, po_date,
		                             discount_pct, created_by, updated_by)
		VALUES ($1, $2, $3, CURRENT_DATE, 0, 1, 1) RETURNING id`,
		quoteID, clientID, contactID).Scan(&id)
	if err != nil {
		return 0, fmt.Errorf("insert PO: %w", err)
	}
	d.orders = append(d.orders, id)
	return id, nil
}

func (d *docs) invoice(quoteID, orderID, clientID int64, contactID *int64) error {
	var id int64
	err := testutil.Pool(d.s.t).QueryRow(context.Background(), `
		INSERT INTO invoices (invoice_no, quotation_id, po_id, company_client_id, contact_id,
		                      invoice_date, buyer_name, created_by)
		VALUES ($1, $2, $3, $4, $5, CURRENT_DATE, 'ATDD', 1) RETURNING id`,
		d.s.uniqueName("INV-ATDD-CV"), quoteID, orderID, clientID, contactID).Scan(&id)
	if err != nil {
		return fmt.Errorf("insert invoice: %w", err)
	}
	d.invoices = append(d.invoices, id)
	return nil
}

// PO i bills quotation i.
func (s *scenarioState) useClient(q, po, inv int) error {
	d := s.docs()
	for i := range q {
		qid, err := d.quotation(s.clientID, nil, "accepted")
		if err != nil {
			return err
		}
		if i >= po {
			continue
		}
		oid, err := d.order(qid, s.clientID, nil)
		if err != nil {
			return err
		}
		if i < inv {
			if err := d.invoice(qid, oid, s.clientID, nil); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *scenarioState) cancelledQuote() error {
	_, err := s.docs().quotation(s.clientID, nil, "cancelled")
	return err
}

// Files under a second client.
func (s *scenarioState) otherNamesContact(kind string) error {
	other, err := s.postClient(s.uniqueName("ATDD CLIENT GRUP"))
	if err != nil {
		return err
	}
	s.otherID = other
	d := s.docs()
	contact := &s.contact.ID
	if kind == "quotation" {
		_, err := d.quotation(other, contact, "accepted")
		return err
	}
	qid, err := d.quotation(other, nil, "accepted")
	if err != nil {
		return err
	}
	if kind == "PO" {
		_, err := d.order(qid, other, contact)
		return err
	}
	oid, err := d.order(qid, other, nil)
	if err != nil {
		return err
	}
	return d.invoice(qid, oid, other, contact)
}

func (s *scenarioState) invoiceStillNames() error {
	var n int
	if err := testutil.Pool(s.t).QueryRow(context.Background(),
		`SELECT COUNT(*) FROM invoices WHERE company_client_id = $1 AND contact_id = $2`,
		s.otherID, s.contact.ID).Scan(&n); err != nil {
		return err
	}
	if n != 1 {
		return fmt.Errorf("want the invoice to keep contact %d, %d do", s.contact.ID, n)
	}
	return nil
}

func registerUsageSteps(sc *godog.ScenarioContext, state *scenarioState) {
	sc.Step(`^the client is on (\d+) quotations?, (\d+) POs? and (\d+) invoices?$`, state.useClient)
	sc.Step(`^a cancelled quotation references the client$`, state.cancelledQuote)
	sc.Step(`^another client's (quotation|PO|invoice) names the client's contact$`, state.otherNamesContact)
	sc.Step(`^the other client's invoice still names the contact$`, state.invoiceStillNames)
}
