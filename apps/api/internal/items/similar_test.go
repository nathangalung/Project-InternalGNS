package items

import (
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestMatchTokens(t *testing.T) {
	cases := []struct {
		in   string
		want []string
	}{
		{"Bearing 6205ZZ", []string{"BEARING", "6205", "ZZ"}},
		{`Tali 1/2" PP`, []string{"ROPE", "1/2", "IN", "PP"}},
		{"O RING JIS B2401 P-9", []string{"O", "RING", "JIS", "B", "2401", "P", "9"}},
		{"Seal 12,5 mm", []string{"SEAL", "12.5", "MM"}},
		{"Plate 2x3", []string{"PLATE", "2", "X", "3"}},
		{"Weight 4.0 KG", []string{"WEIGHT", "4", "KG"}},
		{"Series 6200ZZ NO. 6204", []string{"6200", "ZZ", "6204"}},
		{"Obeng (+)", []string{"SCREWDRIVER", "PHILLIPS"}},
		{`Pipa 1-1/4"`, []string{"PIPE", "1_1/4", "IN"}},
		{"Camlock 2 1/2 Inch", []string{"CAMLOCK", "2_1/2", "IN"}},
		{"Kabel 10 PCS", []string{"CABLE", "10"}},
		{"Lampu ½ watt", []string{"LAMP", "1/2", "W"}},
		{"Ruler 20×52", []string{"RULER", "20", "X", "52"}},
		{"&& -", nil},
		{"Bearing 6205 ZZ tanpa C3", []string{"BEARING", "6205", "ZZ", "!C3", "!3"}},
		{"Safety Sign W/O Text", []string{"SAFETY", "SIGN", "!TEXT"}},
		{"Tanpa merk Bearing", []string{"BEARING"}},
		{"BALL BEARING 6311C3", []string{"BALL", "BEARING", "6311", "C3", "3"}},
		{"6308ZZ/C3", []string{"6308", "ZZ", "C3", "3"}},
		{"MCB C3A", []string{"MCB", "C3", "3", "A"}},
		{"Chain block 1,000 KG", []string{"CHAIN", "BLOCK", "1000", "KG"}},
		{"Chain block 1.000 KG", []string{"CHAIN", "BLOCK", "1000", "KG"}},
		{"Gasket 1.0 MM", []string{"GASKET", "1", "MM"}},
		{"Shim 2.500 mm", []string{"SHIM", "2.500", "MM"}},
		{"Sodium lamp 1,500W", []string{"SODIUM", "LAMP", "1500", "W"}},
		{"Shim 0,125 mm", []string{"SHIM", "0.125", "MM"}},
		{"BEARING 6205-2Z", []string{"BEARING", "6205", "ZZ"}},
		{"Bearing 6205-2RS1/C3", []string{"BEARING", "6205", "2", "RS", "C3", "3"}},
		{"6205DDUC3", []string{"6205", "2", "RS", "C3", "3"}},
		{"6205LLUC3", []string{"6205", "2", "RS", "C3", "3"}},
		{"6205-2RSHC3", []string{"6205", "2", "RS", "C3", "3"}},
		{"6205-2RSRC3", []string{"6205", "2", "RS", "C3", "3"}},
		{"6205-2ZC3", []string{"6205", "ZZ", "C3", "3"}},
		{"Bearing 6205 CN", []string{"BEARING", "6205", "CN"}},
	}
	for _, c := range cases {
		t.Run(c.in, func(t *testing.T) {
			assert.Equal(t, c.want, matchTokens(c.in))
		})
	}
}

func TestNumberRules(t *testing.T) {
	cases := []struct {
		name, req, item         string
		conflict, keyMiss, bare bool
	}{
		{"other part number", "BEARING 6204", "BEARING 6205", true, true, false},
		{"other size", "O RING B2401 P-9", "O RING B2401 P-46", true, false, false},
		{"header number extra", "SERIES 6200ZZ BEARING 6205ZZ", "BEARING 6205 ZZ C3", false, false, false},
		{"spec numbers extra", "PRESSURE GAUGE 3/8 0 10 BAR", "PRESSURE GAUGE 3/8", false, false, false},
		{"generic name", "HOSE BANDS 8 MM 14 MM", "HOSE BANDS", false, false, true},
		{"no numbers", "LIFE JACKET", "LIFE JACKET ADULT", false, false, false},
		{"single digit only", "SOCKET 9", "SOCKET", false, false, false},
		{"whole and fraction", "CAMLOCK 2 INCH", "CAMLOCK 2 1/2 INCH", true, false, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			req, item := uniq(matchTokens(c.req)), uniq(matchTokens(c.item))
			assert.Equal(t, c.conflict, numConflict(req, item), "conflict")
			assert.Equal(t, c.keyMiss, missesKeyNumber(req, item), "key number")
			assert.Equal(t, c.bare, bareName(req, item), "bare name")
			assert.Equal(t, c.conflict || c.keyMiss || c.bare, conflicts(c.req, c.item))
		})
	}
}

func TestVariantConflict(t *testing.T) {
	cases := []struct {
		name, req, item string
		want            bool
	}{
		{"other material", "BLACK STEEL HEX BOLT M24", "Stainless HEX BOLT M24", true},
		{"other colour", "Tali merah", "Rope Blue", true},
		{"other gender", "Camlock Male", "Camlock Female", true},
		{"other seal", "Bearing 6205 ZZ", "Bearing 6205 2RS", true},
		{"shield code", "Bearing 6205-2Z", "Bearing 6205 2RS", true},
		{"seal code", "Bearing 6205 LLU", "Bearing 6205 ZZ", true},
		{"short galvanized", "Shackle bow galv 5 ton", "Shackle Bow Galvanized 5 Ton", false},
		{"Indonesian galvanized", "Shackle bow galvanis 5 ton", "Shackle Bow Galvanised 5 Ton", false},
		{"long ungalvanized", "Shackle bow ungalvanized", "Shackle Bow Ungalv", false},
		{"galvanized or not", "Shackle bow galv", "Shackle Bow Ungalvanised", true},
		{"Indonesian side", "Safety glove kiri", "Safety Glove Left", false},
		{"other side", "Safety glove kanan", "Safety Glove Left", true},
		{"inner is internal", "Circlip inner 30 mm", "Circlip Internal 30 mm", false},
		{"outer is not internal", "Circlip outer 30 mm", "Circlip Internal 30 mm", true},
		{"both named", "Glove Black White", "Glove White", false},
		{"variant on a single side", "Hex Bolt M24", "Hex Bolt M24 Galvanized", false},
		{"other clearance", "Bearing 6205 C3", "Bearing 6205 C4", true},
		{"clearance on a single side", "Bearing 6205", "Bearing 6205 C3", false},
		{"excluded clearance", "Bearing 6205ZZ C3", "Bearing 6205 ZZ tanpa C3", true},
		{"excluded either way", "Bearing 6205 ZZ tanpa C3", "Bearing 6205ZZ C3", true},
		{"both exclude", "Ember tanpa tutup", "Ember tanpa tutup", false},
		{"swapped sizes", "Sling belt 2 ton x 1 meter", "Webbing sling belt 1 ton x 2 meter", true},
		{"other wattage", "Hand lamp 220V 60W", "Hand lamp 220v 100w", true},
		{"same dimensions", "Terpal 10*5M", "Terpal ukuran 5x10m", false},
		{"voltage range", "Flood light AC220-240V 100W", "Flood light 100W, 220V", false},
		{"model digits", "Contactor LC1D09 220V", "Contactor LC1D09 M7, 220V", false},
		{"size in a single unit", "Kabel ties 8 MM panjang 45 CM", "Kabel ties 45 CM (8 X 450MM)", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			assert.Equal(t, c.want, conflicts(c.req, c.item))
		})
	}
}

// testCatalog pads rare words with fillers.
func testCatalog(items ...catalogItem) *similarIndex {
	for i := range 40 {
		items = append(items, catalogItem{id: int64(900 + i), name: fmt.Sprintf("Filler QZW%c", 'A'+i)})
	}
	return newSimilarIndex(items)
}

func TestSimilarPick(t *testing.T) {
	ix := testCatalog(
		catalogItem{id: 1, name: "BALL BEARING 6205 ZZ SKF", hasVendor: true},
		catalogItem{id: 2, name: "BALL BEARING 6204 ZZ SKF"},
		catalogItem{id: 3, name: "Bearing"},
		catalogItem{id: 4, name: "O RING JIS B2401 P-46"},
		catalogItem{id: 5, name: "Hose Clamp Galvanized 1/2 inch"},
		catalogItem{id: 6, name: "Hose Clamp Galvanized 1/2 inch", hasVendor: true},
		catalogItem{id: 7, name: "Deck Brush Coconut"},
		catalogItem{id: 8, name: "Deck Brush Coconut"},
		catalogItem{id: 9, name: "Kunci Socket", hasVendor: true},
		catalogItem{id: 10, name: "Kunci  socket Set"},
		catalogItem{id: 12, name: "Nozzle M12 X 10 Brass", hasVendor: true},
		catalogItem{id: 13, name: "Nozzle M10 X 12 Brass"},
		catalogItem{id: 11, name: "Flanged Nipple Carbon"},
		catalogItem{id: 14, name: "Ball Bearing 6305 NSK"},
	)
	cases := []struct {
		name, req string
		minScore  float64
		want      int64
		review    string
	}{
		{"same name", "BALL BEARING 6205 ZZ SKF", 0.5, 1, ""},
		{"split code", "BALL BEARING 6205ZZ SKF", 0.5, 1, ""},
		{"header line", "Series 6200ZZ BALL BEARING NO.6205ZZ BEARING SKF 6205ZZ", 0.5, 1,
			"Angka 6200 di request tidak ada di nama offer. Periksa lagi sebelum dikirim."},
		{"shorter request", "BEARING 6205 SKF", 0.5, 1, msgReviewSimilar},
		{"other part number", "BALL BEARING 6206 ZZ SKF", 0.5, 0, ""},
		{"other size", "O RING JIS B2401 P-9", 0.5, 0, ""},
		{"generic name never wins", "Bearing 20/52 ID 20 OD 52", 0.5, 0, ""},
		{"priced copy wins a tie", "Hose Clamp Galvanized 1/2 inch", 0.5, 6, ""},
		{"lower id wins a tie", "Deck Brush Coconut", 0.5, 7, ""},
		{"a set is no single piece", "KUNCI SOCKET SET", 0.5, 10, ""},
		{"word order beats a priced tie", "NOZZLE M10X12 BRASS", 0.5, 13, ""},
		{"missing single digit size", "FLANGED NIPPLE CARBON 3 INCH", 0.5, 11,
			"Angka 3 di request tidak ada di nama offer. Periksa lagi sebelum dikirim."},
		{"a seal code adds no number", "BALL BEARING 6305 DDU NSK", 0.5, 14, ""},
		{"strict threshold", "BEARING 6205 SKF", 0.99, 0, ""},
		{"nothing shared", "Fire Blanket", 0.5, 0, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p := ix.pick(c.req, c.minScore)
			assert.Equal(t, c.want, p.itemID)
			assert.Equal(t, c.review, p.review)
			if c.want != 0 {
				assert.Equal(t, "CATALOG_SIMILAR", p.source)
				assert.Positive(t, p.confidence)
				assert.LessOrEqual(t, p.confidence, float32(1))
			}
		})
	}
}

func TestSimilarPickBrand(t *testing.T) {
	ix := testCatalog(
		catalogItem{id: 1, name: "Ball Bearing 6306 ZZ NTN Japan", hasVendor: true},
		catalogItem{id: 2, name: "BALL BEARING 6306 ZZ SKF"},
		catalogItem{id: 3, name: "Bearing 6308 ZZ C3 (ID 40mm, OD 90mm, T 23mm) NTN"},
		catalogItem{id: 4, name: "Ball bearing 6310 NTN"},
		catalogItem{id: 5, name: "SUNLIGHT (5 LTR)"},
		catalogItem{id: 6, name: "Mama lemon 610ml"},
		catalogItem{id: 7, name: "Lampu TL Philips 18W"},
		catalogItem{id: 8, name: "Lampu TL 18W"},
	)
	cases := []struct {
		name, req string
		want      int64
		review    string
	}{
		{"asked brand first", "BALL BEARING 6306ZZ SKF", 2, ""},
		{"no brand asked", "BALL BEARING 6306ZZ", 2, msgReviewSimilar},
		{"size brackets never count", "BEARING 6308ZZ C3 NTN", 3, ""},
		{"other brand flagged", "BEARING SKF 6308ZZ C3", 3,
			"Merek SKF di request tidak ada di nama offer. Periksa lagi sebelum dikirim."},
		{"every gap named", "BALL BEARING 6310ZZ C3 SKF", 4,
			"Kode C3 dan merek SKF di request tidak ada di nama offer. Periksa lagi sebelum dikirim."},
		{"either brand", "MAMA LEMON/SUNLIGHT", 6,
			"Merek SUNLIGHT di request tidak ada di nama offer. Periksa lagi sebelum dikirim."},
		{"brand alone never matches", "SUNLIGHT JERUK NIPIS 800 ML", 0, ""},
		{"brand with the whole name", "SUNLIGHT 5 LTR", 5, ""},
		{"brand ranks a lamp", "LAMPU TL PHILIPS 18 WATT", 7, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p := ix.pick(c.req, 0.5)
			assert.Equal(t, c.want, p.itemID)
			assert.Equal(t, c.review, p.review)
		})
	}
}

func TestMissingNumbers(t *testing.T) {
	assert.Equal(t, []string{"6205"}, missingNumbers([]string{"6205", "2", "RS"}, []string{"BEARING"}), "2RS is a seal")
	assert.Equal(t, []string{"2"}, missingNumbers([]string{"2"}, []string{"BEARING"}), "2 alone is a number")
}

// Extra words lower the score.
func TestSimilarPick_ExtraWordsBesideOtherBrand(t *testing.T) {
	ix := testCatalog(
		catalogItem{id: 1, name: "Ball bearing 6310 NTN"},
		catalogItem{id: 2, name: "Pompa Air Cadangan"},
	)
	asked := ix.pick("BALL BEARING 6310 SKF", 0.1)
	longer := ix.pick("BALL BEARING 6310 SKF POMPA CADANGAN", 0.1)
	assert.Equal(t, int64(1), asked.itemID)
	assert.Equal(t, int64(1), longer.itemID)
	assert.Less(t, longer.confidence, asked.confidence)
}

func TestReviewFor(t *testing.T) {
	tok := func(s string) []string { return uniq(matchTokens(s)) }
	assert.Empty(t, reviewFor(tok("Bearing 6205 SKF"), tok("Bearing 6205 ZZ SKF")))
	assert.Equal(t, "Angka 6200, kode C3 dan merek NSK, SKF di request tidak ada di nama offer. Periksa lagi sebelum dikirim.",
		reviewFor(tok("Series 6200 Bearing 6205 C3 SKF/NSK"), tok("Bearing 6205 NTN")))
}
