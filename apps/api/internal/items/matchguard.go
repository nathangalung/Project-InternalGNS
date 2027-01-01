package items

import (
	"cmp"
	"maps"
	"slices"
	"strings"
)

// Import match thresholds.
const (
	// trigramReviewThreshold needs no second look.
	trigramReviewThreshold = 0.9
	// pricedItemThreshold favors priced items.
	pricedItemThreshold = 0.8
	// partNumberThreshold admits a 4-digit part number hit.
	partNumberThreshold = 0.25
	// partNumberMinDigits marks a part number.
	partNumberMinDigits = 4
)

// Review reasons shown per row.
const (
	msgReviewSimilar     = "Nama offer hanya mirip dengan request. Periksa lagi sebelum dikirim."
	msgReviewMissing     = "%s di request tidak ada di nama offer. Periksa lagi sebelum dikirim."
	msgReviewNearHistory = "Teks request sedikit berbeda dari quotation sebelumnya. Periksa lagi sebelum dikirim."
)

// candidate is a possible match.
type candidate struct {
	Idx        int64   `db:"idx"`
	ItemID     int64   `db:"item_id"`
	ItemName   string  `db:"item_name"`
	Confidence float32 `db:"confidence"`
	Source     string  `db:"source"`
	HasVendor  bool    `db:"has_vendor"`
}

// numbers lists runs of 2+ digits.
func numbers(s string) []string {
	var out []string
	for f := range strings.FieldsFuncSeq(s, func(r rune) bool { return r < '0' || r > '9' }) {
		if len(f) >= 2 && !slices.Contains(out, f) {
			out = append(out, f)
		}
	}
	return out
}

// leadNumber picks the longest, rarest number.
func leadNumber(nums []string) string {
	lead := ""
	for _, n := range nums {
		if len(n) > len(lead) {
			lead = n
		}
	}
	return lead
}

// guard is a check outcome.
type guard int

const (
	guardReject  guard = iota // shares none
	guardPartial              // shares some
	guardFull                 // holds every number
)

// numberGuard compares request numbers with a name.
func numberGuard(req []string, name string) (guard, []string) {
	if len(req) == 0 {
		return guardFull, nil
	}
	have := numbers(name)
	var missing []string
	for _, n := range req {
		if !slices.Contains(have, n) {
			missing = append(missing, n)
		}
	}
	switch len(missing) {
	case 0:
		return guardFull, nil
	case len(req):
		return guardReject, missing
	default:
		return guardPartial, missing
	}
}

// pick is a row's choice.
type pick struct {
	itemID     int64
	confidence float32
	source     string
	review     string
	// name is the trigram candidate's.
	name string
}

// choose picks the best candidate by numbers.
func choose(request string, cands []candidate, minScore float32) pick {
	req := numbers(request)
	type scored struct {
		candidate
		g       guard
		missing []string
	}
	floor := func(c candidate) float32 {
		if c.Source == "CATALOG_NUMBER" && len(leadNumber(req)) >= partNumberMinDigits {
			return min(minScore, partNumberThreshold)
		}
		return minScore
	}
	best := map[int64]scored{}
	for _, c := range cands {
		if c.Confidence < floor(c) {
			continue
		}
		g, missing := numberGuard(req, c.ItemName)
		if g == guardReject {
			continue
		}
		if prev, ok := best[c.ItemID]; !ok || c.Confidence > prev.Confidence {
			best[c.ItemID] = scored{c, g, missing}
		}
	}
	if len(best) == 0 {
		return pick{}
	}
	priced := func(s scored) bool { return s.HasVendor && s.Confidence >= pricedItemThreshold }
	top := slices.MinFunc(slices.Collect(maps.Values(best)), func(a, b scored) int {
		return cmp.Or(
			cmp.Compare(b.g, a.g),
			boolRank(priced(b))-boolRank(priced(a)),
			cmp.Compare(b.Confidence, a.Confidence),
			cmp.Compare(a.ItemID, b.ItemID),
		)
	})
	p := pick{itemID: top.ItemID, confidence: top.Confidence, source: top.Source, name: top.ItemName}
	switch {
	case top.g == guardPartial:
		p.review = missingReview([]string{"angka " + strings.Join(top.missing, ", ")})
	case top.Source != "LEARNED_EXACT" && top.Confidence < trigramReviewThreshold:
		p.review = msgReviewSimilar
	}
	return p
}

func boolRank(b bool) int {
	if b {
		return 1
	}
	return 0
}
