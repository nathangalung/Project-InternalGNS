package acceptance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"

	"github.com/cucumber/godog"
	"github.com/go-chi/chi/v5"
	"github.com/shopspring/decimal"

	"github.com/nathangalung/internalgns/apps/api/internal/cashentries"
	"github.com/nathangalung/internalgns/apps/api/internal/dashboard"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/tz"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// shippingTax shapes the quotation's PPN choice.
func shippingTax(cost, tax string) func(*quotations.CreateRequest) {
	return func(c *quotations.CreateRequest) {
		addr := "Pelabuhan Tanjung Priok, Jakarta Utara"
		days := 7
		c.ShippingCost, c.ShippingAddress, c.ShippingDays = &cost, &addr, &days
		off := false
		switch tax {
		case "with untaxed shipping":
			c.ShippingPPN = &off
		case "without PPN":
			c.PPNEnabled = &off
		}
	}
}

func (s *scenarioState) invoiceWithShipping(qty, price, cost, ship, tax string) error {
	// Shipping bills only on delivery orders.
	ctx, pool := context.Background(), testutil.Pool(s.t)
	if _, err := pool.Exec(ctx, `UPDATE items SET kind = 'delivery' WHERE id = $1`, seedItem); err != nil {
		return err
	}
	defer func() { _, _ = pool.Exec(ctx, `UPDATE items SET kind = 'goods' WHERE id = $1`, seedItem) }()
	if err := s.invoiceWith(qty, price, cost, shippingTax(ship, tax)); err != nil {
		return err
	}
	// Filed before kinds existed.
	_, err := pool.Exec(ctx, `UPDATE purchase_order_items SET billed_kind = 'goods' WHERE offered_item_id = $1`, seedItem)
	return err
}

func (s *scenarioState) awaitingIs(want int64) error {
	rows, err := dashboard.NewRepo(testutil.Pool(s.t), testutil.Store(s.t)).Tasks(context.Background(), "finance")
	if err != nil {
		return err
	}
	for _, row := range rows {
		if row.Key == "invoices_awaiting_replacement" && row.Count != want {
			return fmt.Errorf("awaiting replacement want %d got %d", want, row.Count)
		}
	}
	return nil
}

func dec(v string) (decimal.Decimal, error) { return decimal.NewFromString(v) }

// shippingGap checks revenue minus expenses minus profit.
func (s *scenarioState) shippingGap() error {
	ship, err := s.rawSum(`
		SELECT COALESCE(SUM(ii.dpp), 0)::text
		  FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
		 WHERE i.status = 'paid' AND ii.line_type = 'shipping'`)
	if err != nil {
		return err
	}
	if !ship.IsPositive() {
		return fmt.Errorf("no paid shipping DPP to compare")
	}
	rev, err := dec(s.summary.TotalRevenue)
	if err != nil {
		return err
	}
	exp, err := dec(s.summary.TotalExpenses)
	if err != nil {
		return err
	}
	profit, err := dec(s.summary.TotalProfit)
	if err != nil {
		return err
	}
	if gap := rev.Sub(exp).Sub(profit); !gap.Equal(ship) {
		return fmt.Errorf("revenue minus expenses minus profit is %s, shipping DPP %s", gap, ship)
	}
	return nil
}

// monthSeries reads this WIB month's point.
func (s *scenarioState) monthSeries(metric, want string) error {
	if err := s.readSeriesAs("finance", metric); err != nil {
		return err
	}
	if err := s.statusEquals(http.StatusOK); err != nil {
		return err
	}
	var points []dashboard.TimeseriesPoint
	if err := json.Unmarshal(s.body, &points); err != nil {
		return err
	}
	month := tz.Now().Format("2006-01")
	w, err := dec(want)
	if err != nil {
		return err
	}
	for _, p := range points {
		if p.Month != month {
			continue
		}
		got, err := dec(p.Value)
		if err != nil {
			return err
		}
		if !got.Equal(w) {
			return fmt.Errorf("%s series %s want %s got %s", metric, month, w, got)
		}
		return nil
	}
	return fmt.Errorf("%s series has no %s point body=%s", metric, month, s.body)
}

func (s *scenarioState) exportTotal(label, want string) error {
	got, err := s.book.total(label)
	if err != nil {
		return err
	}
	w, err := dec(want)
	if err != nil {
		return err
	}
	if !got.Equal(w) {
		return fmt.Errorf("%s want %s got %s", label, w, got)
	}
	return nil
}

func (s *scenarioState) rememberSummary() error {
	if err := s.readSummaryAs("finance"); err != nil {
		return err
	}
	if err := s.statusEquals(http.StatusOK); err != nil {
		return err
	}
	s.before = s.summary
	return nil
}

// cashServer mounts Kas Lain as finance.
func (s *scenarioState) cashServer() *httptest.Server {
	r := chi.NewRouter()
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			ctx := deps.WithUserRole(deps.WithUserID(req.Context(), defaultUserID), "finance")
			next.ServeHTTP(w, req.WithContext(ctx))
		})
	})
	r.Mount("/cash-entries", cashentries.Routes(deps.Deps{Pool: testutil.Pool(s.t), Queries: testutil.Store(s.t)}))
	srv := httptest.NewServer(r)
	s.t.Cleanup(srv.Close)
	return srv
}

func (s *scenarioState) recordCash(in, out string) error {
	srv := s.cashServer()
	today := tz.Now().Format("2006-01-02")
	for _, e := range []cashentries.EntryInput{
		{EntryDate: today, Direction: cashentries.DirectionIn, Category: "Setoran Modal", Amount: in, Description: "Setoran modal pemilik"},
		{EntryDate: today, Direction: cashentries.DirectionOut, Category: "Sewa Kantor", Amount: out, Description: "Sewa kantor bulan ini"},
	} {
		if err := s.send(srv, http.MethodPost, "/cash-entries/", e); err != nil {
			return err
		}
		if s.last.StatusCode != http.StatusCreated {
			return fmt.Errorf("cash entry want 201 got %d body=%s", s.last.StatusCode, s.body)
		}
		var created cashentries.Entry
		if err := json.Unmarshal(s.body, &created); err != nil {
			return err
		}
		s.forgetCash(created.ID)
	}
	return nil
}

// forgetCash deletes the entry after the suite.
func (s *scenarioState) forgetCash(id int64) {
	s.t.Cleanup(func() {
		ctx := context.Background()
		pool := testutil.Pool(s.t)
		for _, q := range []string{
			`DELETE FROM cash_entry_history WHERE entry_id = $1`,
			`DELETE FROM cash_entries WHERE id = $1`,
		} {
			if _, err := pool.Exec(ctx, q, id); err != nil {
				s.t.Errorf("cleanup cash entry %d: %v", id, err)
			}
		}
	})
}

func (s *scenarioState) figuresUnchanged() error {
	a, b := s.before, s.summary
	if a.TotalRevenue != b.TotalRevenue || a.TotalExpenses != b.TotalExpenses ||
		a.TotalProfit != b.TotalProfit || a.TotalPpn != b.TotalPpn ||
		a.TotalInvoices != b.TotalInvoices || a.TotalInvoicesPaid != b.TotalInvoicesPaid {
		return fmt.Errorf("figures moved from %+v to %+v", a, b)
	}
	if b.TotalRevenue == "0" {
		return fmt.Errorf("nothing to compare: revenue is 0")
	}
	return nil
}

func registerFigureSteps(sc *godog.ScenarioContext, s *scenarioState) {
	sc.Step(`^an invoice for (\d+) units at (\d+) costing (\d+) each with shipping (\d+) (with PPN|with untaxed shipping|without PPN)$`, s.invoiceWithShipping)
	sc.Step(`^the invoice is cancelled and its replacement is paid$`, s.replacementPaid)
	sc.Step(`^the invoice is cancelled$`, func() error { return s.invoiceTo("cancelled") })
	sc.Step(`^the dashboard counts (\d+) invoices awaiting replacement$`, s.awaitingIs)
	sc.Step(`^revenue minus expenses exceeds net profit by the paid shipping DPP$`, s.shippingGap)
	sc.Step(`^this month's "([a-z]+)" series reads (\d+)$`, s.monthSeries)
	sc.Step(`^the export total "([^"]+)" is (\d+)$`, s.exportTotal)
	sc.Step(`^finance has read the dashboard summary$`, s.rememberSummary)
	sc.Step(`^finance records cash entries of (\d+) in and (\d+) out today$`, s.recordCash)
	sc.Step(`^the financial figures are unchanged$`, s.figuresUnchanged)
}

// replacementPaid pays the Pengganti.
func (s *scenarioState) replacementPaid() error {
	if err := s.cancelAndReplace(); err != nil {
		return err
	}
	var det struct {
		ID int64 `json:"id"`
	}
	if err := json.Unmarshal(s.body, &det); err != nil {
		return err
	}
	if det.ID == 0 || det.ID == s.invoiceID {
		return fmt.Errorf("no new Pengganti id body=%s", s.body)
	}
	s.invoiceID = det.ID
	return s.invoiceTo("sent", "paid")
}
