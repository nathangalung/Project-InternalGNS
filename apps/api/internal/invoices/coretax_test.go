package invoices

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/quick"
	"time"

	"github.com/nathangalung/internalgns/apps/api/internal/clients"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
)

func TestCoretaxExport_RequiresSellerConfig(t *testing.T) {
	t.Parallel()
	t.Run("xml export rejects a missing seller IDTKU", func(t *testing.T) {
		t.Parallel()
		h := &CoretaxHandler{settings: deps.CoretaxSettings{SellerTIN: "x"}}
		rec := httptest.NewRecorder()
		h.Export(rec, httptest.NewRequest(http.MethodGet, "/invoices/1/coretax.xml", nil))
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("want 503, got %d", rec.Code)
		}
	})
	t.Run("xlsx export rejects a missing seller config", func(t *testing.T) {
		t.Parallel()
		h := &CoretaxHandler{settings: deps.CoretaxSettings{}}
		rec := httptest.NewRecorder()
		h.ExportBulkXLSX(rec, httptest.NewRequest(http.MethodGet, "/invoices/coretax.xlsx", nil))
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("want 503, got %d", rec.Code)
		}
	})
}

func TestBuildGoodService_DBToCoretaxOptRemap(t *testing.T) {
	t.Parallel()
	code := "ITM-1"
	dpp := "100000.00"
	unitCoretax := "UM.0021"
	t.Run("goods B maps to Opt A", func(t *testing.T) {
		t.Parallel()
		g := "B"
		gs := buildGoodService(InvoiceItem{
			ItemCode:        &code,
			ItemName:        "Marine valve",
			Qty:             "2",
			UnitPrice:       "50000",
			Dpp:             &dpp,
			GoodsOrService:  &g,
			UnitCoretaxCode: &unitCoretax,
		})
		if gs.Opt != "A" {
			t.Fatalf("want Opt A for DB=B, got %q", gs.Opt)
		}
		if gs.Unit != "UM.0021" {
			t.Fatalf("want unit UM.0021, got %q", gs.Unit)
		}
	})
	t.Run("service J maps to Opt B", func(t *testing.T) {
		t.Parallel()
		g := "J"
		gs := buildGoodService(InvoiceItem{
			ItemName:       "Shipping",
			Qty:            "1",
			UnitPrice:      "75000",
			GoodsOrService: &g,
		})
		if gs.Opt != "B" {
			t.Fatalf("want Opt B for DB=J, got %q", gs.Opt)
		}
		if gs.Unit != "UM.0030" {
			t.Fatalf("want service fallback UM.0030, got %q", gs.Unit)
		}
	})
	t.Run("nil goods_or_service defaults to Opt A", func(t *testing.T) {
		t.Parallel()
		gs := buildGoodService(InvoiceItem{ItemName: "x", Qty: "1", UnitPrice: "1"})
		if gs.Opt != "A" {
			t.Fatalf("want default Opt A, got %q", gs.Opt)
		}
	})
}

// No goods unit on a service line.
func TestBuildGoodService_UnitByLineType(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name string
		gs   string
		unit *string
		want string
	}{
		{"service with Unit files Kegiatan", "J", new("UM.0018"), "UM.0030"},
		{"service with Set files Kegiatan", "J", new("UM.0019"), "UM.0030"},
		{"service with Piece files Kegiatan", "J", new("UM.0021"), "UM.0030"},
		{"service without unit files Kegiatan", "J", nil, "UM.0030"},
		{"service with blank unit files Kegiatan", "J", new(""), "UM.0030"},
		{"service keeps a time unit", "J", new("UM.0026"), "UM.0026"},
		{"service keeps Kegiatan", "J", new("UM.0030"), "UM.0030"},
		{"service with other unit files activity", "J", new("UM.0033"), "UM.0030"},
		{"goods keeps Unit", "B", new("UM.0018"), "UM.0018"},
		{"goods without unit files other", "B", nil, "UM.0033"},
		{"goods with percent files other", "B", new("UM.0029"), "UM.0033"},
		{"goods with a time unit files other", "B", new("UM.0026"), "UM.0033"},
		{"goods with activity files other", "B", new("UM.0030"), "UM.0033"},
		{"goods keeps Meter", "B", new("UM.0013"), "UM.0013"},
		{"service with percent files activity", "J", new("UM.0029"), "UM.0030"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			gs := buildGoodService(InvoiceItem{
				ItemName:        "x",
				Qty:             "1",
				UnitPrice:       "1",
				GoodsOrService:  &tt.gs,
				UnitCoretaxCode: tt.unit,
			})
			if gs.Unit != tt.want {
				t.Fatalf("want unit %s, got %q", tt.want, gs.Unit)
			}
		})
	}
}

func TestBuildBulk_BuyerIDTKUFallback(t *testing.T) {
	t.Parallel()
	npwp := "0123456789012345"
	addr := "Jl. Kelapa 1"
	email := "buyer@example.com"
	h := &CoretaxHandler{settings: deps.CoretaxSettings{SellerTIN: "9999999999999999", SellerIDTKU: "9999999999999999000000"}}
	inv := Invoice{
		InvoiceNo:      "INV/2026/0001",
		InvoiceDate:    time.Date(2026, 5, 13, 0, 0, 0, 0, time.UTC),
		CompanyName:    "PT Buyer",
		CompanyNpwp:    &npwp,
		CompanyAddress: &addr,
	}
	// Email and country stay the client's.
	client := clients.Client{
		Name:        "PT Buyer Baru",
		Email:       &email,
		CountryCode: "IDN",
	}
	bulk := h.buildBulk(inv, nil, client)
	if len(bulk.Invoices) != 1 {
		t.Fatalf("want 1 invoice, got %d", len(bulk.Invoices))
	}
	tx := bulk.Invoices[0]
	if tx.BuyerIDTKU != npwp+"000000" {
		t.Fatalf("want BuyerIDTKU fallback %q, got %q", npwp+"000000", tx.BuyerIDTKU)
	}
	typed := "0123.4567.8901.2345-000001"
	client.TkuID = &typed
	if got := h.buildBulk(inv, nil, client).Invoices[0].BuyerIDTKU; got != npwp+"000001" {
		t.Fatalf("want BuyerIDTKU digits only, got %q", got)
	}
	if tx.BuyerDocument != "TIN" {
		t.Fatalf("want BuyerDocument TIN, got %q", tx.BuyerDocument)
	}
	if tx.TrxCode != "04" {
		t.Fatalf("want default TrxCode 04, got %q", tx.TrxCode)
	}
	if tx.TaxInvoiceOpt != "Normal" {
		t.Fatalf("want default TaxInvoiceOpt Normal, got %q", tx.TaxInvoiceOpt)
	}
	if tx.TaxInvoiceDate != "2026-05-13" {
		t.Fatalf("want date 2026-05-13, got %q", tx.TaxInvoiceDate)
	}
	if !strings.HasPrefix(tx.BuyerAdress, "Jl. Kelapa") {
		t.Fatalf("BuyerAdress not propagated: %q", tx.BuyerAdress)
	}
	if tx.BuyerName != "PT Buyer" || tx.BuyerEmail != email {
		t.Fatalf("want invoiced name and client email, got %q, %q", tx.BuyerName, tx.BuyerEmail)
	}
}

func TestBuildBulk_BuyerWithoutNPWPUsesPassport(t *testing.T) {
	t.Parallel()
	h := &CoretaxHandler{settings: deps.CoretaxSettings{SellerTIN: "x"}}
	inv := Invoice{InvoiceDate: time.Now()}
	client := clients.Client{Name: "Foreign Buyer", CountryCode: "SGP"}
	bulk := h.buildBulk(inv, nil, client)
	tx := bulk.Invoices[0]
	if tx.BuyerDocument != "Passport" {
		t.Fatalf("want Passport for no-NPWP buyer, got %q", tx.BuyerDocument)
	}
	if tx.BuyerCountry != "SGP" {
		t.Fatalf("want country SGP, got %q", tx.BuyerCountry)
	}
}

func TestNormalizeMoney_StripsScientific(t *testing.T) {
	t.Parallel()
	cases := []struct{ in, want string }{
		{"", "0"},
		{"1e6", "1000000"},
		{"1.5e3", "1500"},
		{"100000.00", "100000"},
		{"invalid", "0"},
	}
	for _, c := range cases {
		got := normalizeMoney(c.in)
		if got != c.want {
			t.Errorf("normalizeMoney(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

// Every DJP unit files a unit Coretax accepts.
func TestProperty_FiledUnitFitsLineType(t *testing.T) {
	t.Parallel()
	service := map[string]bool{
		"UM.0023": true, "UM.0024": true, "UM.0025": true, "UM.0026": true,
		"UM.0027": true, "UM.0028": true, "UM.0030": true,
	}
	check := func(n uint8, isService bool) bool {
		unit := ""
		if n%36 != 0 {
			unit = fmt.Sprintf("UM.%04d", n%36)
		}
		gs := "B"
		if isService {
			gs = "J"
		}
		got := buildGoodService(InvoiceItem{
			ItemName: "x", Qty: "1", UnitPrice: "1", GoodsOrService: &gs, UnitCoretaxCode: &unit,
		}).Unit
		if isService {
			return service[got] && (got == unit || !service[unit])
		}
		refused := unit == "" || unit == "UM.0029" || service[unit]
		return !service[got] && got != "UM.0029" && got != "" && (refused || got == unit)
	}
	if err := quick.Check(check, &quick.Config{MaxCount: 500}); err != nil {
		t.Fatal(err)
	}
}
