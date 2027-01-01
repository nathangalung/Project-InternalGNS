package items

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestNumbers(t *testing.T) {
	cases := []struct {
		in   string
		want []string
	}{
		{"BALL BEARING SINGLE ROW, DEEP GROOVE NO.6205ZZ/C3", []string{"6205"}},
		{"HEX HEAD BOLT/NUT STEEL UNGALV, M10 X 70MM", []string{"10", "70"}},
		{"Electrode 3.2MM 5KG", nil},
		{"Lamp 18 Watt 18W", []string{"18"}},
		{"Dry Batteries (Aa)", nil},
	}
	for _, c := range cases {
		assert.Equal(t, c.want, numbers(c.in), c.in)
	}
	assert.Equal(t, "6205", leadNumber([]string{"10", "6205", "70"}))
	assert.Empty(t, leadNumber(nil))
}

func TestNumberGuard(t *testing.T) {
	cases := []struct {
		req, name string
		want      guard
		missing   []string
	}{
		{"Dry soap", "Rinso 800g", guardFull, nil},
		{"BEARING 6330", "BALL BEARING 6311 C3 SKF", guardReject, []string{"6330"}},
		{"Ball Bearing No. 7311", "Ball Bearing No. 6310", guardReject, []string{"7311"}},
		{"NO.6205ZZ/C3", "BEARING 6205 ZZ C3 NTN JAPAN", guardFull, nil},
		{"BOLT M10 X 70MM", "BOLT M12 X 70MM", guardPartial, []string{"10"}},
	}
	for _, c := range cases {
		got, missing := numberGuard(numbers(c.req), c.name)
		assert.Equal(t, c.want, got, c.req)
		assert.Equal(t, c.missing, missing, c.req)
	}
}

func TestChoose(t *testing.T) {
	c := func(id int64, name string, conf float32, vendor bool) candidate {
		return candidate{ItemID: id, ItemName: name, Confidence: conf, Source: "CATALOG_MATCH", HasVendor: vendor}
	}
	cases := []struct {
		name    string
		req     string
		cands   []candidate
		wantID  int64
		review  string
		wantSrc string
	}{
		{
			name:  "wrong bearing number is no match",
			req:   "BEARING 6330",
			cands: []candidate{c(1, "BALL BEARING 6311 C3 SKF", 0.77, true)},
		},
		{
			name: "the number beats a higher score",
			req:  "BALL BEARING SINGLE ROW, DEEP GROOVE NO.6205Z",
			cands: []candidate{
				c(1, "BALL BEARING SINGLE ROW, DEEP GROOVE NO.6311ZZ C3", 0.88, true),
				c(2, "BEARING 6205 ZZ C3 NTN JAPAN", 0.62, true),
			},
			wantID: 2, review: msgReviewSimilar, wantSrc: "CATALOG_MATCH",
		},
		{
			name: "a full number match beats a partial match",
			req:  "BOLT M10 X 70MM",
			cands: []candidate{
				c(1, "BOLT M12 X 70MM", 0.95, true),
				c(2, "BOLT M10 X 70MM", 0.92, false),
			},
			wantID: 2, wantSrc: "CATALOG_MATCH",
		},
		{
			name:   "a partial number match asks for a check",
			req:    "BOLT M10 X 70MM",
			cands:  []candidate{c(1, "BOLT M12 X 70MM", 0.95, true)},
			wantID: 1, review: "Angka 10 di request tidak ada di nama offer. Periksa lagi sebelum dikirim.", wantSrc: "CATALOG_MATCH",
		},
		{
			name: "a priced item beats an unpriced exact copy",
			req:  "Avo Meter (Analog)",
			cands: []candidate{
				c(1, "Avo Meter (Analog)", 1, false),
				c(2, "Avometer Analog, merk Sanwa KS-278", 0.83, true),
			},
			wantID: 2, review: msgReviewSimilar, wantSrc: "CATALOG_MATCH",
		},
		{
			name: "a price counts from a score of 0.8",
			req:  "Cotton rag",
			cands: []candidate{
				c(1, "Cotton rag", 1, false),
				c(2, "Cotton rags", 0.8, true),
			},
			wantID: 2, review: msgReviewSimilar, wantSrc: "CATALOG_MATCH",
		},
		{
			name:   "a score of 0.9 needs no check",
			req:    "Cotton rag",
			cands:  []candidate{c(1, "Cotton rags", 0.9, true)},
			wantID: 1, wantSrc: "CATALOG_MATCH",
		},
		{
			name: "a weak priced item loses to a strong match",
			req:  "Cotton rag",
			cands: []candidate{
				c(1, "Cotton rag", 1, false),
				c(2, "Cotton glove", 0.6, true),
			},
			wantID: 1, wantSrc: "CATALOG_MATCH",
		},
		{
			name: "a part number hit passes on a low score",
			req:  "BALL BEARING SINGLE ROW, DEEP GROOVE NO.6205ZZ/C3",
			cands: []candidate{
				c(1, "BALL BEARING SINGLE ROW, DEEP GROOVE NO.6311ZZ C3", 0.81, true),
				c(2, "Bearing Single Row Deep Groove", 0.64, false),
				{ItemID: 3, ItemName: "BEARING 6205 ZZ C3 NTN JAPAN", Confidence: 0.34, Source: "CATALOG_NUMBER", HasVendor: true},
				{ItemID: 4, ItemName: "Bearing 6205 ZZ NSK", Confidence: 0.2, Source: "CATALOG_NUMBER", HasVendor: true},
			},
			wantID: 3, review: msgReviewSimilar, wantSrc: "CATALOG_NUMBER",
		},
		{
			name: "a short number gets no low floor",
			req:  "CABLE REEL AC220V",
			cands: []candidate{
				{ItemID: 1, ItemName: "LAMP 220V", Confidence: 0.3, Source: "CATALOG_NUMBER"},
			},
		},
		{
			name:  "below the threshold is no match",
			req:   "Cotton rag",
			cands: []candidate{c(1, "Rag", 0.4, true)},
		},
		{
			name: "the best score of a repeated item counts",
			req:  "Face Shield",
			cands: []candidate{
				c(3, "Face Shield Clear", 0.7, false),
				{ItemID: 3, ItemName: "Face Shield Clear", Confidence: 1, Source: "LEARNED_EXACT"},
			},
			wantID: 3, wantSrc: "LEARNED_EXACT",
		},
		{
			name: "equal picks fall to the lower id",
			req:  "Spare Roller",
			cands: []candidate{
				c(9, "Spare Roller A", 0.95, false),
				c(4, "Spare Roller B", 0.95, false),
			},
			wantID: 4, wantSrc: "CATALOG_MATCH",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := choose(tc.req, tc.cands, 0.5)
			assert.Equal(t, tc.wantID, got.itemID)
			assert.Equal(t, tc.review, got.review)
			assert.Equal(t, tc.wantSrc, got.source)
		})
	}
}
