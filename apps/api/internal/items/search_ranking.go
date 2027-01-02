package items

import (
	"cmp"
	"slices"
)

// tierWeight ranks tiers, higher better.
func tierWeight(tier string) float32 {
	switch tier {
	case "ITEM_AUTO":
		return 5.0
	case "VENDOR_OFFER":
		return 4.0
	case "ITEM_SUGGESTED":
		return 3.0
	case "REQUEST_HISTORY":
		return 2.0
	case "ITEM_FUZZY":
		return 1.0
	default:
		return 0
	}
}

// classifyItem maps match_tier to search tier.
func classifyItem(t string) string {
	switch t {
	case "AUTO_MATCH":
		return "ITEM_AUTO"
	case "SUGGESTED":
		return "ITEM_SUGGESTED"
	default:
		return "ITEM_FUZZY"
	}
}

// candidateItemIDs collects distinct layer item ids.
func candidateItemIDs(items []SearchResult, offers []VendorOfferHit, requests []RequestHistoryHit) []int64 {
	seen := map[int64]struct{}{}
	out := make([]int64, 0, len(items)+len(offers)+len(requests))
	add := func(id int64) {
		if _, ok := seen[id]; ok {
			return
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	for _, it := range items {
		add(it.ID)
	}
	for _, o := range offers {
		add(o.ItemID)
	}
	for _, rq := range requests {
		add(rq.ItemID)
	}
	return out
}

// mergeSearchHits dedups, ranks, filters and pages hits.
func mergeSearchHits(q string, items []SearchResult, offers []VendorOfferHit, requests []RequestHistoryHit, entries map[int64]CatalogEntry, onlyActive *bool, unitID *int16, limit, offset int) ItemSearchResponse {
	hits := map[int64]*ItemSearchHit{}

	upsert := func(id int64, tier string, score float32, enrich func(*ItemSearchHit)) {
		h, ok := hits[id]
		if !ok {
			h = &ItemSearchHit{ID: id, Score: score, Tier: tier, Tiers: []string{tier}}
			hits[id] = h
		} else {
			if !slices.Contains(h.Tiers, tier) {
				h.Tiers = append(h.Tiers, tier)
			}
			if tierWeight(tier) > tierWeight(h.Tier) ||
				(tierWeight(tier) == tierWeight(h.Tier) && score > h.Score) {
				h.Tier = tier
				h.Score = score
			}
		}
		if enrich != nil {
			enrich(h)
		}
	}

	for _, it := range items {
		tier := classifyItem(it.MatchTier)
		upsert(it.ID, tier, it.Score, func(h *ItemSearchHit) {
			if h.Name == "" {
				h.Name = it.Name
				h.IMPACode = it.IMPACode
				h.DefaultUnitID = it.DefaultUnitID
			}
		})
	}
	for _, o := range offers {
		vid := o.VendorID
		vname := o.VendorName
		sku := o.VendorSKU
		upsert(o.ItemID, "VENDOR_OFFER", o.Score, func(h *ItemSearchHit) {
			if h.VendorID == nil {
				h.VendorID = &vid
				h.VendorName = &vname
				h.VendorSKU = sku
			}
		})
	}
	for _, rq := range requests {
		txt := rq.RequestText
		upsert(rq.ItemID, "REQUEST_HISTORY", rq.Score, func(h *ItemSearchHit) {
			if h.RequestText == nil {
				h.RequestText = &txt
			}
		})
	}

	out := make([]ItemSearchHit, 0, len(hits))
	for _, h := range hits {
		// A missing row counts as inactive.
		m := entries[h.ID]
		h.IsActive = m.Active
		h.ImageObjectKey = m.ImageObjectKey
		// Offer or history hits lack a name.
		if h.Name == "" {
			h.Name = m.Name
			if h.IMPACode == nil {
				h.IMPACode = m.IMPACode
			}
			if h.DefaultUnitID == nil {
				h.DefaultUnitID = m.DefaultUnitID
			}
		}
		if onlyActive != nil && h.IsActive != *onlyActive {
			continue
		}
		if unitID != nil && (m.DefaultUnitID == nil || *m.DefaultUnitID != *unitID) {
			continue
		}
		out = append(out, *h)
	}
	// A picked column beats relevance.
	slices.SortStableFunc(out, func(a, b ItemSearchHit) int {
		return cmp.Or(
			cmp.Compare(entries[a.ID].Place, entries[b.ID].Place),
			cmp.Compare(tierWeight(b.Tier), tierWeight(a.Tier)),
			cmp.Compare(b.Score, a.Score),
			cmp.Compare(a.ID, b.ID),
		)
	})

	start := min(offset, len(out))
	end := min(start+limit, len(out))
	return ItemSearchResponse{
		Query: q,
		Total: len(out),
		Hits:  out[start:end:end],
	}
}
