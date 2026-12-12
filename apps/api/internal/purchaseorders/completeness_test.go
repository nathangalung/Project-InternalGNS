package purchaseorders

import (
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
)

// codes lists gap codes.
func codes(gaps []CompletenessGap) []GapCode {
	out := make([]GapCode, 0, len(gaps))
	for _, g := range gaps {
		out = append(out, g.Code)
	}
	return out
}

// validNPWP is a 16-digit NPWP.
const validNPWP = "0612345678901000"

func TestMissingClientFields(t *testing.T) {
	complete := ClientCompleteness{
		ID: 1, Name: "PT. IMC Ship Management",
		Number: new("2641"), Npwp: new("0612345678901000"), Address: new("Jakarta Selatan"),
		ContactName: new("Bp. Restu"), ContactEmail: new("restu@imc.example"),
	}

	cases := []struct {
		name  string
		input ClientCompleteness
		want  []GapCode
	}{
		{name: "complete", input: complete, want: []GapCode{}},
		{
			name:  "blank strings count as missing",
			input: ClientCompleteness{ID: 1, Name: "X", Number: new("  "), Npwp: new(""), Address: nil, ContactName: new("A"), ContactPhone: new("08")},
			want:  []GapCode{GapClientNumber, GapClientNpwp, GapClientAddress},
		},
		{
			name:  "phone alone satisfies the contact channel",
			input: ClientCompleteness{ID: 1, Name: "X", Number: new("1"), Npwp: new(validNPWP), Address: new("3"), ContactName: new("A"), ContactPhone: new("08")},
			want:  []GapCode{},
		},
		{
			name:  "no contact at all",
			input: ClientCompleteness{ID: 1, Name: "X", Number: new("1"), Npwp: new(validNPWP), Address: new("3")},
			want:  []GapCode{GapContactName, GapContactReach},
		},
		{
			// The quotation must pick an active contact.
			name: "chosen contact deactivated",
			input: ClientCompleteness{
				ID: 1, Name: "X", Number: new("1"), Npwp: new(validNPWP),
				ContactName: new("A"), ContactEmail: new("a@b.c"), ContactInactive: true,
			},
			want: []GapCode{GapClientAddress, GapContactInactive},
		},
		{
			// Coretax refuses the invoice issued at DELIVERED.
			name:  "indonesian NPWP short of 16 digits",
			input: ClientCompleteness{ID: 1, Name: "X", Number: new("1"), Npwp: new("012345678901000"), Address: new("3"), ContactName: new("A"), ContactPhone: new("08")},
			want:  []GapCode{GapClientNpwp},
		},
		{
			name:  "foreign buyer keeps its own tax id",
			input: ClientCompleteness{ID: 1, Name: "X", Number: new("1"), Npwp: new("T08LL1234A"), CountryCode: "SGP", Address: new("3"), ContactName: new("A"), ContactPhone: new("08")},
			want:  []GapCode{},
		},
		{
			// Coretax derives TKU from the NPWP.
			name:  "missing TKU is not an issue",
			input: complete,
			want:  []GapCode{},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, codes(missingClientFields(tc.input)))
		})
	}
}

// One of phone, email, link, address.
func TestMissingVendorFields(t *testing.T) {
	cases := []struct {
		name  string
		input VendorCompleteness
		want  []GapCode
	}{
		{"link only", VendorCompleteness{ID: 1, Name: "Toko ABC", StoreURL: new("https://toko.example")}, []GapCode{}},
		{"phone only", VendorCompleteness{ID: 4, Name: "CV Telp", Phone: new("081234567890")}, []GapCode{}},
		{"email only", VendorCompleteness{ID: 5, Name: "CV Mail", Email: new("a@b.co")}, []GapCode{}},
		{"address only", VendorCompleteness{ID: 6, Name: "CV Alamat", Location: new("Jl. Pluit Raya 1")}, []GapCode{}},
		{"all blank", VendorCompleteness{ID: 2, Name: "CV Marine", StoreURL: new("  "), Phone: new(" "), Email: new(""), Location: new(" ")}, []GapCode{GapVendorReach}},
		{"nothing filled", VendorCompleteness{ID: 3, Name: "PT X"}, []GapCode{GapVendorReach}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, codes(missingVendorFields(tc.input)))
		})
	}
}

// Every code has its label.
func TestGapLabels(t *testing.T) {
	assert.Equal(t, []CompletenessGap{
		{Code: GapClientNumber, Label: "Nomor Klien"},
		{Code: GapClientNpwp, Label: "NPWP"},
		{Code: GapClientAddress, Label: "Alamat"},
		{Code: GapContactName, Label: "Nama Narahubung"},
		{Code: GapContactReach, Label: "Email atau No HP Narahubung"},
	}, missingClientFields(ClientCompleteness{}))
	assert.Equal(t, []CompletenessGap{{Code: GapContactInactive, Label: "Narahubung aktif"}},
		missingClientFields(ClientCompleteness{
			Number: new("1"), Npwp: new(validNPWP), Address: new("3"), ContactInactive: true,
		}))
	assert.Equal(t, []CompletenessGap{{Code: GapVendorReach, Label: "Telepon, Email, Link Toko atau Alamat"}},
		missingVendorFields(VendorCompleteness{}))
}

func TestRecordIssue(t *testing.T) {
	gaps := []CompletenessGap{{Code: GapClientNpwp, Label: "NPWP"}, {Code: GapClientAddress, Label: "Alamat"}}
	assert.Equal(t, CompletenessIssue{
		Kind: KindClient, ID: 7, Name: "PT X", Missing: gaps,
		Message: "Data klien PT X belum lengkap: NPWP, Alamat",
	}, recordIssue(KindClient, 7, "PT X", gaps))
}

func TestCompletenessFields(t *testing.T) {
	issues := []CompletenessIssue{
		recordIssue(KindClient, 7, "PT X", []CompletenessGap{{Code: GapClientNpwp, Label: "NPWP"}}),
		recordIssue(KindVendor, 3, "CV Y", []CompletenessGap{{Code: GapVendorReach, Label: "Telepon, Email, Link Toko atau Alamat"}}),
		shippingIssues(41, []LineCompleteness{{ItemType: "product"}})[0],
	}
	assert.Equal(t, map[string]string{
		"klien:7":       "Data klien PT X belum lengkap: NPWP",
		"vendor:3":      "Data vendor CV Y belum lengkap: Telepon, Email, Link Toko atau Alamat",
		"pengiriman:41": "Alamat pengiriman belum diisi",
	}, completenessFields(issues))
}

// The gate's typed 422.
func TestIncompleteProblem(t *testing.T) {
	issues := []CompletenessIssue{
		recordIssue(KindClient, 7, "PT X", []CompletenessGap{{Code: GapClientNpwp, Label: "NPWP"}}),
	}
	p := NewIncompleteProblem(issues)
	assert.Equal(t, 422, p.Status)
	assert.Equal(t, IncompleteCode, p.Code)
	assert.Equal(t, "Data klien PT X belum lengkap: NPWP", p.Detail)
	assert.Equal(t, map[string]string{"klien:7": "Data klien PT X belum lengkap: NPWP"}, p.Fields)
	assert.Equal(t, issues, p.Issues)
}

// One gap for the PO's address.
func TestPoNumberIssues(t *testing.T) {
	gap := []CompletenessIssue{{
		Kind: KindPurchaseOrder, ID: 9, Message: "No. PO klien belum diisi",
		Missing: []CompletenessGap{{Code: GapPoNumber, Label: "No. PO Klien"}},
	}}
	cases := []struct {
		name   string
		number *string
		want   []CompletenessIssue
	}{
		{name: "entered", number: new("PO/KLIEN/1")},
		{name: "none", want: gap},
		{name: "blank", number: new("  "), want: gap},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, poNumberIssues(9, tc.number))
		})
	}
	assert.Equal(t, map[string]string{"po:9": "No. PO klien belum diisi"}, completenessFields(gap))
}

func TestShippingIssues(t *testing.T) {
	product := func(dest *string) LineCompleteness {
		return LineCompleteness{ItemType: "product", ShipDestination: dest}
	}
	shipping := func(dest *string) LineCompleteness {
		return LineCompleteness{ItemType: "shipping", ShipDestination: dest}
	}
	gap := []CompletenessIssue{{
		Kind: KindShipping, ID: 9, Message: "Alamat pengiriman belum diisi",
		Missing: []CompletenessGap{{Code: GapShippingAddress, Label: "Alamat Pengiriman"}},
	}}

	cases := []struct {
		name  string
		input []LineCompleteness
		want  []CompletenessIssue
	}{
		{name: "no lines"},
		{name: "products carry their own", input: []LineCompleteness{product(new("Kapal A")), product(new("Kapal B"))}},
		{name: "shipping line covers the products", input: []LineCompleteness{product(nil), shipping(new("Kapal A"))}},
		{name: "no shipping line and a blank product", input: []LineCompleteness{product(new("Kapal A")), product(new("  "))}, want: gap},
		{name: "blank shipping line and a blank product", input: []LineCompleteness{product(nil), shipping(new(" "))}, want: gap},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, shippingIssues(9, tc.input))
		})
	}
}

// Unbillable lines are named.
func TestLineIssues(t *testing.T) {
	link := int64(7)
	product := func(id int64, n, qty, price string) LineCompleteness {
		return LineCompleteness{
			ID: id, ItemType: "product", ItemName: new(n), Qty: qty, SellingPrice: price,
			CostPrice: new("500.00"), VendorProductID: &link,
		}
	}
	shipping := LineCompleteness{ID: 99, ItemType: "shipping", Qty: "1", SellingPrice: "0"}
	noQty := CompletenessIssue{
		Kind: KindPurchaseOrder, ID: 9, Message: "Jumlah semua baris produk masih 0",
		Missing: []CompletenessGap{{Code: GapLinesQty, Label: "Jumlah"}},
	}
	unpriced := func(id int64, pos int, n string) CompletenessIssue {
		return CompletenessIssue{
			Kind: KindLine, ID: id, Name: n, Position: pos,
			Message: "Produk " + strconv.Itoa(pos) + " (" + n + "): harga jual belum diisi",
			Missing: []CompletenessGap{{Code: GapLinePrice, Label: "Harga Jual"}},
		}
	}

	cases := []struct {
		name  string
		input []LineCompleteness
		want  []CompletenessIssue
	}{
		{name: "priced lines with a quantity", input: []LineCompleteness{product(1, "Tali", "2", "1000.00"), shipping}},
		{name: "a free shipping line is fine", input: []LineCompleteness{shipping, product(1, "Tali", "1", "5.00")}},
		{
			name:  "an unpriced line is named by its product place",
			input: []LineCompleteness{shipping, product(1, "Tali", "1", "5.00"), product(2, "Cat", "1", "0.00")},
			want:  []CompletenessIssue{unpriced(2, 2, "Cat")},
		},
		{
			name:  "every quantity zero",
			input: []LineCompleteness{product(1, "Tali", "0", "5.00"), product(2, "Cat", "0.000", "5.00")},
			want:  []CompletenessIssue{noQty},
		},
		{
			name:  "no product line",
			input: []LineCompleteness{shipping},
			want: []CompletenessIssue{{
				Kind: KindPurchaseOrder, ID: 9, Message: "PO belum memiliki baris produk",
				Missing: []CompletenessGap{{Code: GapNoProducts, Label: "Baris Produk"}},
			}},
		},
		{
			name:  "a line with no name",
			input: []LineCompleteness{{ID: 3, ItemType: "product", Qty: "1", SellingPrice: "", CostPrice: new("1"), VendorProductID: &link}},
			want:  []CompletenessIssue{unpriced(3, 1, "")},
		},
		{
			name: "a line with no vendor and no harga beli",
			input: []LineCompleteness{
				{ID: 4, ItemType: "product", ItemName: new("Tali"), Qty: "1", SellingPrice: "5"},
				{ID: 5, ItemType: "product", ItemName: new("Cat"), Qty: "1", SellingPrice: "0", CostPrice: new("0.00"), VendorProductID: &link},
			},
			want: []CompletenessIssue{
				{
					Kind: KindLine, ID: 4, Name: "Tali", Position: 1,
					Message: "Produk 1 (Tali): vendor belum dipilih, harga beli belum diisi",
					Missing: []CompletenessGap{{Code: GapLineVendor, Label: "Vendor"}, {Code: GapLineCost, Label: "Harga Beli"}},
				},
				{
					Kind: KindLine, ID: 5, Name: "Cat", Position: 2,
					Message: "Produk 2 (Cat): harga jual belum diisi, harga beli belum diisi",
					Missing: []CompletenessGap{{Code: GapLinePrice, Label: "Harga Jual"}, {Code: GapLineCost, Label: "Harga Beli"}},
				},
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, lineIssues(9, tc.input))
		})
	}
}
