package purchaseorders

import (
	"strconv"
	"strings"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

// Master data gating PO work, server side.

// ClientCompleteness is the client gate.
type ClientCompleteness struct {
	ID           int64   `db:"id"`
	Name         string  `db:"name"`
	Number       *string `db:"number"`
	Npwp         *string `db:"npwp"`
	CountryCode  string  `db:"country_code"`
	Address      *string `db:"address"`
	ContactName  *string `db:"contact_name"`
	ContactEmail *string `db:"contact_email"`
	ContactPhone *string `db:"contact_phone"`
	// The PO's contact was deactivated.
	ContactInactive bool `db:"contact_inactive"`
}

// gateRow reads the PO number with client.
type gateRow struct {
	ClientCompleteness
	PoNumber *string `db:"po_number"`
}

// VendorCompleteness is a line's vendor.
type VendorCompleteness struct {
	ID       int64   `db:"id"`
	Name     string  `db:"name"`
	StoreURL *string `db:"store_url"`
	Phone    *string `db:"phone"`
	Email    *string `db:"email"`
	Location *string `db:"location"`
}

// LineCompleteness is a PO line.
type LineCompleteness struct {
	ID              int64   `db:"id"`
	ItemType        string  `db:"item_type"`
	ItemName        *string `db:"item_name"`
	Qty             string  `db:"qty"`
	SellingPrice    string  `db:"selling_price"`
	CostPrice       *string `db:"cost_price"`
	VendorProductID *int64  `db:"vendor_product_id"`
	ShipDestination *string `db:"ship_destination"`
}

// CompletenessGap is one missing field.
type CompletenessGap struct {
	Code  GapCode `json:"code"`
	Label string  `json:"label"`
}

// CompletenessIssue is one record's gaps.
type CompletenessIssue struct {
	Kind IssueKind `json:"kind"`
	ID   int64     `json:"id"`
	Name string    `json:"name,omitempty"`
	// Product place, for a line
	Position int               `json:"position,omitempty"`
	Message  string            `json:"message"`
	Missing  []CompletenessGap `json:"missing"`
}

// IncompleteProblem is the gate's typed 422.
type IncompleteProblem struct {
	httperr.Error
	Issues []CompletenessIssue `json:"issues"`
}

// ReadinessResponse lists the blockers
type ReadinessResponse struct {
	Issues []CompletenessIssue `json:"issues"`
}

// IncompleteCode tags the gate's refusal.
const IncompleteCode = "po_incomplete"

// IssueKind names the record.
type IssueKind string

const (
	KindPurchaseOrder IssueKind = "po"
	KindClient        IssueKind = "client"
	KindVendor        IssueKind = "vendor"
	KindShipping      IssueKind = "shipping"
	KindLine          IssueKind = "line"
)

// GapCode tags one missing field.
type GapCode string

const (
	GapPoNumber        GapCode = "po_number"
	GapClientNumber    GapCode = "client_number"
	GapClientNpwp      GapCode = "client_npwp"
	GapClientAddress   GapCode = "client_address"
	GapContactInactive GapCode = "contact_inactive"
	GapContactName     GapCode = "contact_name"
	GapContactReach    GapCode = "contact_reach"
	GapVendorReach     GapCode = "vendor_reach"
	GapShippingAddress GapCode = "shipping_address"
	GapNoProducts      GapCode = "no_products"
	GapLinesQty        GapCode = "lines_qty"
	GapLinePrice       GapCode = "line_price"
	GapLineVendor      GapCode = "line_vendor"
	GapLineCost        GapCode = "line_cost"
)

// scopeWord names kinds in Indonesian.
var scopeWord = map[IssueKind]string{
	KindPurchaseOrder: "po",
	KindClient:        "klien",
	KindVendor:        "vendor",
	KindShipping:      "pengiriman",
	KindLine:          "baris",
}

const (
	poNumberMessage   = "No. PO klien belum diisi"
	shippingMessage   = "Alamat pengiriman belum diisi"
	noProductsMessage = "PO belum memiliki baris produk"
	noQtyMessage      = "Jumlah semua baris produk masih 0"
)

func filled(v *string) bool {
	return v != nil && strings.TrimSpace(*v) != ""
}

// Nomor TKU is derived from the NPWP.
func missingClientFields(c ClientCompleteness) []CompletenessGap {
	var missing []CompletenessGap
	if !filled(c.Number) {
		missing = append(missing, CompletenessGap{GapClientNumber, "Nomor Klien"})
	}
	if !filled(c.Npwp) {
		missing = append(missing, CompletenessGap{GapClientNpwp, "NPWP"})
	} else if msg := validate.ClientNPWP(c.CountryCode, c.Npwp); msg != "" {
		// Coretax refuses the invoice issued at DELIVERED.
		missing = append(missing, CompletenessGap{GapClientNpwp, "NPWP 16 digit"})
	}
	if !filled(c.Address) {
		missing = append(missing, CompletenessGap{GapClientAddress, "Alamat"})
	}
	// A deactivated contact must be replaced.
	if c.ContactInactive {
		return append(missing, CompletenessGap{GapContactInactive, "Narahubung aktif"})
	}
	if !filled(c.ContactName) {
		missing = append(missing, CompletenessGap{GapContactName, "Nama Narahubung"})
	}
	if !filled(c.ContactEmail) && !filled(c.ContactPhone) {
		missing = append(missing, CompletenessGap{GapContactReach, "Email atau No HP Narahubung"})
	}
	return missing
}

// One of phone, email, link, address.
func missingVendorFields(v VendorCompleteness) []CompletenessGap {
	if filled(v.Phone) || filled(v.Email) || filled(v.StoreURL) || filled(v.Location) {
		return nil
	}
	return []CompletenessGap{{GapVendorReach, "Telepon, Email, Link Toko atau Alamat"}}
}

// recordIssue builds a party issue.
func recordIssue(kind IssueKind, id int64, name string, missing []CompletenessGap) CompletenessIssue {
	labels := make([]string, len(missing))
	for i, g := range missing {
		labels[i] = g.Label
	}
	return CompletenessIssue{
		Kind: kind, ID: id, Name: name, Missing: missing,
		Message: "Data " + scopeWord[kind] + " " + name + " belum lengkap: " + strings.Join(labels, ", "),
	}
}

// poNumberIssues flags a numberless PO.
func poNumberIssues(poID int64, number *string) []CompletenessIssue {
	if filled(number) {
		return nil
	}
	return []CompletenessIssue{{
		Kind: KindPurchaseOrder, ID: poID, Message: poNumberMessage,
		Missing: []CompletenessGap{{GapPoNumber, "No. PO Klien"}},
	}}
}

// shippingIssues flags unaddressed goods.
func shippingIssues(poID int64, lines []LineCompleteness) []CompletenessIssue {
	blankProduct := false
	for _, l := range lines {
		switch {
		case l.ItemType == "shipping" && filled(l.ShipDestination):
			return nil
		case l.ItemType == "product" && !filled(l.ShipDestination):
			blankProduct = true
		}
	}
	if !blankProduct {
		return nil
	}
	return []CompletenessIssue{{
		Kind: KindShipping, ID: poID, Message: shippingMessage,
		Missing: []CompletenessGap{{GapShippingAddress, "Alamat Pengiriman"}},
	}}
}

// lineIssues flags unbillable lines.
func lineIssues(poID int64, lines []LineCompleteness) []CompletenessIssue {
	var issues []CompletenessIssue
	products, withQty := 0, false
	for _, l := range lines {
		if l.ItemType != "product" {
			continue
		}
		products++
		if positive(l.Qty) {
			withQty = true
		}
		missing, words := lineGaps(l)
		if len(missing) == 0 {
			continue
		}
		name := ""
		if l.ItemName != nil {
			name = strings.TrimSpace(*l.ItemName)
		}
		issues = append(issues, CompletenessIssue{
			Kind: KindLine, ID: l.ID, Name: name, Position: products,
			Message: "Produk " + strconv.Itoa(products) + " (" + name + "): " + strings.Join(words, ", "),
			Missing: missing,
		})
	}
	if products == 0 {
		return []CompletenessIssue{{
			Kind: KindPurchaseOrder, ID: poID, Message: noProductsMessage,
			Missing: []CompletenessGap{{GapNoProducts, "Baris Produk"}},
		}}
	}
	if !withQty {
		issues = append(issues, CompletenessIssue{
			Kind: KindPurchaseOrder, ID: poID, Message: noQtyMessage,
			Missing: []CompletenessGap{{GapLinesQty, "Jumlah"}},
		})
	}
	return issues
}

// lineGaps lists a product line's gaps.
func lineGaps(l LineCompleteness) ([]CompletenessGap, []string) {
	var missing []CompletenessGap
	var words []string
	if !positive(l.SellingPrice) {
		missing = append(missing, CompletenessGap{GapLinePrice, "Harga Jual"})
		words = append(words, "harga jual belum diisi")
	}
	if l.VendorProductID == nil {
		missing = append(missing, CompletenessGap{GapLineVendor, "Vendor"})
		words = append(words, "vendor belum dipilih")
	}
	if l.CostPrice == nil || !positive(*l.CostPrice) {
		missing = append(missing, CompletenessGap{GapLineCost, "Harga Beli"})
		words = append(words, "harga beli belum diisi")
	}
	return missing, words
}

// positive reads a decimal above zero.
func positive(v string) bool {
	f, err := strconv.ParseFloat(strings.TrimSpace(v), 64)
	return err == nil && f > 0
}

// completenessFields keys sentences per record.
func completenessFields(issues []CompletenessIssue) map[string]string {
	fields := make(map[string]string, len(issues))
	for _, is := range issues {
		fields[scopeWord[is.Kind]+":"+strconv.FormatInt(is.ID, 10)] = is.Message
	}
	return fields
}

// NewIncompleteProblem builds the gate refusal.
func NewIncompleteProblem(issues []CompletenessIssue) IncompleteProblem {
	e := httperr.Unprocessable(completenessFields(issues))
	e.Code = IncompleteCode
	return IncompleteProblem{Error: e, Issues: issues}
}
