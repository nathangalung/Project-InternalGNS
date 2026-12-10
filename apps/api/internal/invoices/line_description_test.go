package invoices

import "testing"

func TestLineDescription_Default(t *testing.T) {
	addr := "Gudang A, Jakarta"
	saved := "Kirim pagi"
	empty := ""
	cases := []struct {
		name string
		it   InvoiceItem
		want string
	}{
		{"product prints its destination", InvoiceItem{ItemName: "Tali", ShipDestination: &addr}, addr},
		{"shipping name already carries it", InvoiceItem{ItemName: "SHIPPING - " + addr, ShipDestination: &addr}, ""},
		{"no destination", InvoiceItem{ItemName: "Tali"}, ""},
		{"saved text wins", InvoiceItem{ItemName: "SHIPPING - " + addr, ShipDestination: &addr, Description: &saved}, saved},
		{"saved empty wins", InvoiceItem{ItemName: "Tali", ShipDestination: &addr, Description: &empty}, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := lineDescription(c.it); got != c.want {
				t.Fatalf("got %q, want %q", got, c.want)
			}
		})
	}
}
