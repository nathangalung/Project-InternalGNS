package acceptance_test

import (
	"context"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

func (w *world) orderIs(alias, status string) error {
	p, err := w.po(alias)
	if err == nil && p.Status != status {
		err = fmt.Errorf("%s is %s", alias, p.Status)
	}
	return err
}

func (w *world) quotationIs(alias, status string) error {
	o, err := w.order(alias)
	if err != nil {
		return err
	}
	var got string
	if err := w.sql(`SELECT status FROM quotations WHERE id = $1`, []any{o.quotation}, &got); err != nil {
		return err
	}
	if got != status {
		return fmt.Errorf("quotation of %s is %s", alias, got)
	}
	return nil
}

func (w *world) notaIs(alias, label string) error {
	n, err := w.nota(alias)
	if err == nil && n.StatusLabel != label {
		err = fmt.Errorf("%s is %s", alias, n.StatusLabel)
	}
	return err
}

func (w *world) covered(item, alias, received, taken, ordered, open string) error {
	line, err := w.poLine(alias, item)
	if err != nil {
		return err
	}
	var r, t, o, left string
	if err := w.sql(`SELECT received_qty::text, taken_qty::text, ordered_qty::text, open_qty::text
		FROM fn_po_line_coverage($1) WHERE line_id = $2`, []any{w.orders[alias].po, line}, &r, &t, &o, &left); err != nil {
		return err
	}
	return errors.Join(same("arrived", r, received), same("from stock", t, taken), same("on the way", o, ordered), same("open", left, open))
}

func (w *world) stockIs(item, qty, value string) error {
	q, v, err := w.stock(item)
	if err != nil {
		return err
	}
	return errors.Join(same("stock", q, qty), same("stock value", v, value))
}

func (w *world) profitIs(alias, state, profit string) error {
	o, err := w.order(alias)
	if err != nil {
		return err
	}
	var p struct {
		Profit   string `json:"profit"`
		IsActual bool   `json:"isActual"`
	}
	if err := w.get(fmt.Sprintf("/profit/purchase-orders/%d", o.po), &p); err != nil {
		return err
	}
	if p.IsActual != (state == "Aktual") {
		return fmt.Errorf("%s: actual %t", alias, p.IsActual)
	}
	return same("profit", p.Profit, profit)
}

// owes reads what the bill list shows.
func (w *world) owes(alias, total, due string) error {
	i, err := w.invoice(alias)
	if err != nil {
		return err
	}
	var left string
	if err := w.sql(`SELECT (total - fn_invoice_settled(id))::text FROM invoices WHERE id = $1`, []any{i.ID}, &left); err != nil {
		return err
	}
	return errors.Join(same("total", i.Total, total), same("due", left, due))
}

func (w *world) invoiceIs(alias, status string) error {
	i, err := w.invoice(alias)
	if err == nil && i.Status != status {
		err = fmt.Errorf("invoice of %s is %s", alias, i.Status)
	}
	return err
}

func (w *world) bills(alias, client string) error {
	i, err := w.invoice(alias)
	if err == nil && !strings.HasPrefix(i.CompanyName, "PT "+client+" ") {
		err = fmt.Errorf("invoice bills %s", i.CompanyName)
	}
	return err
}

func (w *world) notaOwes(alias, due string) error {
	var total, left string
	if err := w.sql(`SELECT total::text, due::text FROM fn_purchase_balance($1)`, []any{w.notas[alias]}, &total, &left); err != nil {
		return err
	}
	n, err := w.nota(alias)
	if err != nil {
		return err
	}
	if err := same("nota page total", n.Total, total); err != nil {
		return err
	}
	return same("nota due", left, due)
}

func (w *world) cashMoved(by string) error {
	var moved string
	if err := w.sql(`SELECT (SUM(CASE direction WHEN 'in' THEN amount ELSE -amount END) - $1::text::numeric)::text FROM cash_entries`,
		[]any{w.cash}, &moved); err != nil {
		return err
	}
	return same("cash", moved, by)
}

// needs reads Tambah Pembelian.
func (w *world) needs(alias, item, qty string) error {
	o, err := w.order(alias)
	if err != nil {
		return err
	}
	var rows []struct {
		PoID    int64  `json:"poId"`
		ItemID  int64  `json:"itemId"`
		NeedQty string `json:"needQty"`
	}
	if err := w.get("/purchases/needs", &rows); err != nil {
		return err
	}
	for _, r := range rows {
		if r.PoID == o.po && (item == "" || r.ItemID == w.items[item]) {
			if item == "" {
				return fmt.Errorf("%s still needs item %d", alias, r.ItemID)
			}
			return same("needs", r.NeedQty, qty)
		}
	}
	if item != "" {
		return fmt.Errorf("%s of %s is not listed", item, alias)
	}
	return nil
}

func (w *world) needsNothing(alias string) error { return w.needs(alias, "", "") }

func (w *world) lineNamed(item, alias, name string) error {
	line, err := w.poLine(alias, item)
	if err != nil {
		return err
	}
	var got string
	if err := w.sql(`SELECT item_name FROM purchase_order_items WHERE id = $1`, []any{line}, &got); err == nil && !strings.HasPrefix(got, name+" ") {
		return fmt.Errorf("line is named %s", got)
	}
	return err
}

func (w *world) actAs(role string) { w.role = role }

// together sends two moves at once.
func (w *world) together(winners int, a, b func() (reply, error)) error {
	var wg sync.WaitGroup
	var got [2]reply
	var errs [2]error
	for i, move := range []func() (reply, error){a, b} {
		wg.Go(func() { got[i], errs[i] = move() })
	}
	wg.Wait()
	if err := errors.Join(errs[:]...); err != nil {
		return err
	}
	won := 0
	for _, r := range got {
		if r.ok() {
			won++
		}
	}
	if won != winners || got[0].code >= 500 || got[1].code >= 500 {
		return fmt.Errorf("want %d winners: %d %s, %d %s", winners, got[0].code, got[0].body, got[1].code, got[1].body)
	}
	return nil
}

func (w *world) bothTake(a, b, qty, item string) error {
	w.trail = append(w.trail, "stock taken twice at once")
	move := func(alias string) func() (reply, error) {
		return func() (reply, error) {
			line, err := w.poLine(alias, item)
			if err != nil {
				return reply{}, err
			}
			return w.call(w.role, http.MethodPost, "/stock/takes", obj{"poItemId": line, "qty": qty}, -1)
		}
	}
	return w.together(1, move(a), move(b))
}

func (w *world) payWhileCancelled(amount, alias string) error {
	i, err := w.invoice(alias)
	if err != nil {
		return err
	}
	w.trail = append(w.trail, "payment meets cancel")
	return w.together(1,
		func() (reply, error) {
			return w.call(w.role, http.MethodPost, fmt.Sprintf("/receivables/%d/payments", i.ID),
				obj{"entryDate": today(), "amount": amount}, i.RowVersion)
		},
		func() (reply, error) {
			return w.call(w.role, http.MethodPatch, fmt.Sprintf("/invoices/%d/status", i.ID),
				obj{"status": "cancelled", "note": "Uji alur"}, -1)
		})
}

func (w *world) arriveWhileCancelled(alias string) error {
	n, err := w.nota(alias)
	if err != nil {
		return err
	}
	if n, err = w.withFile(n); err != nil {
		return err
	}
	w.trail = append(w.trail, "arrival meets cancel")
	move := func(body obj) func() (reply, error) {
		return func() (reply, error) {
			return w.call(w.role, http.MethodPatch, fmt.Sprintf("/purchases/%d/status", n.ID), body, n.RowVersion)
		}
	}
	return w.together(1, move(obj{"to": "received"}), move(obj{"to": "cancelled", "reason": "Uji alur"}))
}

func (w *world) bothArrive(a, b string) error {
	arrive := func(alias string) func() (reply, error) {
		return func() (reply, error) {
			n, err := w.nota(alias)
			if err == nil {
				n, err = w.withFile(n)
			}
			if err != nil {
				return reply{}, err
			}
			return w.call(w.role, http.MethodPatch, fmt.Sprintf("/purchases/%d/status", n.ID), obj{"to": "received"}, n.RowVersion)
		}
	}
	w.trail = append(w.trail, "two arrivals at once")
	return w.together(2, arrive(a), arrive(b))
}

// taxed reads one party's Rekap Pajak.
func (w *world) taxed(kind, amount, alias string) error {
	column, id := "purchaseId", w.notas[alias]
	if kind == "Keluaran" {
		column, id = "quotationId", w.orders[alias].quotation
	}
	var recap struct {
		Documents []obj `json:"documents"`
	}
	if err := w.get("/tax-recap?from="+today()+"&to="+today(), &recap); err != nil {
		return err
	}
	total := new(big.Rat)
	for _, d := range recap.Documents {
		if ref, _ := d[column].(float64); int64(ref) == id && d["kind"] == map[string]string{"Keluaran": "output", "Masukan": "input"}[kind] {
			part, _ := new(big.Rat).SetString(d["amount"].(string))
			total.Add(total, part)
		}
	}
	return same("PPN "+kind, total.RatString(), amount)
}

const name = `"([^"]+)"`

func steps(sc *godog.ScenarioContext, w func() *world) {
	type def struct {
		text string
		fn   any
	}
	// Bound late, world is per scenario.
	for _, d := range []def{
		{`an? (draft|sent|accepted|working|delivered|billed) order ` + name + ` from ` + name + `(?: with ongkir (\d+))?:`,
			func(a, b, c, d string, t *godog.Table) error { return w().givenOrder(a, b, c, d, t) }},
		{`an (ordered|arrived) nota ` + name + ` from ` + name + `(?: with ongkir (\d+))?:`,
			func(a, b, c, d string, t *godog.Table) error { return w().givenNota(a, b, c, d, t) }},
		{`nota ` + name + ` is ordered from ` + name + `(?: with ongkir (\d+))?:`,
			func(a, b, c string, t *godog.Table) error { return w().orderNota(a, b, c, t) }},
		{`the (client|vendor|item) ` + name + ` is deactivated`, func(a, b string) error { return w().retire(a, b) }},
		{`the (client|vendor|item) ` + name + ` is renamed ` + name, func(a, b, c string) error { return w().rename(a, b, c) }},
		{`I am (\w+)`, func(a string) { w().actAs(a) }},
		{`it is refused because ` + name, func(a string) error { return w().isRefused(a) }},

		{name + ` is sent`, func(a string) error { return w().send(a) }},
		{name + ` is accepted`, func(a string) error { return w().accept(a) }},
		{name + ` is revised as ` + name, func(a, b string) error { return w().revise(a, b) }},
		{`quotation ` + name + ` is cancelled`, func(a string) error { return w().cancelQuotation(a) }},
		{name + ` of ` + name + ` is( not)? offered`, func(a, b, c string) error { return w().offer(a, b, c) }},
		{name + ` moves to client ` + name, func(a, b string) error { return w().toClient(a, b) }},
		{`work starts on ` + name, func(a string) error { return w().start(a) }},
		{name + ` is delivered`, func(a string) error { return w().deliver(a) }},
		{name + ` goes back to PO Diunggah`, func(a string) error { return w().back(a) }},
		{`delivered PO ` + name + ` is cancelled`, func(a string) error { return w().cancelDelivered(a, nil) }},
		{`delivered PO ` + name + ` is cancelled and ` + name + ` goes back to the vendor for (\d+)`,
			func(a, b, c string) error { return w().cancelDelivered(a, map[string]string{b: c}) }},
		{`(\d+) is returned to the client of ` + name, func(a, b string) error { return w().refundClient(a, b) }},
		{`the total of the invoice of ` + name + ` is corrected to (\d+)`, func(a, b string) error { return w().round(a, b) }},
		{`PO ` + name + ` is cancelled`, func(a string) error { return w().cancelPO(a) }},
		{`Ubah PO ` + name + ` sets the (qty|harga beli|harga jual) of ` + name + ` to (\d+)`,
			func(a, b, c, d string) error { return w().editLine(a, b, c, d) }},
		{`Ubah PO ` + name + ` drops ` + name, func(a, b string) error { return w().dropLine(a, b) }},
		{`Ubah PO ` + name + ` adds (\d+) ` + name + ` at (\d+) from ` + name,
			func(a, b, c, d, e string) error { return w().addLine(a, b, c, d, e) }},
		{`Ubah PO ` + name + ` turns PPN off`, func(a string) error { return w().noPPN(a) }},

		{`nota ` + name + ` arrives`, func(a string) error { return w().arrive(a) }},
		{`nota ` + name + ` is on its way`, func(a string) error { return w().ship(a) }},
		{`nota ` + name + ` is cancelled`, func(a string) error { return w().cancelNota(a) }},
		{`nota ` + name + ` is changed to (\d+) ` + name + ` at (\d+)`, func(a, b, c, d string) error { return w().notaQty(a, c, b, d) }},
		{`nota ` + name + ` moves to vendor ` + name, func(a, b string) error { return w().notaVendor(a, b) }},
		{`(\d+) ` + name + ` of nota ` + name + ` move to stock`, func(a, b, c string) error { return w().moveToStock(a, b, c) }},
		{`(\d+) is paid for nota ` + name, func(a, b string) error { return w().payNota(a, b) }},
		{`the vendor returns (\d+) for nota ` + name, func(a, b string) error { return w().refundNota(a, b) }},
		{`faktur ` + name + ` of (\d+) is set on nota ` + name, func(a, b, c string) error { return w().faktur(a, b, c) }},
		{`the faktur of nota ` + name + ` is cleared`, func(a string) error { return w().noFaktur(a) }},

		{`stok awal is (\d+) ` + name + ` at (\d+)`, func(a, b, c string) error { return w().opening(a, b, c) }},
		{name + ` takes (\d+) ` + name + ` from stock`, func(a, b, c string) error { return w().take(a, b, c) }},
		{name + ` returns (\d+) ` + name + ` to stock`, func(a, b, c string) error { return w().giveBack(a, b, c) }},
		{name + ` is counted as (\d+)`, func(a, b string) error { return w().count(a, b) }},

		{`the invoice of ` + name + ` is sent`, func(a string) error { return w().sendInvoice(a) }},
		{`the invoice of ` + name + ` is cancelled`, func(a string) error { return w().cancelInvoice(a) }},
		{`the invoice of ` + name + ` is marked paid`, func(a string) error { return w().settle(a) }},
		{`a Pengganti is issued for ` + name, func(a string) error { return w().replaceInvoice(a) }},
		{`the client pays (\d+) for ` + name + `(?: less PPh (\d+))?`, func(a, b, c string) error { return w().pay(a, b, c) }},
		{`the newest payment of ` + name + ` is deleted`, func(a string) error { return w().undo(a) }},
		{`the first payment of nota ` + name + ` is deleted`, func(a string) error { return w().undoFirst(a) }},
		{`bukti potong ` + name + ` is filled in for ` + name, func(a, b string) error { return w().slip(a, b) }},

		{name + ` and ` + name + ` both take the last (\d+) ` + name + ` at once`,
			func(a, b, c, d string) error { return w().bothTake(a, b, c, d) }},
		{`the client pays (\d+) for ` + name + ` while its invoice is cancelled`, func(a, b string) error { return w().payWhileCancelled(a, b) }},
		{`nota ` + name + ` arrives while it is cancelled`, func(a string) error { return w().arriveWhileCancelled(a) }},

		{`notas ` + name + ` and ` + name + ` arrive at once`, func(a, b string) error { return w().bothArrive(a, b) }},
		{`account ` + name + ` is opened`, func(a string) error { return w().openAccount(a) }},
		{`account ` + name + ` is retired`, func(a string) error { return w().retireAccount(a) }},
		{`the client pays (\d+) for ` + name + ` into ` + name, func(a, b, c string) error { return w().payInto(a, b, c) }},

		{`Rekap Pajak counts PPN (Keluaran|Masukan) ([\d.]+) for ` + name, func(a, b, c string) error { return w().taxed(a, b, c) }},
		{`PO ` + name + ` is (UPLOADED|ON_PROGRESS|DELIVERED|CANCELLED)`, func(a, b string) error { return w().orderIs(a, b) }},
		{`quotation ` + name + ` is (sent|revision|draft)`, func(a, b string) error { return w().quotationIs(a, b) }},
		{`nota ` + name + ` reads (\w+)`, func(a, b string) error { return w().notaIs(a, b) }},
		{name + ` of ` + name + ` has (\d+) arrived, (\d+) from stock, (\d+) on the way and (\d+) open`,
			func(a, b, c, d, e, f string) error { return w().covered(a, b, c, d, e, f) }},
		{`stock holds (\d+) ` + name + ` worth ([\d.]+)`, func(a, b, c string) error { return w().stockIs(b, a, c) }},
		{`the profit of ` + name + ` is (Aktual|Estimasi) (-?[\d.]+)`, func(a, b, c string) error { return w().profitIs(a, b, c) }},
		{`the invoice of ` + name + ` totals ([\d.]+) with ([\d.]+) unpaid`, func(a, b, c string) error { return w().owes(a, b, c) }},
		{`the invoice of ` + name + ` is (draft|sent|paid|cancelled) now`, func(a, b string) error { return w().invoiceIs(a, b) }},
		{`the invoice of ` + name + ` bills ` + name, func(a, b string) error { return w().bills(a, b) }},
		{`nota ` + name + ` owes (-?[\d.]+)`, func(a, b string) error { return w().notaOwes(a, b) }},
		{`cash moved by (-?[\d.]+)`, func(a string) error { return w().cashMoved(a) }},
		{name + ` still needs (\d+) ` + name, func(a, b, c string) error { return w().needs(a, c, b) }},
		{name + ` needs nothing more`, func(a string) error { return w().needsNothing(a) }},
		{name + ` of ` + name + ` is still named ` + name, func(a, b, c string) error { return w().lineNamed(a, b, c) }},
	} {
		sc.Step("^"+d.text+"$", d.fn)
	}
}

// joins are neighbouring moves.
func joins(trail []string) []string {
	var out []string
	for i := 1; i < len(trail); i++ {
		out = append(out, trail[i-1]+" -> "+trail[i])
	}
	return out
}

// redundant lists scenarios adding no join.
func redundant(trails map[string][]string) []string {
	owners := map[string]map[string]bool{}
	for title, trail := range trails {
		for _, j := range joins(trail) {
			if owners[j] == nil {
				owners[j] = map[string]bool{}
			}
			owners[j][title] = true
		}
	}
	var out []string
	for title, trail := range trails {
		if !slices.ContainsFunc(joins(trail), func(j string) bool { return len(owners[j]) == 1 }) {
			out = append(out, title)
		}
	}
	slices.Sort(out)
	return out
}

func TestRedundant(t *testing.T) {
	got := redundant(map[string][]string{
		"first half": {"a", "b", "c"}, "second half": {"d", "e", "f"},
		"the join": {"c", "d"}, "end to end": {"a", "b", "c", "d", "e", "f"},
	})
	want := []string{"end to end", "first half", "second half", "the join"}
	if !slices.Equal(got, want) {
		t.Fatalf("overlapping flows: %v", got)
	}
	if got := redundant(map[string][]string{"first half": {"a", "b", "c"}, "the join": {"c", "d"}}); len(got) != 0 {
		t.Fatalf("separate flows: %v", got)
	}
}

func TestJourneys(t *testing.T) {
	testutil.Pool(t)
	s := newSuite(t)
	var w *world
	trails := map[string][]string{}
	status := godog.TestSuite{
		ScenarioInitializer: func(sc *godog.ScenarioContext) {
			sc.Before(func(ctx context.Context, _ *godog.Scenario) (context.Context, error) {
				var err error
				w, err = s.newWorld()
				return ctx, err
			})
			sc.StepContext().Before(func(ctx context.Context, st *godog.Step) (context.Context, error) {
				if w.refused && !strings.HasPrefix(st.Text, "it is refused") {
					return ctx, fmt.Errorf("unexpected refusal: %s", w.reason())
				}
				return ctx, nil
			})
			sc.StepContext().After(func(ctx context.Context, _ *godog.Step, st godog.StepResultStatus, err error) (context.Context, error) {
				if st != godog.StepPassed {
					return ctx, err
				}
				return ctx, w.balanced()
			})
			sc.After(func(ctx context.Context, sn *godog.Scenario, err error) (context.Context, error) {
				trails[sn.Name] = w.trail
				if err == nil && w.refused {
					err = fmt.Errorf("unexpected refusal: %s", w.reason())
				}
				return ctx, err
			})
			steps(sc, func() *world { return w })
		},
		Options: &godog.Options{Format: "pretty", Paths: []string{"features"}, TestingT: t, Strict: true},
	}.Run()
	if status != 0 {
		t.Fatalf("godog status %d", status)
	}
	if extra := redundant(trails); len(extra) > 0 {
		t.Fatalf("these scenarios join nothing new:\n%s", strings.Join(extra, "\n"))
	}
}
