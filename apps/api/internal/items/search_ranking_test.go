package items

import (
	"slices"
	"testing"
)

// An item shows its winning tier.
func TestMergeSearchHits_ListsItemOnceUnderWinningTier(t *testing.T) {
	items := []SearchResult{{ID: 42, Name: "Pump", Score: 0.5, MatchTier: "FUZZY"}}
	offers := []VendorOfferHit{{ItemID: 42, VendorID: 7, VendorName: "Acme", Score: 0.9}}

	resp := mergeSearchHits("pump", items, offers, nil, map[int64]CatalogEntry{42: {Active: true}}, nil, nil, 20, 0)

	if resp.Total != 1 {
		t.Fatalf("Total = %d, want 1 (same item deduped)", resp.Total)
	}
	if resp.Hits[0].Tier != "VENDOR_OFFER" {
		t.Errorf("Tier = %s, want VENDOR_OFFER", resp.Hits[0].Tier)
	}
}

// A picked column beats the score.
func TestMergeSearchHits_PickedSort(t *testing.T) {
	items := []SearchResult{
		{ID: 1, Name: "Baut", Score: 1, MatchTier: "AUTO_MATCH"},
		{ID: 2, Name: "Ring", Score: 0.4, MatchTier: "FUZZY"},
		{ID: 3, Name: "Mur", Score: 0.6, MatchTier: "SUGGESTED"},
	}
	meta := map[int64]CatalogEntry{1: {Place: 3}, 2: {Place: 1}, 3: {Place: 2}}

	resp := mergeSearchHits("x", items, nil, nil, meta, nil, nil, 2, 0)

	if got := []int64{resp.Hits[0].ID, resp.Hits[1].ID}; !slices.Equal(got, []int64{2, 3}) || resp.Total != 3 {
		t.Errorf("hits = %v of %d, want [2 3] of 3", got, resp.Total)
	}
}

// Totals hold still across pages.
func TestMergeSearchHits_Paging(t *testing.T) {
	// Equal scores leave the id order.
	items := make([]SearchResult, 5)
	meta := map[int64]CatalogEntry{}
	for i := range items {
		id := int64(i + 1)
		items[i] = SearchResult{ID: id, Name: "x", Score: 0.5, MatchTier: "FUZZY"}
		meta[id] = CatalogEntry{Active: id != 5}
	}
	active := true

	cases := []struct {
		name       string
		onlyActive *bool
		limit      int
		offset     int
		wantIDs    []int64
		wantTotal  int
	}{
		{"first page", nil, 2, 0, []int64{1, 2}, 5},
		{"middle page", nil, 2, 2, []int64{3, 4}, 5},
		{"last partial page", nil, 2, 4, []int64{5}, 5},
		{"offset at the end", nil, 2, 5, []int64{}, 5},
		{"offset past the end", nil, 2, 50, []int64{}, 5},
		{"filter applies before the total", &active, 2, 2, []int64{3, 4}, 4},
		{"filter shortens the last page", &active, 3, 3, []int64{4}, 4},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			resp := mergeSearchHits("x", items, nil, nil, meta, tc.onlyActive, nil, tc.limit, tc.offset)

			if resp.Total != tc.wantTotal {
				t.Errorf("Total = %d, want %d", resp.Total, tc.wantTotal)
			}
			if resp.Hits == nil {
				t.Fatal("Hits = nil, want an empty page to encode as []")
			}
			got := make([]int64, 0, len(resp.Hits))
			for _, h := range resp.Hits {
				got = append(got, h.ID)
			}
			if !slices.Equal(got, tc.wantIDs) {
				t.Errorf("page ids = %v, want %v", got, tc.wantIDs)
			}
		})
	}
}

// isActive comes from the catalog.
func TestMergeSearchHits_IsActiveFromCatalogNotFilter(t *testing.T) {
	offers := []VendorOfferHit{
		{ItemID: 10, VendorID: 1, VendorName: "Acme", Score: 0.9},
		{ItemID: 11, VendorID: 1, VendorName: "Acme", Score: 0.8},
	}
	active := map[int64]CatalogEntry{10: {Active: true}, 11: {Active: false}}

	resp := mergeSearchHits("acme", nil, offers, nil, active, nil, nil, 20, 0)

	if resp.Total != 2 {
		t.Fatalf("Total = %d, want 2", resp.Total)
	}
	got := map[int64]bool{}
	for _, h := range resp.Hits {
		got[h.ID] = h.IsActive
	}
	if !got[10] {
		t.Errorf("hit 10 IsActive = false, want true")
	}
	if got[11] {
		t.Errorf("hit 11 IsActive = true, want false (deactivated item)")
	}
}

// Missing catalog rows are inactive.
func TestMergeSearchHits_MissingCatalogRowIsInactive(t *testing.T) {
	requests := []RequestHistoryHit{{ItemID: 99, RequestText: "bearing", Score: 0.7}}

	resp := mergeSearchHits("bearing", nil, nil, requests, map[int64]CatalogEntry{}, nil, nil, 20, 0)

	if len(resp.Hits) != 1 {
		t.Fatalf("Hits = %d, want 1", len(resp.Hits))
	}
	if resp.Hits[0].IsActive {
		t.Error("IsActive = true for an id with no catalog row, want false")
	}
}

// onlyActive filters before the total.
func TestMergeSearchHits_OnlyActiveFilter(t *testing.T) {
	items := []SearchResult{
		{ID: 1, Name: "a", Score: 0.5, MatchTier: "FUZZY"},
		{ID: 2, Name: "b", Score: 0.5, MatchTier: "FUZZY"},
	}
	offers := []VendorOfferHit{{ItemID: 3, VendorID: 1, VendorName: "Acme", Score: 0.9}}
	active := map[int64]CatalogEntry{1: {Active: true}, 2: {Active: false}, 3: {Active: false}}

	inactive := false
	resp := mergeSearchHits("q", items, offers, nil, active, &inactive, nil, 20, 0)

	if resp.Total != 2 {
		t.Fatalf("Total = %d, want 2 (only the inactive items)", resp.Total)
	}
	for _, h := range resp.Hits {
		if h.IsActive {
			t.Errorf("hit %d IsActive = true, want false under isActive=false", h.ID)
		}
	}
}

func TestCandidateItemIDs_DedupsAcrossLayers(t *testing.T) {
	ids := candidateItemIDs(
		[]SearchResult{{ID: 1}, {ID: 2}},
		[]VendorOfferHit{{ItemID: 2}, {ItemID: 3}},
		[]RequestHistoryHit{{ItemID: 3}, {ItemID: 4}},
	)
	if len(ids) != 4 {
		t.Fatalf("ids = %v, want 4 distinct", ids)
	}
}

// Hits carry the catalog image.
func TestMergeSearchHits_ImageFromCatalog(t *testing.T) {
	key := "items/10/foto.webp"
	offers := []VendorOfferHit{{ItemID: 10, VendorID: 1, VendorName: "Acme", Score: 0.9}}
	requests := []RequestHistoryHit{{ItemID: 11, RequestText: "acme", Score: 0.7}}
	meta := map[int64]CatalogEntry{10: {Active: true, ImageObjectKey: &key}, 11: {Active: true}}

	resp := mergeSearchHits("acme", nil, offers, requests, meta, nil, nil, 20, 0)

	got := map[int64]*string{}
	for _, h := range resp.Hits {
		got[h.ID] = h.ImageObjectKey
	}
	if got[10] == nil || *got[10] != key {
		t.Errorf("hit 10 ImageObjectKey = %v, want %q", got[10], key)
	}
	if got[11] != nil {
		t.Errorf("hit 11 ImageObjectKey = %q, want nil", *got[11])
	}
}
