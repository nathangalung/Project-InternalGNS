package purchaseorders

import (
	"reflect"
	"testing"
)

// Labels number lines as the delivery note does.
func TestLabelRows(t *testing.T) {
	pcs, addr := "PCS", "Gudang"
	items := []PurchaseOrderItem{
		withCode(dnLine("Lampu", "2.50", &pcs, nil), "790269"),
		shippingTo(&addr),
		dnLine("Tali", "10.00", nil, nil),
	}
	want := [][]string{
		{"1", "790269 - Lampu", "2.5", "PCS", "PO-7"},
		{"2", "Tali", "10", "", "PO-7"},
	}
	if got := labelRows(items, "PO-7"); !reflect.DeepEqual(got, want) {
		t.Errorf("labelRows = %v, want %v", got, want)
	}
	notes := deliveryNoteItems(items, "")
	for i, n := range notes {
		if want[i][0] != string(rune('0'+n.No)) {
			t.Errorf("row %d is %s here, %d on the note", i, want[i][0], n.No)
		}
	}
}
