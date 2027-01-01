package invoices

import (
	"encoding/xml"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/shopspring/decimal"

	"github.com/nathangalung/internalgns/apps/api/internal/clients"
	"github.com/nathangalung/internalgns/apps/api/internal/pdfgen"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

// CoretaxHandler renders e-faktur XML, DJP casing kept.
type CoretaxHandler struct {
	repo     *Repo
	clients  *clients.Repo
	settings deps.CoretaxSettings
}

func NewCoretaxHandler(repo *Repo, c *clients.Repo, s deps.CoretaxSettings) *CoretaxHandler {
	return &CoretaxHandler{repo: repo, clients: c, settings: s}
}

// coretaxNoGoodsCode is DJP's catch-all code.
const coretaxNoGoodsCode = "000000"

// DJP imports only Normal, Pengganti made in Coretax.
const coretaxTaxInvoiceNormal = "Normal"

type coretaxGoodService struct {
	XMLName       xml.Name `xml:"GoodService"`
	Opt           string   `xml:"Opt"`
	Code          string   `xml:"Code"`
	Name          string   `xml:"Name"`
	Unit          string   `xml:"Unit"`
	Price         string   `xml:"Price"`
	Qty           string   `xml:"Qty"`
	TotalDiscount string   `xml:"TotalDiscount"`
	TaxBase       string   `xml:"TaxBase"`
	OtherTaxBase  string   `xml:"OtherTaxBase"`
	VATRate       string   `xml:"VATRate"`
	VAT           string   `xml:"VAT"`
	STLGRate      string   `xml:"STLGRate"`
	STLG          string   `xml:"STLG"`
}

type coretaxTaxInvoice struct {
	XMLName         xml.Name             `xml:"TaxInvoice"`
	TaxInvoiceDate  string               `xml:"TaxInvoiceDate"`
	TaxInvoiceOpt   string               `xml:"TaxInvoiceOpt"`
	TrxCode         string               `xml:"TrxCode"`
	AddInfo         string               `xml:"AddInfo"`
	CustomDoc       string               `xml:"CustomDoc"`
	CustomDocPeriod string               `xml:"CustomDocMonthYear"`
	RefDesc         string               `xml:"RefDesc"`
	FacilityStamp   string               `xml:"FacilityStamp"`
	SellerIDTKU     string               `xml:"SellerIDTKU"`
	BuyerTin        string               `xml:"BuyerTin"`
	BuyerDocument   string               `xml:"BuyerDocument"`
	BuyerCountry    string               `xml:"BuyerCountry"`
	BuyerDocumentNo string               `xml:"BuyerDocumentNumber"`
	BuyerName       string               `xml:"BuyerName"`
	BuyerAdress     string               `xml:"BuyerAdress"`
	BuyerEmail      string               `xml:"BuyerEmail"`
	BuyerIDTKU      string               `xml:"BuyerIDTKU"`
	ListOfGoodSrv   []coretaxGoodService `xml:"ListOfGoodService>GoodService"`
}

type coretaxBulk struct {
	XMLName  xml.Name            `xml:"TaxInvoiceBulk"`
	TIN      string              `xml:"TIN"`
	Invoices []coretaxTaxInvoice `xml:"ListOfTaxInvoice>TaxInvoice"`
}

// Export handles GET /invoices/{id}/coretax.xml.
func (h *CoretaxHandler) Export(w http.ResponseWriter, r *http.Request) {
	if h.settings.SellerTIN == "" {
		httperr.Render(w, httperr.ServiceUnavailable("coretax seller TIN not configured"))
		return
	}
	if h.settings.SellerIDTKU == "" {
		httperr.Render(w, httperr.ServiceUnavailable("coretax seller IDTKU not configured"))
		return
	}
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}

	inv, err := h.repo.GetByID(r.Context(), id)
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, "Invoice tidak ditemukan. Muat ulang halaman.") {
		return
	}
	// A void invoice is never filed.
	if inv.Status == StatusCancelled {
		httperr.Render(w, httperr.UnprocessableDetail(
			"Invoice yang dibatalkan tidak dapat diekspor ke Coretax.", nil))
		return
	}
	// No PPN, no faktur pajak.
	if !inv.PPNEnabled {
		httperr.Render(w, httperr.UnprocessableDetail(
			"Invoice tanpa PPN tidak dibuat faktur pajak, jadi tidak diekspor ke Coretax.", nil))
		return
	}

	items, err := h.repo.ListItems(r.Context(), id)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}

	client, err := h.clients.GetByID(r.Context(), inv.CompanyClientID)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}

	if refused := refusedBuyers([]Invoice{inv}, map[int64]clients.Client{inv.CompanyClientID: client}); len(refused) > 0 {
		p := refused.problem()
		httperr.RenderAs(w, p.Status, p)
		return
	}

	bulk := h.buildBulk(inv, items, client)

	body, err := xml.MarshalIndent(bulk, "", "  ")
	if err != nil {
		httperr.Render(w, httperr.Internal("xml marshal failed"))
		return
	}
	if err := h.repo.MarkCoretaxExported(r.Context(), []int64{inv.ID}); err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}

	w.Header().Set("Content-Type", "application/xml; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+pdfgen.SanitizeFilename(inv.InvoiceNo)+`.xml"`)
	_, _ = w.Write([]byte(xml.Header))
	_, _ = w.Write(body)
}

func (h *CoretaxHandler) buildBulk(inv Invoice, items []InvoiceItem, client clients.Client) coretaxBulk {
	return coretaxBulk{
		TIN:      h.settings.SellerTIN,
		Invoices: []coretaxTaxInvoice{coretaxInvoiceFor(h.settings, inv, items, client)},
	}
}

// coretaxInvoiceFor builds a TaxInvoice for both exports.
func coretaxInvoiceFor(settings deps.CoretaxSettings, inv Invoice, items []InvoiceItem, client clients.Client) coretaxTaxInvoice {
	client = invoiceBuyer(inv, client)
	trxCode := "04"
	if inv.TaxTransactionCode != nil && *inv.TaxTransactionCode != "" {
		trxCode = *inv.TaxTransactionCode
	}

	buyerCountry := "IDN"
	if client.CountryCode != "" {
		buyerCountry = client.CountryCode
	}
	buyerTIN := buyerTin(client)
	buyerIDTKU := strings.TrimSpace(pdfgen.StrDeref(validate.StoredTKU(client.CountryCode, client.TkuID)))
	if buyerIDTKU == "" && buyerTIN != "" {
		// DJP: headquarters suffix when no TKU recorded.
		buyerIDTKU = buyerTIN + "000000"
	}
	buyerDoc := "TIN"
	if buyerTIN == "" {
		// A foreign buyer without TIN files Passport.
		buyerDoc = "Passport"
	}

	goods := make([]coretaxGoodService, 0, len(items))
	for _, it := range items {
		// Untaxed shipping is not on the faktur.
		if it.LineType == "shipping" && !inv.ShippingPPN {
			continue
		}
		goods = append(goods, buildGoodService(it))
	}

	return coretaxTaxInvoice{
		TaxInvoiceDate: inv.InvoiceDate.Format("2006-01-02"),
		TaxInvoiceOpt:  coretaxTaxInvoiceNormal,
		TrxCode:        trxCode,
		RefDesc:        inv.InvoiceNo,
		SellerIDTKU:    settings.SellerIDTKU,
		BuyerTin:       buyerTIN,
		BuyerDocument:  buyerDoc,
		BuyerCountry:   buyerCountry,
		BuyerName:      client.Name,
		BuyerAdress:    pdfgen.StrDeref(client.Address),
		BuyerEmail:     pdfgen.StrDeref(client.Email),
		BuyerIDTKU:     buyerIDTKU,
		ListOfGoodSrv:  goods,
	}
}

// Service units kept as recorded.
var coretaxServiceUnits = map[string]bool{
	"UM.0023": true, // Tahun
	"UM.0024": true, // Bulan
	"UM.0025": true, // Minggu
	"UM.0026": true, // Hari
	"UM.0027": true, // Jam
	"UM.0028": true, // Menit
	"UM.0030": true, // Kegiatan
}

// Persen: neither goods nor service.
const coretaxPercentUnit = "UM.0029"

const (
	coretaxGoodsUnitDefault   = "UM.0033" // Lainnya
	coretaxServiceUnitDefault = "UM.0030" // Kegiatan
)

// buildGoodService maps a line, Opt B/J -> A/B.
func buildGoodService(it InvoiceItem) coretaxGoodService {
	opt := "A"
	if it.GoodsOrService != nil && strings.EqualFold(*it.GoodsOrService, "J") {
		opt = "B"
	}
	unit := ""
	if it.UnitCoretaxCode != nil {
		unit = *it.UnitCoretaxCode
	}
	switch {
	case opt == "B" && !coretaxServiceUnits[unit]:
		unit = coretaxServiceUnitDefault
	case opt == "A" && (unit == "" || unit == coretaxPercentUnit || coretaxServiceUnits[unit]):
		// Service units refused on goods.
		unit = coretaxGoodsUnitDefault
	}
	price, discount := lineGrossAndDiscount(it)
	return coretaxGoodService{
		Opt:           opt,
		Code:          coretaxNoGoodsCode,
		Name:          it.ItemName,
		Unit:          unit,
		Price:         price,
		Qty:           normalizeMoney(it.Qty),
		TotalDiscount: discount,
		TaxBase:       normalizeMoney(pdfgen.StrDeref(it.Dpp)),
		OtherTaxBase:  normalizeMoney(pdfgen.StrDeref(it.OtherTaxBase)),
		VATRate:       normalizeMoney(pdfgen.StrDeref(it.PpnRate)),
		VAT:           normalizeMoney(pdfgen.StrDeref(it.PpnAmount)),
		STLGRate:      "0",
		STLG:          "0",
	}
}

// lineGrossAndDiscount files gross so DJP lines balance.
func lineGrossAndDiscount(it InvoiceItem) (string, string) {
	price := normalizeMoney(it.UnitPrice)
	if it.GrossUnitPrice != nil && strings.TrimSpace(*it.GrossUnitPrice) != "" {
		price = normalizeMoney(*it.GrossUnitPrice)
	}
	// normalizeMoney always yields a valid decimal.
	gross := decimal.RequireFromString(price).Mul(decimal.RequireFromString(normalizeMoney(it.Qty)))
	disc := gross.Round(2).Sub(decimal.RequireFromString(normalizeMoney(pdfgen.StrDeref(it.Dpp))))
	if !disc.IsPositive() {
		return price, "0"
	}
	return price, disc.String()
}

// ErrBuyerIdentity marks a rejected buyer.
var ErrBuyerIdentity = errors.New("coretax buyer identity invalid")

// isIndonesianBuyer reads blank as IDN.
func isIndonesianBuyer(c clients.Client) bool {
	return validate.Indonesian(c.CountryCode)
}

// buyerTin sends Indonesian NPWP as bare digits.
func buyerTin(c clients.Client) string {
	raw := strings.TrimSpace(pdfgen.StrDeref(c.NPWP))
	if digits, ok := validate.NPWP(raw); ok {
		return digits
	}
	return raw
}

// validateBuyerIdentity refuses an Indonesian buyer without NPWP.
func validateBuyerIdentity(c clients.Client) error {
	if _, ok := validate.NPWP(strings.TrimSpace(pdfgen.StrDeref(c.NPWP))); ok {
		return nil
	}
	if isIndonesianBuyer(c) {
		return fmt.Errorf("client %d: %w", c.ID, ErrBuyerIdentity)
	}
	return nil
}

// invoiceBuyer takes name, NPWP, address from invoice.
func invoiceBuyer(inv Invoice, c clients.Client) clients.Client {
	c.Name = inv.CompanyName
	c.NPWP = inv.CompanyNpwp
	c.Address = inv.CompanyAddress
	return c
}

// tkuMismatch flags a refused TKU.
func tkuMismatch(c clients.Client) bool {
	if isIndonesianBuyer(c) {
		return validate.ClientTKU(c.CountryCode, c.NPWP, c.TkuID) != ""
	}
	tin, ok := validate.NPWP(strings.TrimSpace(pdfgen.StrDeref(c.NPWP)))
	tku := strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, pdfgen.StrDeref(c.TkuID))
	return ok && tku != "" && !strings.HasPrefix(tku, tin)
}

// RefusalReason says why it failed
type RefusalReason string

const (
	ReasonNpwpMissing RefusalReason = "npwp_missing"
	ReasonTkuInvalid  RefusalReason = "tku_invalid"
	ReasonTkuMismatch RefusalReason = "tku_mismatch"
	ReasonPaid        RefusalReason = "paid"
)

// CoretaxRefusal is a refused invoice
type CoretaxRefusal struct {
	InvoiceID   int64         `json:"invoiceId"`
	QuotationID int64         `json:"quotationId"`
	InvoiceNo   string        `json:"invoiceNo"`
	ClientID    int64         `json:"clientId"`
	ClientName  string        `json:"clientName"`
	Reason      RefusalReason `json:"reason"`
}

// CoretaxRefusalProblem is the refusal body
type CoretaxRefusalProblem struct {
	httperr.Error
	Refused []CoretaxRefusal `json:"refused"`
}

// CoretaxRefusedCode tags the refusal
const CoretaxRefusedCode = "coretax_refused"

// buyerRefusal lists refused invoices
type buyerRefusal []CoretaxRefusal

// numbers lists a reason's invoices
func (b buyerRefusal) numbers(reason RefusalReason) []string {
	var out []string
	for _, r := range b {
		if r.Reason == reason {
			out = append(out, r.InvoiceNo)
		}
	}
	return out
}

// message words the refusal
func (b buyerRefusal) message() string {
	var parts []string
	if nos := b.numbers(ReasonNpwpMissing); len(nos) > 0 {
		parts = append(parts, "Ekspor Coretax butuh NPWP 16 digit untuk pembeli Indonesia. "+
			"Lengkapi NPWP klien, lalu batalkan dan terbitkan ulang invoice berikut: "+strings.Join(nos, ", ")+".")
	}
	if nos := b.numbers(ReasonTkuInvalid); len(nos) > 0 {
		parts = append(parts, "Perbaiki Nomor TKU di data klien, lalu ekspor lagi. Invoice yang ditolak: "+strings.Join(nos, ", ")+".")
	}
	if nos := b.numbers(ReasonTkuMismatch); len(nos) > 0 {
		parts = append(parts, "NPWP klien berubah setelah invoice terbit, jadi Nomor TKU klien tidak cocok dengan NPWP di invoice. "+
			"Batalkan lalu terbitkan Pengganti untuk invoice berikut: "+strings.Join(nos, ", ")+".")
	}
	if nos := b.numbers(ReasonPaid); len(nos) > 0 {
		parts = append(parts, "Invoice lunas berikut tidak menyimpan NPWP pembeli yang cocok untuk Coretax dan tidak dapat diubah lagi: "+
			strings.Join(nos, ", ")+". Pilih periode ekspor yang tidak memuatnya.")
	}
	return strings.Join(parts, " ")
}

// problem builds the 422 body
func (b buyerRefusal) problem() CoretaxRefusalProblem {
	e := httperr.UnprocessableDetail(b.message(), nil)
	e.Code = CoretaxRefusedCode
	return CoretaxRefusalProblem{Error: e, Refused: b}
}

// normalizeMoney renders decimals without scientific notation.
func normalizeMoney(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return "0"
	}
	d, err := decimal.NewFromString(s)
	if err != nil {
		return "0"
	}
	return d.String()
}
