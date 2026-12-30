package purchases

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

func TestBuildPDF(t *testing.T) {
	code, unit, vendor, empty, number := "190105", "PCS", "PT Contoh", "", "PO/1"
	// Past midnight in WIB.
	now := time.Date(2026, 12, 30, 18, 0, 0, 0, time.UTC)
	got := buildPDF(PoCoverage{
		PoNumber: &number, PoDate: "2026-12-05", ClientName: "PT Klien",
		Rows: []MonitorRow{
			{LineNumber: 1, ItemName: "Lampu", ItemCode: &code, Qty: "2", UnitCode: &unit, VendorName: &vendor, StatusLabel: "Dikirim"},
			{LineNumber: 2, ItemName: "Tali", Qty: "1", VendorName: &empty, StatusLabel: "Dari Stok"},
			{LineNumber: 3, ItemName: "Cat", Qty: "1", StatusLabel: "Belum Dipesan"},
		},
	}, now)
	assert.Equal(t, "PO/1", got.PONo)
	assert.Equal(t, "05/12/2026", got.PODate)
	assert.Equal(t, "31/12/2026", got.PrintDate)
	for i, want := range [][2]string{{"PT Contoh", "Dikirim"}, {"-", "Dari Stok"}, {"-", "Belum Dipesan"}} {
		assert.Equal(t, want, [2]string{got.Items[i].Vendor, got.Items[i].Status})
	}

	assert.Equal(t, noPoNumber, buildPDF(PoCoverage{}, now).PONo)
	assert.Equal(t, "bukan tanggal", idDate("bukan tanggal"))
}
