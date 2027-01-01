package items_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// twinRefused tells a refused twin from success.
func twinRefused(t *testing.T, method, path string, body any) bool {
	t.Helper()
	res := doJSON(t, newSrv(t), method, path, body)
	defer res.Body.Close()
	if res.StatusCode < 300 {
		var it items.Item
		require.NoError(t, json.NewDecoder(res.Body).Decode(&it))
		testutil.NewCleaner(t).Item(it.ID)
		return false
	}
	require.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
	var p struct{ Fields map[string]string }
	require.NoError(t, json.NewDecoder(res.Body).Decode(&p))
	require.Contains(t, p.Fields["name"], "nama dan satuan ini sudah ada")
	return true
}

// Name and unit identify a product.
func TestHandler_NameTwin_Create(t *testing.T) {
	pcs, kg := int16(21), int16(3)
	codeA, codeB := uniqueIMPA(t), uniqueIMPA(t)
	cases := []struct {
		name                 string
		firstCode, nextCode  *string
		firstUnit, nextUnit  *int16
		suffix               string
		inactive, wantRefuse bool
	}{
		{"same name and unit", nil, nil, &pcs, &pcs, "", false, true},
		{"one has a code", &codeA, nil, &pcs, &pcs, "", false, true},
		{"one has no unit", nil, nil, &pcs, nil, "", false, true},
		{"another unit", nil, nil, &pcs, &kg, "", false, false},
		{"another size", nil, nil, &pcs, &pcs, " 2 INCH", false, false},
		{"another code", &codeA, &codeB, &pcs, &pcs, "", false, false},
		{"saved inactive", nil, nil, &pcs, &pcs, "", true, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			// The cleaner frees the codes.
			name := uniqueItemName("KEMBAR")
			createItem(t, items.CreateItemRequest{Name: name, IMPACode: c.firstCode, DefaultUnitID: c.firstUnit})
			active := !c.inactive
			assert.Equal(t, c.wantRefuse, twinRefused(t, http.MethodPost, "/items/", items.CreateItemRequest{
				Name: strings.ToLower(strings.ReplaceAll(name, " ", "  ")) + c.suffix, IMPACode: c.nextCode, DefaultUnitID: c.nextUnit, IsActive: &active,
			}))
		})
	}
}

// Edits never make a twin.
func TestHandler_NameTwin_Edit(t *testing.T) {
	pcs, kg := int16(21), int16(3)
	first := createItem(t, items.CreateItemRequest{Name: uniqueItemName("KEMBAR"), DefaultUnitID: &pcs})
	other := createItem(t, items.CreateItemRequest{Name: first.Name, DefaultUnitID: &kg})
	path := "/items/" + itoa(other.ID)
	put := func(unit int16, active bool) bool {
		return twinRefused(t, http.MethodPut, path,
			items.UpdateItemRequest{Name: first.Name, DefaultUnitID: &unit, IsActive: active})
	}
	assert.True(t, put(pcs, true), "unit becomes the same")
	assert.False(t, put(pcs, false), "retiring is open")
	assert.True(t, put(pcs, true), "reactivating a twin")

	renamed := createItem(t, items.CreateItemRequest{Name: uniqueItemName("LAIN"), DefaultUnitID: &pcs})
	assert.True(t, twinRefused(t, http.MethodPost, "/items/"+itoa(renamed.ID)+"/rename",
		items.RenameItemRequest{Name: first.Name}))
}

// A stored twin keeps saving.
func TestHandler_NameTwin_StoredPairStillSaves(t *testing.T) {
	pcs := int16(21)
	first := createItem(t, items.CreateItemRequest{Name: uniqueItemName("KEMBAR"), DefaultUnitID: &pcs})
	old, err := items.NewRepo(testutil.Pool(t), testutil.Store(t)).Create(t.Context(),
		items.CreateItemRequest{Name: first.Name, DefaultUnitID: &pcs}, seedUserID)
	require.NoError(t, err)
	testutil.NewCleaner(t).Item(old.ID)
	note := "Catatan baru"
	assert.False(t, twinRefused(t, http.MethodPut, "/items/"+itoa(old.ID),
		items.UpdateItemRequest{Name: old.Name, DefaultUnitID: &pcs, Description: &note, IsActive: true}))
}

// A failed twin read is a 500.
func TestHandler_NameTwin_Fault(t *testing.T) {
	srv := mountedSrv(t, &testutil.CountingExec{Inner: testutil.Pool(t), FailAfter: 0})
	res := doJSON(t, srv, http.MethodPost, "/items/", items.CreateItemRequest{Name: uniqueItemName("RUSAK")})
	defer res.Body.Close()
	assert.Equal(t, http.StatusInternalServerError, res.StatusCode)
}
