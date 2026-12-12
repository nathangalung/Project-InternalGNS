package items_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/assetproxy"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

func newSrv(t *testing.T) *httptest.Server {
	t.Helper()
	return testutil.ItemsServer(t, seedUserID)
}

func doJSON(t *testing.T, srv *httptest.Server, method, path string, body any) *http.Response {
	t.Helper()
	return testutil.DoJSON(t, srv, method, path, body, nil)
}

func TestHandler_List(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodGet, "/items/", nil)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	var rows []items.Item
	require.NoError(t, json.NewDecoder(res.Body).Decode(&rows))
	assert.NotEmpty(t, rows)
}

func TestHandler_Get(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodGet, "/items/1", nil)
	defer res.Body.Close()
	assert.Equal(t, http.StatusOK, res.StatusCode)
}

func TestHandler_Get_BadID(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodGet, "/items/abc", nil)
	defer res.Body.Close()
	assert.Equal(t, http.StatusBadRequest, res.StatusCode)
}

func TestHandler_Get_NotFound(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodGet, "/items/9999999", nil)
	defer res.Body.Close()
	assert.Equal(t, http.StatusNotFound, res.StatusCode)
}

func TestHandler_Create_HappyPath(t *testing.T) {
	srv := newSrv(t)
	body := items.CreateItemRequest{Name: "API ITEM TEST"}
	res := doJSON(t, srv, http.MethodPost, "/items/", body)
	defer res.Body.Close()
	require.Equal(t, http.StatusCreated, res.StatusCode)
	var it items.Item
	require.NoError(t, json.NewDecoder(res.Body).Decode(&it))
	testutil.NewCleaner(t).Item(it.ID)
}

// Pasted names stay one line.
func TestHandler_Create_FoldsLines(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodPost, "/items/", items.CreateItemRequest{Name: " API ITEM\r\nFOLD  TEST\n"})
	defer res.Body.Close()
	require.Equal(t, http.StatusCreated, res.StatusCode)
	var it items.Item
	require.NoError(t, json.NewDecoder(res.Body).Decode(&it))
	testutil.NewCleaner(t).Item(it.ID)
	assert.Equal(t, "API ITEM FOLD TEST", it.Name)
}

func TestHandler_Create_BadJSON(t *testing.T) {
	srv := newSrv(t)
	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/items/", strings.NewReader("?"))
	req.Header.Set("Content-Type", "application/json")
	res, err := srv.Client().Do(req)
	require.NoError(t, err)
	defer res.Body.Close()
	assert.Equal(t, http.StatusBadRequest, res.StatusCode)
}

func TestHandler_Create_EmptyName(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodPost, "/items/", items.CreateItemRequest{})
	defer res.Body.Close()
	assert.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
}

func TestHandler_SearchAdvanced(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodGet, "/items/search-advanced?q=bearing&limit=5", nil)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)

	var body items.AdvancedSearchResponse
	require.NoError(t, json.NewDecoder(res.Body).Decode(&body))
	assert.Equal(t, "bearing", body.Query)
	// Tier weights fix the hit order.
	for i := 1; i < len(body.Hits); i++ {
		prev, curr := body.Hits[i-1], body.Hits[i]
		assert.True(t, tierGE(prev.Tier, curr.Tier),
			"tier order broken: %s before %s", prev.Tier, curr.Tier)
	}
}

// Hit isActive matches GET /items/{id}.
func TestHandler_SearchAdvanced_IsActiveMatchesCatalog(t *testing.T) {
	srv := newSrv(t)
	pool := testutil.Pool(t)
	ctx := context.Background()

	// Create the item, CI has no seed.
	name := fmt.Sprintf("Kiraflux Bearing %d", time.Now().UnixNano())
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM items WHERE name = $1`, name)
	})
	created := doJSON(t, srv, http.MethodPost, "/items", map[string]any{"name": name})
	require.Equal(t, http.StatusCreated, created.StatusCode)
	created.Body.Close()

	res := doJSON(t, srv, http.MethodGet, "/items/search-advanced?q="+url.QueryEscape(name)+"&limit=5", nil)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)

	// Decode raw to catch a missing isActive.
	var body struct {
		Hits []map[string]any `json:"hits"`
	}
	require.NoError(t, json.NewDecoder(res.Body).Decode(&body))
	require.NotEmpty(t, body.Hits, "the item created above must be found")

	for _, hit := range body.Hits {
		require.Contains(t, hit, "isActive", "hit must expose isActive")
		id := int64(hit["id"].(float64))

		one := doJSON(t, srv, http.MethodGet, "/items/"+strconv.FormatInt(id, 10), nil)
		var item items.Item
		require.NoError(t, json.NewDecoder(one.Body).Decode(&item))
		one.Body.Close()

		assert.Equal(t, item.IsActive, hit["isActive"],
			"item %d: search says isActive=%v, catalog says %v", id, hit["isActive"], item.IsActive)
	}
}

func TestHandler_SearchAdvanced_MissingQ(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodGet, "/items/search-advanced", nil)
	defer res.Body.Close()
	assert.Equal(t, http.StatusBadRequest, res.StatusCode)
}

func TestHandler_SearchAdvanced_BadParams(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodGet, "/items/search-advanced?q=bearing&minScore=junk&limit=zero", nil)
	defer res.Body.Close()
	assert.Equal(t, http.StatusOK, res.StatusCode)
}

// tierGE reports a >= b by weight.
func tierGE(a, b string) bool {
	rank := map[string]int{
		"ITEM_AUTO":       5,
		"VENDOR_OFFER":    4,
		"ITEM_SUGGESTED":  3,
		"REQUEST_HISTORY": 2,
		"ITEM_FUZZY":      1,
	}
	return rank[a] >= rank[b]
}

func TestHandler_ListVendorsForItem(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodGet, "/items/1/vendors", nil)
	defer res.Body.Close()
	assert.Equal(t, http.StatusOK, res.StatusCode)
}

func TestHandler_ListVendorsForItem_BadID(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodGet, "/items/abc/vendors", nil)
	defer res.Body.Close()
	assert.Equal(t, http.StatusBadRequest, res.StatusCode)
}

func TestHandler_PriceHistory(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodGet, "/items/1/price-history?limit=3", nil)
	defer res.Body.Close()
	assert.Equal(t, http.StatusOK, res.StatusCode)
}

func TestHandler_PriceHistory_BadID(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodGet, "/items/abc/price-history", nil)
	defer res.Body.Close()
	assert.Equal(t, http.StatusBadRequest, res.StatusCode)
}

func TestHandler_PriceHistory_DefaultLimit(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodGet, "/items/1/price-history", nil)
	defer res.Body.Close()
	assert.Equal(t, http.StatusOK, res.StatusCode)
}

func TestHandler_PriceHistory_BadLimitFallback(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodGet, "/items/1/price-history?limit=junk", nil)
	defer res.Body.Close()
	assert.Equal(t, http.StatusOK, res.StatusCode)
}

func TestHandler_Update_BadID(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodPut, "/items/abc", items.UpdateItemRequest{Name: "X"})
	defer res.Body.Close()
	assert.Equal(t, http.StatusBadRequest, res.StatusCode)
}

func TestHandler_Update_BadJSON(t *testing.T) {
	srv := newSrv(t)
	req, _ := http.NewRequest(http.MethodPut, srv.URL+"/items/1", strings.NewReader("?"))
	req.Header.Set("Content-Type", "application/json")
	res, err := srv.Client().Do(req)
	require.NoError(t, err)
	defer res.Body.Close()
	assert.Equal(t, http.StatusBadRequest, res.StatusCode)
}

func TestHandler_Update_EmptyName(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodPut, "/items/1", items.UpdateItemRequest{Name: ""})
	defer res.Body.Close()
	assert.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
}

func TestHandler_Update_NotFound(t *testing.T) {
	srv := newSrv(t)
	body := items.UpdateItemRequest{Name: "X", IsActive: true}
	res := doJSON(t, srv, http.MethodPut, "/items/9999999", body)
	defer res.Body.Close()
	assert.Equal(t, http.StatusNotFound, res.StatusCode)
}

func TestHandler_Update_OK(t *testing.T) {
	srv := newSrv(t)
	created := doJSON(t, srv, http.MethodPost, "/items/", items.CreateItemRequest{Name: "UPD ITEM"})
	require.Equal(t, http.StatusCreated, created.StatusCode)
	var it items.Item
	require.NoError(t, json.NewDecoder(created.Body).Decode(&it))
	created.Body.Close()
	testutil.NewCleaner(t).Item(it.ID)

	body := items.UpdateItemRequest{Name: "UPD ITEM RENAMED", IsActive: true}
	res := doJSON(t, srv, http.MethodPut, "/items/"+itoa(it.ID), body)
	defer res.Body.Close()
	assert.Equal(t, http.StatusOK, res.StatusCode)
}

func TestHandler_AddVendor_BadID(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodPost, "/items/abc/vendors", map[string]any{"vendorId": 1})
	defer res.Body.Close()
	assert.Equal(t, http.StatusBadRequest, res.StatusCode)
}

func TestHandler_AddVendor_BadJSON(t *testing.T) {
	srv := newSrv(t)
	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/items/1/vendors", strings.NewReader("?"))
	req.Header.Set("Content-Type", "application/json")
	res, err := srv.Client().Do(req)
	require.NoError(t, err)
	defer res.Body.Close()
	assert.Equal(t, http.StatusBadRequest, res.StatusCode)
}

func TestHandler_AddVendor_MissingVendor(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodPost, "/items/1/vendors", map[string]any{})
	defer res.Body.Close()
	assert.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
}

func TestHandler_AddVendor_RepoError(t *testing.T) {
	srv := newSrv(t)
	body := map[string]any{"vendorId": 9999999}
	res := doJSON(t, srv, http.MethodPost, "/items/9999999/vendors", body)
	defer res.Body.Close()
	assert.Equal(t, http.StatusNotFound, res.StatusCode)
}

func TestHandler_MatchRows_BadJSON(t *testing.T) {
	srv := newSrv(t)
	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/items/match-rows", strings.NewReader("?"))
	req.Header.Set("Content-Type", "application/json")
	res, err := srv.Client().Do(req)
	require.NoError(t, err)
	defer res.Body.Close()
	assert.Equal(t, http.StatusBadRequest, res.StatusCode)
}

func TestHandler_MatchRows_Empty(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodPost, "/items/match-rows", items.MatchRowsRequest{})
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	var out items.MatchRowsResponse
	require.NoError(t, json.NewDecoder(res.Body).Decode(&out))
	assert.Empty(t, out.Rows)
}

func TestHandler_MatchRows_TooManyRows(t *testing.T) {
	srv := newSrv(t)
	rows := make([]items.MatchRowInput, items.MaxMatchRows+1)
	for i := range rows {
		rows[i] = items.MatchRowInput{Name: "x"}
	}
	res := doJSON(t, srv, http.MethodPost, "/items/match-rows", items.MatchRowsRequest{Rows: rows})
	defer res.Body.Close()
	require.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
	var p struct {
		Detail string            `json:"detail"`
		Fields map[string]string `json:"fields"`
	}
	require.NoError(t, json.NewDecoder(res.Body).Decode(&p))
	want := "Terlalu banyak baris dalam satu permintaan: paling banyak 500. Bagi menjadi beberapa kelompok."
	assert.Equal(t, want, p.Detail)
	assert.Equal(t, want, p.Fields["rows"])
}

// minScore must be within (0, 1].
func TestHandler_MatchRows_MinScoreOutOfRange(t *testing.T) {
	srv := newSrv(t)
	name := uniqueItemName("MINSCORE")
	row := []map[string]any{{"name": name, "qty": 1}}
	cases := []struct {
		name string
		body map[string]any
	}{
		{"zero", map[string]any{"rows": row, "autoCreate": true, "minScore": 0}},
		{"negative", map[string]any{"rows": row, "autoCreate": true, "minScore": -0.5}},
		{"above one", map[string]any{"rows": row, "autoCreate": true, "minScore": 1.01}},
		{"far above one", map[string]any{"rows": row, "autoCreate": true, "minScore": 2}},
		{"no rows", map[string]any{"rows": []any{}, "minScore": 2}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			res := doJSON(t, srv, http.MethodPost, "/items/match-rows", c.body)
			defer res.Body.Close()
			require.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
			var p struct {
				Detail string            `json:"detail"`
				Fields map[string]string `json:"fields"`
			}
			require.NoError(t, json.NewDecoder(res.Body).Decode(&p))
			want := "Skor minimal harus di atas 0 dan paling tinggi 1."
			assert.Equal(t, want, p.Fields["minScore"])
			assert.Equal(t, want, p.Detail)
		})
	}
	list, err := items.NewRepo(testutil.Pool(t), testutil.Store(t)).List(context.Background(), items.ListFilter{Q: name, Limit: 5})
	require.NoError(t, err)
	assert.Zero(t, list.Total, "a refused import creates nothing")
}

// minScore bounds stay usable.
func TestHandler_MatchRows_MinScoreInRange(t *testing.T) {
	srv := newSrv(t)
	for _, score := range []any{nil, 0.01, 1} {
		t.Run(fmt.Sprint(score), func(t *testing.T) {
			body := map[string]any{"rows": []map[string]any{{"impaCode": "990001", "qty": 1}}}
			if score != nil {
				body["minScore"] = score
			}
			res := doJSON(t, srv, http.MethodPost, "/items/match-rows", body)
			defer res.Body.Close()
			require.Equal(t, http.StatusOK, res.StatusCode)
			var out items.MatchRowsResponse
			require.NoError(t, json.NewDecoder(res.Body).Decode(&out))
			require.Len(t, out.Rows, 1)
			assert.Equal(t, "IMPA_EXACT", out.Rows[0].Source)
		})
	}
}

func TestHandler_MatchRows_IMPAExact(t *testing.T) {
	srv := newSrv(t)
	body := items.MatchRowsRequest{
		Rows: []items.MatchRowInput{
			{IMPACode: "990001", Name: "Test Fixture Item", Qty: 1, Unit: "PCS"},
		},
	}
	res := doJSON(t, srv, http.MethodPost, "/items/match-rows", body)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	var out items.MatchRowsResponse
	require.NoError(t, json.NewDecoder(res.Body).Decode(&out))
	require.Len(t, out.Rows, 1)
	require.NotNil(t, out.Rows[0].Matched)
	assert.Equal(t, "IMPA_EXACT", out.Rows[0].Source)
}

func TestHandler_MatchRows_FuzzyFallback(t *testing.T) {
	srv := newSrv(t)
	body := items.MatchRowsRequest{
		MinScore: new(float32(0.05)),
		Rows: []items.MatchRowInput{
			{IMPACode: "", Name: "PUNCHING TOOL SET", Qty: 1, Unit: "PCS"},
		},
	}
	res := doJSON(t, srv, http.MethodPost, "/items/match-rows", body)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
}

func TestHandler_MatchRows_NoMatch(t *testing.T) {
	srv := newSrv(t)
	body := items.MatchRowsRequest{
		Rows: []items.MatchRowInput{
			{IMPACode: "", Name: "ZZZQQQNOTHINGZZZ", Qty: 1, Unit: "PCS"},
		},
	}
	res := doJSON(t, srv, http.MethodPost, "/items/match-rows", body)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	var out items.MatchRowsResponse
	require.NoError(t, json.NewDecoder(res.Body).Decode(&out))
	require.Len(t, out.Rows, 1)
	assert.Nil(t, out.Rows[0].Matched)
	assert.Equal(t, "NONE", out.Rows[0].Source)
}

// An unknown code never matches by name.
func TestHandler_MatchRows_IMPANotFoundNeverFallsBack(t *testing.T) {
	out := matchRows(t, items.MatchRowsRequest{Rows: []items.MatchRowInput{
		{IMPACode: uniqueIMPA(t), Name: "Test Fixture Item", Qty: 1, Unit: "PCS"},
	}})
	require.Len(t, out.Rows, 1)
	assert.Nil(t, out.Rows[0].Matched)
	assert.Equal(t, "NONE", out.Rows[0].Source)
}

// Bad row codes refused, nothing written.
func TestHandler_MatchRows_BadCodeRefused(t *testing.T) {
	srv := newSrv(t)
	body := items.MatchRowsRequest{AutoCreate: true, Rows: []items.MatchRowInput{
		{IMPACode: "990001", Name: "Test Fixture Item", Qty: 1},
		{IMPACode: "NOSUCHIMPA", Name: "ZZZQQQNOTHING", Qty: 1},
		{IMPACode: "19010", Name: "ZZZQQQPENDEK", Qty: 1},
	}}
	res := doJSON(t, srv, http.MethodPost, "/items/match-rows", body)
	defer res.Body.Close()
	require.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
	var p struct {
		Fields map[string]string `json:"fields"`
	}
	require.NoError(t, json.NewDecoder(res.Body).Decode(&p))
	assert.Equal(t, map[string]string{
		"rows[1].impaCode": "Baris 2. " + validate.IMPAMessage,
		"rows[2].impaCode": "Baris 3. " + validate.IMPAMessage,
	}, p.Fields)
}

func itoa(n int64) string {
	return strconv.FormatInt(n, 10)
}

func TestHandler_PresignImageUpload_StorageUnavailable(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodGet, "/items/1/image/upload-url?fileName=x.png", nil)
	defer res.Body.Close()
	assert.Equal(t, http.StatusServiceUnavailable, res.StatusCode)
}

func TestHandler_PresignImageDownload_StorageUnavailable(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodGet, "/items/1/image/download-url", nil)
	defer res.Body.Close()
	assert.Equal(t, http.StatusServiceUnavailable, res.StatusCode)
}

func TestHandler_AddImage_BadID(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodPost, "/items/abc/images",
		assetproxy.KeyRequest{ObjectKey: "x"})
	defer res.Body.Close()
	assert.Equal(t, http.StatusBadRequest, res.StatusCode)
}

func TestHandler_AddImage_EmptyObjectKey(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodPost, "/items/1/images",
		assetproxy.KeyRequest{ObjectKey: " "})
	defer res.Body.Close()
	assert.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
}

func TestHandler_AddImage_NotFound(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodPost, "/items/99999999/images",
		assetproxy.KeyRequest{ObjectKey: "items/1/x.png"})
	defer res.Body.Close()
	assert.Equal(t, http.StatusNotFound, res.StatusCode)
}

// Auto-created products start without a price.
func TestHandler_MatchRows_AutoCreate_CreatesProduct(t *testing.T) {
	srv := newSrv(t)
	name := fmt.Sprintf("AutoCreate New Product %d", time.Now().UnixNano())
	body := items.MatchRowsRequest{
		AutoCreate: true,
		MinScore:   new(float32(0.99)), // isolate the no-match -> create path
		Rows: []items.MatchRowInput{
			{IMPACode: "", Name: name, Qty: 2, Unit: "PCS"},
		},
	}
	res := doJSON(t, srv, http.MethodPost, "/items/match-rows", body)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	var out items.MatchRowsResponse
	require.NoError(t, json.NewDecoder(res.Body).Decode(&out))
	require.Len(t, out.Rows, 1)
	require.NotNil(t, out.Rows[0].Matched, "unmatched row should be auto-created")
	assert.Equal(t, "CREATED", out.Rows[0].Source)
	testutil.NewCleaner(t).Item(out.Rows[0].Matched.ItemID)
	assert.Greater(t, out.Rows[0].Matched.ItemID, int64(0))
	assert.Nil(t, out.Rows[0].Matched.CostPrice, "new product has empty price")
}

func TestHandler_MatchRows_AutoCreate_DedupsSameName(t *testing.T) {
	srv := newSrv(t)
	base := fmt.Sprintf("Duplicate Import Item %d", time.Now().UnixNano())
	body := items.MatchRowsRequest{
		AutoCreate: true,
		MinScore:   new(float32(0.99)), // first creates, second dedups in batch
		Rows: []items.MatchRowInput{
			{Name: base, Qty: 1, Unit: "PCS"},
			{Name: strings.ToLower(base) + " ", Qty: 3, Unit: "PCS"},
		},
	}
	res := doJSON(t, srv, http.MethodPost, "/items/match-rows", body)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	var out items.MatchRowsResponse
	require.NoError(t, json.NewDecoder(res.Body).Decode(&out))
	require.Len(t, out.Rows, 2)
	require.NotNil(t, out.Rows[0].Matched)
	require.NotNil(t, out.Rows[1].Matched)
	testutil.NewCleaner(t).Item(out.Rows[0].Matched.ItemID)
	assert.Equal(t, out.Rows[0].Matched.ItemID, out.Rows[1].Matched.ItemID,
		"same normalized name should map to one product")
}

// A long request names its product clipped.
func TestHandler_MatchRows_AutoCreate_ClipsLongName(t *testing.T) {
	srv := newSrv(t)
	head := fmt.Sprintf("Pilot Ladder Spec %d ", time.Now().UnixNano())
	text := head + strings.Repeat("rung shall be hardwood ", 40)
	body := items.MatchRowsRequest{
		AutoCreate: true,
		MinScore:   new(float32(0.99)),
		Rows:       []items.MatchRowInput{{Name: text, Qty: 1, Unit: "PCS"}},
	}
	res := doJSON(t, srv, http.MethodPost, "/items/match-rows", body)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	var out items.MatchRowsResponse
	require.NoError(t, json.NewDecoder(res.Body).Decode(&out))
	require.Len(t, out.Rows, 1)
	require.NotNil(t, out.Rows[0].Matched)
	testutil.NewCleaner(t).Item(out.Rows[0].Matched.ItemID)
	assert.Equal(t, "CREATED", out.Rows[0].Source)
	assert.Equal(t, text, out.Rows[0].Requested.Name, "request keeps its text")
	got := out.Rows[0].Matched.ItemName
	assert.LessOrEqual(t, utf8.RuneCountInString(got), 500)
	assert.True(t, strings.HasPrefix(got, strings.TrimSpace(head)))
	assert.True(t, strings.HasSuffix(got, "hardwood"), "cut between words")
}

// Without autoCreate it names the product.
func TestHandler_MatchRows_NoAutoCreate_NamesNewProduct(t *testing.T) {
	srv := newSrv(t)
	head := fmt.Sprintf("Pilot Ladder Spec %d ", time.Now().UnixNano())
	text := head + strings.Repeat("rung shall be hardwood ", 40)
	body := items.MatchRowsRequest{
		MinScore: new(float32(0.99)),
		Rows:     []items.MatchRowInput{{Name: text, Qty: 1, Unit: "PCS"}},
	}
	res := doJSON(t, srv, http.MethodPost, "/items/match-rows", body)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	var out items.MatchRowsResponse
	require.NoError(t, json.NewDecoder(res.Body).Decode(&out))
	require.Len(t, out.Rows, 1)
	assert.Nil(t, out.Rows[0].Matched, "nothing is created")
	assert.Equal(t, "NONE", out.Rows[0].Source)
	got := out.Rows[0].NewName
	assert.LessOrEqual(t, utf8.RuneCountInString(got), 500)
	assert.True(t, strings.HasPrefix(got, strings.TrimSpace(head)))
	assert.True(t, strings.HasSuffix(got, "hardwood"), "the name autoCreate would use")
}

func TestHandler_MatchRows_NoAutoCreate_LeavesNil(t *testing.T) {
	srv := newSrv(t)
	body := items.MatchRowsRequest{
		Rows: []items.MatchRowInput{
			{Name: "Totally Unknown Item QQQ-0000-NoCreate", Qty: 1, Unit: "PCS"},
		},
	}
	res := doJSON(t, srv, http.MethodPost, "/items/match-rows", body)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	var out items.MatchRowsResponse
	require.NoError(t, json.NewDecoder(res.Body).Decode(&out))
	require.Len(t, out.Rows, 1)
	assert.Nil(t, out.Rows[0].Matched, "without autoCreate, unmatched stays nil")
	assert.Equal(t, "NONE", out.Rows[0].Source)
}

// A failed batch persists nothing.
func TestHandler_MatchRows_FailedBatchRollsBack(t *testing.T) {
	srv := newSrv(t)
	pool := testutil.Pool(t)
	ctx := context.Background()

	stamp := time.Now().UnixNano()
	first := fmt.Sprintf("Atomic Import One %d", stamp)
	second := fmt.Sprintf("Atomic Import Two %d", stamp)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM items WHERE name IN ($1, $2)`, first, second)
	})

	countCreated := func() int {
		var n int
		require.NoError(t, pool.QueryRow(ctx,
			`SELECT count(*) FROM items WHERE name IN ($1, $2)`, first, second).Scan(&n))
		return n
	}

	failing := items.MatchRowsRequest{
		AutoCreate: true,
		MinScore:   new(float32(0.99)), // isolate the no-match -> create path
		Rows: append(append([]items.MatchRowInput{
			{Name: first, Qty: 1, Unit: "PCS"},
			{Name: second, Qty: 1, Unit: "PCS"},
		}, make([]items.MatchRowInput, 98)...),
			// NUL fails the second chunk.
			items.MatchRowInput{Name: "BAD\x00ROW", Qty: 1, Unit: "PCS"}),
	}

	res := doJSON(t, srv, http.MethodPost, "/items/match-rows", failing)
	res.Body.Close()
	require.Equal(t, http.StatusUnprocessableEntity, res.StatusCode, "a broken row must fail the batch")
	require.Equal(t, 0, countCreated(), "a failed batch must not leave earlier rows behind")

	// Retrying the broken batch stays at zero.
	res = doJSON(t, srv, http.MethodPost, "/items/match-rows", failing)
	res.Body.Close()
	require.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
	require.Equal(t, 0, countCreated(), "retry of a failed batch must not duplicate")

	// Fixed retry creates each product once.
	fixed := failing
	fixed.Rows = failing.Rows[:2]
	res = doJSON(t, srv, http.MethodPost, "/items/match-rows", fixed)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	assert.Equal(t, 2, countCreated(), "clean retry creates each product once")
}
