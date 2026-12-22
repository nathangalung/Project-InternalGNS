package items_test

import (
	"encoding/json"
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
)

// Kind defaults to goods, update keeps it.
func TestHandler_ItemKind(t *testing.T) {
	srv := newSrv(t)
	plain := createItem(t, items.CreateItemRequest{Name: "Produk Jenis Uji"})
	assert.Equal(t, items.KindGoods, plain.Kind)

	delivery := items.KindDelivery
	it := createItem(t, items.CreateItemRequest{Name: "Ongkir Jenis Uji", Kind: &delivery})
	assert.Equal(t, items.KindDelivery, it.Kind)

	put := func(kind *string) (int, items.Item) {
		res := doJSON(t, srv, http.MethodPut, "/items/"+strconv.FormatInt(it.ID, 10),
			items.UpdateItemRequest{Name: it.Name, IsActive: true, Kind: kind})
		defer res.Body.Close()
		var out items.Item
		_ = json.NewDecoder(res.Body).Decode(&out)
		return res.StatusCode, out
	}
	code, out := put(nil)
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, items.KindDelivery, out.Kind, "absent kind keeps it")

	service := items.KindService
	code, out = put(&service)
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, items.KindService, out.Kind)

	bad := "jasa"
	code, _ = put(&bad)
	assert.Equal(t, http.StatusUnprocessableEntity, code)
	res := doJSON(t, srv, http.MethodPost, "/items/", items.CreateItemRequest{Name: "Jenis Salah", Kind: &bad})
	defer res.Body.Close()
	assert.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
}
