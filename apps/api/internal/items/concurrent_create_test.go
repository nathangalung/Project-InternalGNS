package items_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// postTwice overlaps 2 equal requests.
func postTwice(t *testing.T, path string, body any) (first, second answer) {
	t.Helper()
	post := itemRequest{http.MethodPost, path, body}
	return overlap(t, post, post)
}

type itemRequest struct {
	method, path string
	body         any
}

type answer struct {
	code int
	body []byte
}

// send reads the whole answer.
func (q itemRequest) send(t *testing.T, srv *httptest.Server) answer {
	t.Helper()
	res := doJSON(t, srv, q.method, q.path, q.body)
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	assert.NoError(t, err)
	return answer{res.StatusCode, body}
}

// overlap sends b before a commits.
func overlap(t *testing.T, a, b itemRequest) (first, second answer) {
	t.Helper()
	ctx, pool := context.Background(), testutil.Pool(t)
	holder, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = holder.Rollback(ctx) }()
	first = a.send(t, mountedSrv(t, holder))

	srv, done := newSrv(t), make(chan answer, 1)
	go func() { done <- b.send(t, srv) }()
	pid := holder.Conn().PgConn().PID()
	require.Eventually(t, func() bool {
		var waiting bool
		_ = pool.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid)))`, pid).Scan(&waiting)
		return waiting || len(done) == 1
	}, 10*time.Second, 5*time.Millisecond)
	require.NoError(t, holder.Commit(ctx))
	return first, <-done
}

// activeNamed lists products, cleaned later.
func activeNamed(t *testing.T, name string) []int64 {
	t.Helper()
	var ids []int64
	require.NoError(t, testutil.Pool(t).QueryRow(context.Background(), `
		SELECT COALESCE(array_agg(id ORDER BY id), '{}') FROM items
		WHERE is_active AND lower(name) = lower($1)`, name).Scan(&ids))
	clean := testutil.NewCleaner(t)
	for _, id := range ids {
		clean.Item(id)
	}
	return ids
}

// A new name, 1 product.
func TestHandler_MatchRows_ConcurrentImportsOfNewName(t *testing.T) {
	name := uniqueItemName("IMPOR BERSAMAAN " + testutil.LetterTag(time.Now().UnixNano()))
	first, second := postTwice(t, "/items/match-rows", items.MatchRowsRequest{
		AutoCreate: true, Rows: []items.MatchRowInput{{Name: name, Qty: 1}},
	})
	ids := activeNamed(t, name)
	require.Equal(t, http.StatusOK, first.code)
	assert.Less(t, second.code, http.StatusInternalServerError)
	assert.Len(t, ids, 1, "both imports share the product")
}

// A new code, 1 product.
func TestHandler_MatchRows_ConcurrentImportsOfNewCode(t *testing.T) {
	name := uniqueItemName("IMPOR BERKODE")
	req := items.MatchRowsRequest{
		AutoCreate: true, Rows: []items.MatchRowInput{{Name: name, IMPACode: uniqueIMPA(t), Qty: 1}},
	}
	first, second := postTwice(t, "/items/match-rows", req)
	ids := activeNamed(t, name)
	require.Equal(t, http.StatusOK, first.code)
	require.Len(t, ids, 1)
	if second.code != http.StatusOK {
		require.Equal(t, http.StatusConflict, second.code, "the loser may try again")
		var p struct{ Detail string }
		require.NoError(t, json.Unmarshal(second.body, &p))
		assert.NotEmpty(t, p.Detail)
	}

	again := doJSON(t, newSrv(t), http.MethodPost, "/items/match-rows", req)
	defer again.Body.Close()
	require.Equal(t, http.StatusOK, again.StatusCode)
	var out items.MatchRowsResponse
	require.NoError(t, json.NewDecoder(again.Body).Decode(&out))
	require.NotNil(t, out.Rows[0].Matched)
	assert.Equal(t, ids[0], out.Rows[0].Matched.ItemID)
}

// The second is a twin.
func TestHandler_NameTwin_ConcurrentCreates(t *testing.T) {
	unit := defaultUnitID
	name := uniqueItemName("KEMBAR BERSAMAAN")
	first, second := postTwice(t, "/items/", items.CreateItemRequest{Name: name, DefaultUnitID: &unit})
	ids := activeNamed(t, name)
	require.Equal(t, http.StatusCreated, first.code)
	assert.Less(t, second.code, http.StatusInternalServerError)
	assert.Len(t, ids, 1, "the name and unit exist once")
}

// A create, a save, a rename.
func TestHandler_NameTwin_ConcurrentNameChanges(t *testing.T) {
	unit := defaultUnitID
	for _, c := range []struct {
		name   string
		second func(id int64, name string) itemRequest
	}{
		{"save", func(id int64, name string) itemRequest {
			return itemRequest{http.MethodPut, "/items/" + itoa(id),
				items.UpdateItemRequest{Name: name, DefaultUnitID: &unit, IsActive: true}}
		}},
		{"rename", func(id int64, name string) itemRequest {
			return itemRequest{http.MethodPost, "/items/" + itoa(id) + "/rename", items.RenameItemRequest{Name: name}}
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			other := createItem(t, items.CreateItemRequest{Name: uniqueItemName("NAMA AWAL"), DefaultUnitID: &unit})
			name := uniqueItemName("NAMA SAMA")
			first, second := overlap(t,
				itemRequest{http.MethodPost, "/items/", items.CreateItemRequest{Name: name, DefaultUnitID: &unit}},
				c.second(other.ID, name))
			ids := activeNamed(t, name)
			require.Equal(t, http.StatusCreated, first.code)
			assert.Equal(t, http.StatusUnprocessableEntity, second.code)
			assert.Len(t, ids, 1, "the name and unit exist once")
		})
	}
}
