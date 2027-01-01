package quotations

import (
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/nathangalung/internalgns/apps/api/internal/pdfgen"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

// productLine builds a priced, linked product line.
func productLine(n int16, name, qty, price, total string) QuotationItem {
	return QuotationItem{
		LineNumber:    n,
		ItemType:      "product",
		RequestedName: name,
		Qty:           qty,
		UnitID:        new(int16(19)),
		SellingPrice:  price,
		TotalSelling:  total,
		IsAvailable:   true,
		OfferedItemID: new(int64(1)),
	}
}

// shippingLine mirrors fn_create_quotation's shipping.
func shippingLine(n int16, cost string) QuotationItem {
	return QuotationItem{
		LineNumber:    n,
		ItemType:      "shipping",
		RequestedName: "SHIPPING — Tanjung Priok",
		Qty:           "1.00",
		UnitID:        new(int16(18)),
		SellingPrice:  cost,
		TotalSelling:  cost,
		IsAvailable:   true,
	}
}

// header mirrors stored quotation columns.
func header(productTotal, total, totalDiscount, subtotal, dpp, ppn, grand string) Quotation {
	return Quotation{
		QuotationNo:       "Q-26090193/GNS/IX/2026",
		CompanyClientName: "PT. Pelita Global",
		DiscountPct:       "10.00",
		ProductTotal:      productTotal,
		Total:             total,
		TotalDiscount:     totalDiscount,
		Subtotal:          subtotal,
		OtherTaxBase:      dpp,
		PpnAmount:         ppn,
		GrandTotal:        grand,
		PPNEnabled:        true,
		ShippingPPN:       true,
		CreatedAt:         time.Date(2026, 9, 23, 3, 0, 0, 0, time.UTC),
	}
}

var qUnits = map[int16]string{19: "SET", 18: "UNIT"}

// exportNow dates a draft's PDF.
var exportNow = time.Date(2026, 10, 4, 3, 0, 0, 0, time.UTC)

// Printed totals come from the stored header.
func TestBuildPDFDocument_TotalsFromStoredHeader(t *testing.T) {
	// subtotal 1.951,15, dpp 1.788,55, ppn 214,63.
	d := QuotationDetail{
		Quotation: header("2001.00", "2151.25", "200.10", "1951.15", "1788.55", "214.63", "2165.78"),
		Items: []QuotationItem{
			productLine(1, "PUNCHING TOOL SET", "2.00", "1000.50", "2001.00"),
			shippingLine(2, "150.25"),
		},
	}

	got := buildPDFDocument(d, qUnits, "", "", "Director", exportNow)

	checks := []struct {
		field, got, want string
	}{
		{"Total", got.Total, "Rp2.151,25"},
		{"Subtotal", got.Subtotal, "Rp1.951,15"},
		{"DPP", got.OtherTaxBase, "Rp1.788,55"},
		{"PPN", got.PPN, "Rp214,63"},
		{"GrandTotal", got.GrandTotal, "Rp2.165,78"},
	}
	for _, c := range checks {
		if c.got != c.want {
			t.Errorf("%s = %q, want %q", c.field, c.got, c.want)
		}
	}
	if want := []pdfgen.DiscountRow{{Pct: "10", Amount: "Rp200,10"}}; !reflect.DeepEqual(got.Discounts, want) {
		t.Errorf("Discounts = %v, want %v", got.Discounts, want)
	}
	if len(got.Items) != 2 {
		t.Fatalf("items = %d, want 2", len(got.Items))
	}
	if !got.Items[1].HasOffer {
		t.Error("the shipping line must print its amount, not No Offer")
	}
	if got.Items[1].Amount != "Rp150,25" {
		t.Errorf("shipping amount = %q, want Rp150,25", got.Items[1].Amount)
	}
}

// Uncharged shipping prints no row.
func TestBuildPDFDocument_Cost0Shipping(t *testing.T) {
	for _, cost := range []string{"0.00", "0"} {
		t.Run(cost, func(t *testing.T) {
			days3 := 3
			ship := shippingLine(2, cost)
			ship.ShippingDays = &days3
			d := QuotationDetail{
				Quotation: header("1000.00", "1000.00", "0.00", "1000.00", "916.67", "110.00", "1110.00"),
				Items:     []QuotationItem{productLine(1, "ITEM", "1.00", "1000.00", "1000.00"), ship},
			}

			got := buildPDFDocument(d, qUnits, "", "", "Director", exportNow)

			if got.Total != "Rp1.000" {
				t.Errorf("Total = %q, want Rp1.000 with no shipping charge", got.Total)
			}
			if len(got.Items) != 1 {
				t.Fatalf("items = %d, want 1 (the Rp0 shipping line is not printed)", len(got.Items))
			}
			if got.DeliveryTime != "3 days" {
				t.Errorf("DeliveryTime = %q, want 3 days", got.DeliveryTime)
			}
		})
	}
}

// Unpriced lines print No Offer.
func TestBuildPDFDocument_NoOfferIsUnpriced(t *testing.T) {
	// Unpriced lines add nothing to product_total.
	linkedUnpriced := productLine(2, "FIRE HOSE COUPLING", "1.00", "0.00", "0.00")
	pricedUnlinked := productLine(3, "KABEL NYM 3x2.5", "1.00", "500.00", "500.00")
	pricedUnlinked.OfferedItemID = nil
	// Tidak Ditawarkan never prints a price.
	notOffered := productLine(4, "TALI TAMBANG", "1.00", "700.00", "0.00")
	notOffered.IsAvailable = false

	d := QuotationDetail{
		Quotation: header("1500.00", "1500.00", "0.00", "1500.00", "1375.00", "165.00", "1665.00"),
		Items: []QuotationItem{
			productLine(1, "PUNCHING TOOL SET", "1.00", "1000.00", "1000.00"),
			linkedUnpriced,
			pricedUnlinked,
			notOffered,
		},
	}

	got := buildPDFDocument(d, qUnits, "", "", "Director", exportNow)

	cases := []struct {
		line     int
		hasOffer bool
	}{{0, true}, {1, false}, {2, true}, {3, false}}
	for _, c := range cases {
		if got.Items[c.line].HasOffer != c.hasOffer {
			t.Errorf("line %d: HasOffer = %v, want %v", c.line+1, got.Items[c.line].HasOffer, c.hasOffer)
		}
	}
	if got.Total != "Rp1.500" {
		t.Errorf("Total = %q, want Rp1.500", got.Total)
	}
	if len(got.Discounts) != 0 {
		t.Errorf("Discounts = %v with no discount", got.Discounts)
	}
}

// Offer column names the supplied item.
func TestBuildPDFDocument_OfferShowsOfferedItem(t *testing.T) {
	offered := productLine(1, "LAMPU LED 12W", "1.00", "1000.00", "1000.00")
	offered.RequestedImpa = new("790268")
	offered.OfferedName = new("LAMP LED 12W (100W) 220V E-27, COOL WHITE")
	offered.OfferedImpa = new("790269")

	fallback := productLine(2, "KABEL NYM 3x2.5", "1.00", "500.00", "500.00")

	d := QuotationDetail{
		Quotation: header("1500.00", "1500.00", "0.00", "1500.00", "1375.00", "165.00", "1665.00"),
		Items:     []QuotationItem{offered, fallback},
	}

	got := buildPDFDocument(d, qUnits, "", "", "Director", exportNow)

	wantOffer := `790269~- LAMP LED 12W (100W) 220V E-27, COOL WHITE`
	if got.Items[0].Offer != wantOffer {
		t.Errorf("Offer = %q, want %q", got.Items[0].Offer, wantOffer)
	}
	if got.Items[0].RequestCode != "790268" || got.Items[0].Request != "LAMPU LED 12W" {
		t.Errorf("Request = %q %q, want the code and the client request text apart",
			got.Items[0].RequestCode, got.Items[0].Request)
	}
	if got.Items[1].RequestCode != "" {
		t.Errorf("RequestCode = %q, want none for a request without a code", got.Items[1].RequestCode)
	}
	if got.Items[1].Offer != "KABEL NYM 3x2.5" {
		t.Errorf("Offer = %q, want the request text as fallback", got.Items[1].Offer)
	}
}

// Footer terms follow stored data.
func TestBuildPDFDocument_FooterTerms(t *testing.T) {
	withDays := func(days *int) QuotationItem {
		s := shippingLine(2, "100.00")
		s.ShippingDays = days
		return s
	}
	day1, days3 := 1, 3
	product := productLine(1, "ITEM", "1.00", "1000.00", "1000.00")

	cases := []struct {
		name         string
		vessel       *string
		payment      *string
		validity     *int
		items        []QuotationItem
		wantPlace    string
		wantTime     string
		wantPayment  string
		wantValidity string
	}{
		{
			name:   "every term set",
			vessel: new("MV Global Star & Co"), payment: new("30 hari"), validity: &days3,
			items:     []QuotationItem{product, withDays(&days3)},
			wantPlace: `MV~Global~Star~\&~Co`, wantTime: "3 days", wantPayment: "30 hari", wantValidity: "3 days",
		},
		{
			name:     "a count of 1 day is singular",
			validity: &day1,
			items:    []QuotationItem{product, withDays(&day1)},
			wantTime: "1 day", wantValidity: "1 day",
		},
		{
			name:  "shipping line without days",
			items: []QuotationItem{product, withDays(nil)},
		},
		{
			name:  "no shipping line",
			items: []QuotationItem{product},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := header("1000.00", "1100.00", "0.00", "1100.00", "1008.33", "121.00", "1221.00")
			h.VesselName, h.PaymentTerms, h.ValidityDays = tc.vessel, tc.payment, tc.validity
			got := buildPDFDocument(QuotationDetail{Quotation: h, Items: tc.items}, qUnits, "", "", "Director", exportNow)

			checks := []struct{ field, got, want string }{
				{"DeliveryPlace", got.DeliveryPlace, tc.wantPlace},
				{"DeliveryTime", got.DeliveryTime, tc.wantTime},
				{"Payment", got.Payment, tc.wantPayment},
				{"Validity", got.Validity, tc.wantValidity},
			}
			for _, c := range checks {
				if c.got != c.want {
					t.Errorf("%s = %q, want %q", c.field, c.got, c.want)
				}
			}
		})
	}
}

// Delivery place is the shipping address.
func TestBuildPDFDocument_DeliveryPlace(t *testing.T) {
	withDest := func(dest *string) []QuotationItem {
		line := shippingLine(2, "0.00")
		line.ShipDestination = dest
		return []QuotationItem{productLine(1, "ROPE", "1.00", "10.00", "10.00"), line}
	}
	cases := []struct {
		name   string
		vessel *string
		items  []QuotationItem
		want   string
	}{
		{"destination wins over vessel", new("MV CONTOH"), withDest(new("Franco Surabaya")), "Franco~Surabaya"},
		{"destination without vessel", nil, withDest(new("Cilegon Port")), "Cilegon~Port"},
		{"blank destination falls back", new("MV CONTOH"), withDest(new("   ")), "MV~CONTOH"},
		{"no destination falls back", new("MV CONTOH"), withDest(nil), "MV~CONTOH"},
		{"no shipping line falls back", new("MV CONTOH"), nil, "MV~CONTOH"},
		{"neither prints nothing", nil, nil, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := header("10.00", "10.00", "0.00", "10.00", "9.17", "1.10", "11.10")
			h.VesselName = tc.vessel
			got := buildPDFDocument(QuotationDetail{Quotation: h, Items: tc.items}, qUnits, "", "", "Director", exportNow)
			if got.DeliveryPlace != tc.want {
				t.Errorf("DeliveryPlace = %q, want %q", got.DeliveryPlace, tc.want)
			}
		})
	}
}

// Long party text gets break points.
func TestBuildPDFDocument_PartyBreaksLongTokens(t *testing.T) {
	long := "PT.GlobalMaritimeServicesIndonesia & Co"
	cases := []struct{ name, client, want string }{
		{"short name is escaped", "PT Maju & Co", `PT Maju \& Co`},
		{"long token gets break points", long, pdfgen.LatexBreakable(long)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := header("1000.00", "1100.00", "0.00", "1100.00", "1008.33", "121.00", "1221.00")
			h.CompanyClientName = tc.client
			h.ClientRefNo = &tc.client
			got := buildPDFDocument(QuotationDetail{Quotation: h}, qUnits, "", "", "Director", exportNow)
			if got.CompanyName != tc.want {
				t.Errorf("CompanyName = %q, want %q", got.CompanyName, tc.want)
			}
			if got.ClientRefNo != tc.want {
				t.Errorf("ClientRefNo = %q, want %q", got.ClientRefNo, tc.want)
			}
		})
	}
}

// The PDF is dated at sending.
func TestBuildPDFDocument_DatedAtLastSend(t *testing.T) {
	created := time.Date(2026, 9, 1, 2, 0, 0, 0, time.UTC)
	now := time.Date(2026, 10, 3, 18, 30, 0, 0, time.UTC) // 4 Oct in WIB
	draft, sentStatus, revision := StatusDraft, StatusSent, StatusRevision
	sent := func(at time.Time) StatusHistoryEntry {
		return StatusHistoryEntry{FromStatus: &draft, ToStatus: StatusSent, ChangedAt: at}
	}
	cases := []struct {
		name    string
		status  Status
		history []StatusHistoryEntry
		want    string
	}{
		{"draft prints today in WIB", StatusDraft, nil, "Jakarta, 4 October 2026"},
		{"sent prints the send date", StatusSent,
			[]StatusHistoryEntry{sent(time.Date(2026, 9, 20, 3, 0, 0, 0, time.UTC))},
			"Jakarta, 20 September 2026"},
		{"the newest send in WIB wins", StatusAccepted, []StatusHistoryEntry{
			sent(time.Date(2026, 9, 20, 17, 30, 0, 0, time.UTC)),
			{ToStatus: StatusAccepted, ChangedAt: time.Date(2026, 9, 25, 3, 0, 0, 0, time.UTC)},
			sent(time.Date(2026, 9, 10, 3, 0, 0, 0, time.UTC)),
		}, "Jakarta, 21 September 2026"},
		{"legacy row without a send keeps its creation date", StatusAccepted, nil,
			"Jakarta, 1 September 2026"},
		{"a client change on the draft is no send", StatusSent, []StatusHistoryEntry{
			sent(time.Date(2026, 9, 20, 3, 0, 0, 0, time.UTC)),
			{FromStatus: &draft, ToStatus: StatusDraft, ChangedAt: time.Date(2026, 9, 27, 3, 0, 0, 0, time.UTC)},
		}, "Jakarta, 20 September 2026"},
		{"a cancelled revision's return is no send", StatusSent, []StatusHistoryEntry{
			sent(time.Date(2026, 9, 20, 3, 0, 0, 0, time.UTC)),
			{FromStatus: &sentStatus, ToStatus: StatusRevision, ChangedAt: time.Date(2026, 9, 26, 3, 0, 0, 0, time.UTC)},
			{FromStatus: &revision, ToStatus: StatusSent, ChangedAt: time.Date(2026, 9, 28, 3, 0, 0, 0, time.UTC)},
		}, "Jakarta, 20 September 2026"},
		{"imported row ignores its creation log", StatusAccepted, []StatusHistoryEntry{
			{ToStatus: StatusSent, ChangedAt: time.Date(2026, 9, 24, 3, 0, 0, 0, time.UTC)},
			{FromStatus: &sentStatus, ToStatus: StatusAccepted,
				ChangedAt: time.Date(2026, 9, 24, 3, 0, 1, 0, time.UTC)},
		}, "Jakarta, 1 September 2026"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := header("1000.00", "1100.00", "0.00", "1100.00", "1008.33", "121.00", "1221.00")
			h.Status, h.CreatedAt = tc.status, created
			d := QuotationDetail{Quotation: h, History: tc.history}
			if got := buildPDFDocument(d, qUnits, "", "", "Director", now).DateLine; got != tc.want {
				t.Errorf("DateLine = %q, want %q", got, tc.want)
			}
		})
	}
}

// No status changes what prints.
func TestBuildPDFDocument_SameForEveryStatus(t *testing.T) {
	printed := func(s Status) pdfDocument {
		d := QuotationDetail{Quotation: header("0", "0", "0", "0", "0", "0", "0")}
		d.Status = s
		out := buildPDFDocument(d, qUnits, "", "", "Director", exportNow)
		// A draft is dated today.
		out.DateLine = ""
		return out
	}
	want := printed(StatusSent)
	for _, s := range []Status{StatusDraft, StatusRevision, StatusAccepted, StatusRejected, StatusCancelled} {
		t.Run(string(s), func(t *testing.T) {
			if got := printed(s); !reflect.DeepEqual(got, want) {
				t.Errorf("%s prints %+v, want %+v", s, got, want)
			}
		})
	}
}

// Untaxed shipping says so on its row.
func TestBuildPDFDocument_UntaxedShipping(t *testing.T) {
	for _, tc := range []struct {
		name      string
		ppn, ship bool
		marked    bool
	}{
		{"taxed shipping", true, true, false},
		{"untaxed shipping", true, false, true},
		{"no PPN at all", false, false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			q := header("1000.00", "1150.00", "0.00", "1150.00", "916.67", "110.00", "1260.00")
			q.PPNEnabled, q.ShippingPPN = tc.ppn, tc.ship
			d := QuotationDetail{
				Quotation: q,
				Items:     []QuotationItem{productLine(1, "ITEM", "1.00", "1000.00", "1000.00"), shippingLine(2, "150.00")},
			}
			got := buildPDFDocument(d, qUnits, "", "", "Director", exportNow)
			if strings.HasSuffix(got.Items[0].Offer, pdfgen.UntaxedShipping) {
				t.Errorf("product offer %q is marked", got.Items[0].Offer)
			}
			if marked := strings.HasSuffix(got.Items[1].Offer, pdfgen.UntaxedShipping); marked != tc.marked {
				t.Errorf("shipping offer %q marked = %v, want %v", got.Items[1].Offer, marked, tc.marked)
			}
		})
	}
}

// A row per discount step.
func TestBuildPDFDocument_DiscountStepRows(t *testing.T) {
	q := header("2001.00", "2151.25", "245.17", "1906.08", "1747.24", "209.67", "2115.75")
	q.DiscountPct = "0.00"
	q.DiscountSteps = []validate.DiscountStep{
		{Kind: "pct", Value: "5.00", Amount: "100.05"},
		{Kind: "nominal", Value: "100.10", Amount: "100.10"},
		{Kind: "pct", Value: "2.50", Amount: "45.02"},
	}
	d := QuotationDetail{Quotation: q, Items: []QuotationItem{
		productLine(1, "PUNCHING TOOL SET", "2.00", "1000.50", "2001.00"),
	}}
	got := buildPDFDocument(d, qUnits, "", "", "Director", exportNow)
	want := []pdfgen.DiscountRow{{Pct: "5", Amount: "Rp100,05"}, {Amount: "Rp100,10"}, {Pct: "2,5", Amount: "Rp45,02"}}
	if !reflect.DeepEqual(got.Discounts, want) {
		t.Errorf("Discounts = %v, want %v", got.Discounts, want)
	}
}
