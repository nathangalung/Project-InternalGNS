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
		{"both named", "Glove Black White", "Glove White", false},
		{"variant only on one side", "Hex Bolt M24", "Hex Bolt M24 Galvanized", false},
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
			fmt.Sprintf(msgReviewNumbers, "6200")},
		{"shorter request", "BEARING 6205 SKF", 0.5, 1, msgReviewSimilar},
		{"other part number", "BALL BEARING 6206 ZZ SKF", 0.5, 0, ""},
		{"other size", "O RING JIS B2401 P-9", 0.5, 0, ""},
		{"generic name never wins", "Bearing 20/52 ID 20 OD 52", 0.5, 0, ""},
		{"priced copy wins a tie", "Hose Clamp Galvanized 1/2 inch", 0.5, 6, ""},
		{"lower id wins a tie", "Deck Brush Coconut", 0.5, 7, ""},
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
