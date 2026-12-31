package acceptance_test

import (
	"fmt"
	"math/rand/v2"
	"os"
	"strconv"
	"strings"
	"testing"
)

// walkMoves are what people may try next.
func walkMoves(w *world, r *rand.Rand) []func() error {
	pick := func(of ...string) string { return of[r.IntN(len(of))] }
	n := func(top int) string { return strconv.Itoa(1 + r.IntN(top)) }
	a, item, vendor := pick("A", "B"), pick("Tali", "Cat"), pick("Jaya", "Murah")
	money := pick("1000", "50000", "111000", "400000", "555000", "1110000")
	moves := []func() error{
		func() error { return w.start(a) }, func() error { return w.start(a) }, func() error { return w.back(a) },
		func() error { return w.deliver(a) }, func() error { return w.deliver(a) }, func() error { return w.cancelPO(a) },
		func() error { return w.toClient(a, pick("Bahari", "Samudra")) },
		func() error { return w.editLine(a, "qty", item, n(15)) },
		func() error { return w.editLine(a, "harga jual", item, n(9)+"3333") },
		func() error { return w.editLine(a, "harga beli", item, n(9)+"7777") },
		func() error { return w.dropLine(a, item) },
		func() error { return w.addLine(a, n(5), item, "45000", vendor) },
		func() error { return w.noPPN(a) },
		func() error { return w.retire("vendor", vendor) }, func() error { return w.retire("item", item) },
		func() error { return w.opening(n(9), item, n(9)+"1111") },
		func() error { return w.take(a, n(6), item) }, func() error { return w.take(a, n(6), item) },
		func() error { return w.giveBack(a, n(6), item) },
		func() error { return w.count(item, strconv.Itoa(r.IntN(6))) },
		func() error { return w.buyAny(r, a, vendor) }, func() error { return w.buyAny(r, a, vendor) }, func() error { return w.buyAny(r, a, vendor) },
	}
	if p, err := w.po(a); err == nil && p.Status == "DELIVERED" {
		moves = append(moves,
			func() error { return w.sendInvoice(a) }, func() error { return w.sendInvoice(a) },
			func() error { return w.cancelInvoice(a) }, func() error { return w.settle(a) },
			func() error { return w.replaceInvoice(a) }, func() error { return w.replaceInvoice(a) },
			func() error { return w.pay(money, a, "") }, func() error { return w.pay(money, a, "20000") },
			func() error { return w.undoAny(a) })
		moves = append(moves, func() error { return w.round(a, pick("1110001", "1109400", "555300")) },
			func() error { return w.cancelDelivered(a, nil) }, func() error { return w.cancelDelivered(a, map[string]string{item: n(9) + "0000"}) })
	}
	if p, err := w.po(a); err == nil && p.Status == "CANCELLED" {
		moves = append(moves, func() error { return w.refundClient(money, a) }, func() error { return w.undoAny(a) })
	}
	if len(w.notas) > 0 {
		nota := fmt.Sprintf("N%d", r.IntN(len(w.notas)))
		moves = append(moves,
			func() error { return w.arrive(nota) }, func() error { return w.arrive(nota) }, func() error { return w.ship(nota) },
			func() error { return w.cancelNota(nota) }, func() error { return w.moveAny(n(6), nota) },
			func() error { return w.notaQty(nota, item, n(15), n(9)+"2345") }, func() error { return w.notaVendor(nota, vendor) },
			func() error { return w.payNota(money, nota) }, func() error { return w.payNota(money, nota) },
			func() error { return w.refundNota(money, nota) }, func() error { return w.undoAny(nota) },
			func() error { return w.faktur("0400-"+nota, n(9)+"000", nota) }, func() error { return w.noFaktur(nota) })
	}
	return moves
}

func (w *world) has(alias, item string) bool {
	_, err := w.poLine(alias, item)
	return err == nil
}

// buyAny mixes orders and stock.
func (w *world) buyAny(r *rand.Rand, first, vendor string) error {
	lines := make([]notaLine, 0, 1+r.IntN(3))
	for range cap(lines) {
		l := notaLine{[]string{"Tali", "Cat"}[r.IntN(2)], strconv.Itoa(1 + r.IntN(12)), fmt.Sprintf("%d1357", 1+r.IntN(8)), "stok"}
		for _, a := range []string{first, "B", "A"} {
			if r.IntN(3) > 0 && w.has(a, l.item) {
				l.order = a
				break
			}
		}
		lines = append(lines, l)
	}
	return w.buy(fmt.Sprintf("N%d", len(w.notas)), vendor, strconv.Itoa(r.IntN(4)*33333), lines)
}

func (w *world) moveAny(qty, nota string) error {
	n, err := w.nota(nota)
	if err != nil {
		return err
	}
	for _, l := range n.Lines {
		if l["poItemId"] != nil {
			return w.act("moved to stock", "POST", fmt.Sprintf("/purchases/%d/lines/%.0f/to-stock", n.ID, l["id"]), obj{"qty": qty}, n.RowVersion)
		}
	}
	return nil
}

// undoAny skips a document without payments.
func (w *world) undoAny(alias string) error {
	if err := w.undo(alias); err != nil && !strings.Contains(err.Error(), "no rows") {
		return err
	}
	return nil
}

// TestProperty_RandomWalk mixes every flow at random.
func TestProperty_RandomWalk(t *testing.T) {
	s := newSuite(t)
	walks, seed := 4, uint64(20261231)
	if v, err := strconv.Atoi(os.Getenv("GNS_WALKS")); err == nil {
		walks = v
	}
	if v, err := strconv.ParseUint(os.Getenv("GNS_PROPERTY_SEED"), 10, 64); err == nil {
		seed = v
	}
	seen := map[string]bool{}
	for i := range walks {
		r := rand.New(rand.NewPCG(seed, uint64(i)))
		w, err := s.newWorld()
		if err != nil {
			t.Fatal(err)
		}
		lines := []saleLine{{"Tali", "goods", "10", "60000", "100000", "Jaya"}, {"Cat", "goods", "5", "20000", "50000", "Murah"}}
		for alias, client := range map[string]string{"A": "Bahari", "B": "Samudra"} {
			if err := w.sell("accepted", alias, client, []string{"", "45000"}[r.IntN(2)], lines); err != nil {
				t.Fatal(err)
			}
		}
		for range 40 {
			moves := walkMoves(w, r)
			err := moves[r.IntN(len(moves))]()
			if err != nil && strings.Contains(err.Error(), "no rows") {
				continue // the line is gone
			}
			if err == nil {
				err = w.balanced()
			}
			if err != nil {
				t.Fatalf("walk %d of seed %d: %v\n%s", i, seed, err, strings.Join(w.trail, "\n"))
			}
		}
		for _, alias := range []string{"A", "B"} {
			if err := w.finish(alias); err != nil {
				t.Fatalf("walk %d of seed %d: %s is stuck: %v\n%s", i, seed, alias, err, strings.Join(w.trail, "\n"))
			}
		}
		for _, j := range joins(w.trail) {
			seen[j] = true
		}
	}
	t.Logf("%d walks joined %d different pairs of moves", walks, len(seen))
	if len(seen) < walks*8 {
		t.Fatalf("walks hardly mixed: %d pairs", len(seen))
	}
}

// finish pays any PO in full.
func (w *world) finish(alias string) error {
	p, err := w.po(alias)
	if err != nil || p.Status == "CANCELLED" {
		return err
	}
	if p.Status == "UPLOADED" {
		if err := w.through(w.start(alias)); err != nil {
			return err
		}
	}
	for item := range w.items {
		var open string
		if err := w.sql(`SELECT COALESCE(SUM(open_qty), 0)::float8::text FROM fn_po_line_coverage($1) WHERE item_id = $2 AND billed`,
			[]any{w.orders[alias].po, w.items[item]}, &open); err != nil {
			return err
		}
		if open == "0" {
			continue
		}
		nota := fmt.Sprintf("N%d", len(w.notas))
		if err := w.buy(nota, "Penutup", "0", []notaLine{{item, open, "10000", alias}}); err != nil || w.refused {
			return w.through(err)
		}
		if err := w.through(w.arrive(nota)); err != nil {
			return err
		}
	}
	if p.Status != "DELIVERED" {
		if err := w.through(w.deliver(alias)); err != nil {
			return err
		}
	}
	for {
		i, err := w.invoice(alias)
		if err != nil {
			return err
		}
		next := map[string]func(string) error{"cancelled": w.replaceInvoice, "draft": w.sendInvoice, "sent": w.settle}[i.Status]
		if next == nil {
			return w.balanced()
		}
		if err := w.through(next(alias)); err != nil {
			return err
		}
	}
}

func (w *world) through(err error) error {
	if err == nil && w.refused {
		err = fmt.Errorf("%s: %s", w.trail[len(w.trail)-1], w.reason())
	}
	return err
}
