package items_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Paging visits each match once.
func TestHandler_Search_Paging(t *testing.T) {
	const n = 5
	pool := testutil.Pool(t)
	clean := testutil.NewCleaner(t)
	srv := newSrv(t)
	ctx := context.Background()

	token := fmt.Sprintf("Qorvexil%d", time.Now().UnixNano())
	want := map[int64]bool{}
	for i := range n {
		var id int64
		require.NoError(t, pool.QueryRow(ctx,
			`INSERT INTO items (name, created_by, updated_by) VALUES ($1, $2, $2) RETURNING id`,
			fmt.Sprintf("%s Part %d", token, i), seedUserID).Scan(&id))
		clean.Item(id)
		want[id] = true
	}

	page := func(offset int) items.ItemSearchResponse {
		t.Helper()
		path := fmt.Sprintf("/items/search?q=%s&limit=2&offset=%d", url.QueryEscape(token), offset)
		res := doJSON(t, srv, http.MethodGet, path, nil)
		defer res.Body.Close()
		require.Equal(t, http.StatusOK, res.StatusCode)
		var body items.ItemSearchResponse
		require.NoError(t, json.NewDecoder(res.Body).Decode(&body))
		assert.Equal(t, strconv.Itoa(n), res.Header.Get("X-Total-Count"), "offset %d", offset)
		assert.Equal(t, n, body.Total, "body total agrees with the header")
		return body
	}

	seen := map[int64]bool{}
	for offset := 0; offset < n; offset += 2 {
		for _, h := range page(offset).Hits {
			assert.False(t, seen[h.ID], "item %d repeated across pages", h.ID)
			seen[h.ID] = true
		}
	}
	assert.Equal(t, want, seen, "the pages together hold every match")

	past := page(n + 10)
	require.NotNil(t, past.Hits)
	assert.Empty(t, past.Hits)
}

// Units filter before paging.
func TestHandler_Search_Unit(t *testing.T) {
	srv := newSrv(t)
	token := fmt.Sprintf("Zulmeric%d", time.Now().UnixNano())
	pcs, kg := int16(21), int16(3)
	for i := range 5 {
		unit := &pcs
		if i%2 == 1 {
			unit = &kg
		}
		createItem(t, items.CreateItemRequest{Name: fmt.Sprintf("%s Part %d", token, i), DefaultUnitID: unit})
	}
	createItem(t, items.CreateItemRequest{Name: token + " Tanpa Satuan"})

	get := func(query string) *http.Response {
		return doJSON(t, srv, http.MethodGet, "/items/search?q="+token+query, nil)
	}
	res := get("&unitId=21&limit=2&offset=2")
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	var body items.ItemSearchResponse
	require.NoError(t, json.NewDecoder(res.Body).Decode(&body))
	assert.Equal(t, 3, body.Total)
	require.Len(t, body.Hits, 1)
	assert.Equal(t, &pcs, body.Hits[0].DefaultUnitID)

	bad := get("&unitId=abc")
	defer bad.Body.Close()
	assert.Equal(t, http.StatusBadRequest, bad.StatusCode)
}

// No offset serves page 1.
func TestHandler_Search_DefaultsToFirstPage(t *testing.T) {
	srv := newSrv(t)
	res := doJSON(t, srv, http.MethodGet, "/items/search?q=bearing&offset=junk", nil)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	total, err := strconv.Atoi(res.Header.Get("X-Total-Count"))
	require.NoError(t, err)
	var body items.ItemSearchResponse
	require.NoError(t, json.NewDecoder(res.Body).Decode(&body))
	assert.Equal(t, total, body.Total)
	assert.LessOrEqual(t, len(body.Hits), 20, "default page size")
}
