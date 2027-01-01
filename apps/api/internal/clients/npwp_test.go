package clients_test

import (
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Indonesian NPWP is 16 digits.
func TestHandler_ClientNPWP(t *testing.T) {
	cleaner := testutil.NewCleaner(t)
	srv := newSrv(t)
	const msg = "NPWP harus 16 digit angka."

	cases := []struct {
		name    string
		country string
		npwp    string
		want    int
	}{
		{"indonesian 15 digits refused", "IDN", "01.234.567.8-901.000", http.StatusUnprocessableEntity},
		{"indonesian 16 digits saved", "IDN", "01.234.567.89.012.345", http.StatusCreated},
		{"foreign tax id saved", "SGP", "T08LL1234A", http.StatusCreated},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			body := map[string]any{
				"name":        fmt.Sprintf("PT NPWP %d", time.Now().UnixNano()),
				"countryCode": tc.country,
				"npwp":        tc.npwp,
			}
			res := doJSON(t, srv, http.MethodPost, "/clients/", body)
			defer res.Body.Close()
			require.Equal(t, tc.want, res.StatusCode)
			if tc.want == http.StatusCreated {
				var c struct {
					ID   int64
					NPWP string
				}
				require.NoError(t, json.NewDecoder(res.Body).Decode(&c))
				cleaner.Client(c.ID)
				if tc.country == "IDN" {
					assert.Equal(t, "0123456789012345", c.NPWP, "stored as digits")
				}
				return
			}
			var problem httperr.Error
			require.NoError(t, json.NewDecoder(res.Body).Decode(&problem))
			assert.Equal(t, msg, problem.Fields["npwp"])
		})
	}

	t.Run("update refuses too", func(t *testing.T) {
		res := doJSON(t, srv, http.MethodPost, "/clients/", map[string]any{
			"name": fmt.Sprintf("PT NPWP %d", time.Now().UnixNano()), "countryCode": "IDN",
		})
		defer res.Body.Close()
		require.Equal(t, http.StatusCreated, res.StatusCode)
		var c struct {
			ID   int64
			Name string
		}
		require.NoError(t, json.NewDecoder(res.Body).Decode(&c))
		cleaner.Client(c.ID)

		up := doJSON(t, srv, http.MethodPut, fmt.Sprintf("/clients/%d", c.ID), map[string]any{
			"name": c.Name, "countryCode": "IDN", "npwp": "12345", "isActive": true,
		})
		defer up.Body.Close()
		require.Equal(t, http.StatusUnprocessableEntity, up.StatusCode)
		var problem httperr.Error
		require.NoError(t, json.NewDecoder(up.Body).Decode(&problem))
		assert.Equal(t, msg, problem.Fields["npwp"])
	})
}

// NPWP is checked against the stored country.
func TestHandler_UpdateNPWP_StoredCountry(t *testing.T) {
	cleaner := testutil.NewCleaner(t)
	srv := newSrv(t)
	create := func(country, npwp string) (int64, string) {
		t.Helper()
		name := fmt.Sprintf("PT Negara %d", time.Now().UnixNano())
		res := doJSON(t, srv, http.MethodPost, "/clients/", map[string]any{
			"name": name, "countryCode": country, "npwp": npwp,
		})
		defer res.Body.Close()
		require.Equal(t, http.StatusCreated, res.StatusCode)
		var c struct{ ID int64 }
		require.NoError(t, json.NewDecoder(res.Body).Decode(&c))
		cleaner.Client(c.ID)
		return c.ID, name
	}
	save := func(id int64, name string, fields map[string]any) *http.Response {
		t.Helper()
		body := map[string]any{"name": name + " Baru", "isActive": true}
		maps.Copy(body, fields)
		return doJSON(t, srv, http.MethodPut, fmt.Sprintf("/clients/%d", id), body)
	}
	put := func(id int64, name, npwp string) *http.Response {
		t.Helper()
		return save(id, name, map[string]any{"npwp": npwp})
	}

	t.Run("the country sent wins over the stored country", func(t *testing.T) {
		id, name := create("IDN", "")
		res := save(id, name, map[string]any{"countryCode": "SGP", "npwp": "T08GB0001A"})
		defer res.Body.Close()
		assert.Equal(t, http.StatusOK, res.StatusCode)
	})

	t.Run("a TKU alone follows the stored country", func(t *testing.T) {
		id, name := create("SGP", "")
		res := save(id, name, map[string]any{"tkuId": "T08-1"})
		defer res.Body.Close()
		assert.Equal(t, http.StatusOK, res.StatusCode)
	})

	t.Run("foreign client keeps its tax id", func(t *testing.T) {
		id, name := create("SGP", "T08GB0001A")
		res := put(id, name, "T08-GB-0001A")
		defer res.Body.Close()
		require.Equal(t, http.StatusOK, res.StatusCode)
		var c struct{ CountryCode, NPWP string }
		require.NoError(t, json.NewDecoder(res.Body).Decode(&c))
		assert.Equal(t, "SGP", c.CountryCode)
		assert.Equal(t, "T08-GB-0001A", c.NPWP, "a foreign id is stored as given")
	})

	t.Run("indonesian client still checked", func(t *testing.T) {
		id, name := create("IDN", "")
		res := put(id, name, "12345")
		defer res.Body.Close()
		require.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
		var problem httperr.Error
		require.NoError(t, json.NewDecoder(res.Body).Decode(&problem))
		assert.Equal(t, "NPWP harus 16 digit angka.", problem.Fields["npwp"])
	})

	t.Run("unknown client", func(t *testing.T) {
		res := put(99999999, "PT Hilang", "T08GB0001A")
		defer res.Body.Close()
		assert.Equal(t, http.StatusNotFound, res.StatusCode)
	})
}

// TKU follows the NPWP.
func TestHandler_ClientTKU(t *testing.T) {
	cleaner := testutil.NewCleaner(t)
	srv := newSrv(t)
	const npwp, other = "0123456789012345", "9999999999999999"
	type saved struct {
		ID    int64
		Name  string
		TkuID *string
	}
	send := func(t *testing.T, method, path string, body map[string]any, want int) saved {
		t.Helper()
		res := doJSON(t, srv, method, path, body)
		defer res.Body.Close()
		require.Equal(t, want, res.StatusCode)
		if want == http.StatusUnprocessableEntity {
			var problem httperr.Error
			require.NoError(t, json.NewDecoder(res.Body).Decode(&problem))
			assert.Equal(t, "Nomor TKU harus 22 digit angka dan diawali NPWP klien.", problem.Fields["tkuId"])
			return saved{}
		}
		var c saved
		require.NoError(t, json.NewDecoder(res.Body).Decode(&c))
		cleaner.Client(c.ID)
		return c
	}
	create := func(t *testing.T, tku string, want int) saved {
		t.Helper()
		return send(t, http.MethodPost, "/clients/", map[string]any{
			"name": fmt.Sprintf("PT TKU %d", time.Now().UnixNano()), "npwp": npwp, "tkuId": tku,
		}, want)
	}

	create(t, "01234567890123450", http.StatusUnprocessableEntity)
	c := create(t, "0123.4567.8901.2345-000000", http.StatusCreated)
	require.NotNil(t, c.TkuID)
	assert.Equal(t, npwp+"000000", *c.TkuID, "stored as digits")
	assert.Nil(t, create(t, " ", http.StatusCreated).TkuID)

	path := fmt.Sprintf("/clients/%d", c.ID)
	put := func(t *testing.T, npwp, tku string, want int) saved {
		t.Helper()
		return send(t, http.MethodPut, path, map[string]any{
			"name": c.Name + " Baru", "countryCode": "IDN", "npwp": npwp, "tkuId": tku, "isActive": true,
		}, want)
	}
	t.Run("a new NPWP needs a new TKU", func(t *testing.T) {
		put(t, other, npwp+"000000", http.StatusUnprocessableEntity)
		got := put(t, other, "9999.9999.9999.9999-000000", http.StatusOK)
		require.NotNil(t, got.TkuID)
		assert.Equal(t, other+"000000", *got.TkuID, "stored as digits")
	})
	t.Run("an old bad TKU blocks no other edit", func(t *testing.T) {
		_, err := testutil.Pool(t).Exec(t.Context(), `UPDATE company_client SET tku_id = 'abc' WHERE id = $1`, c.ID)
		require.NoError(t, err)
		assert.Equal(t, "abc", *put(t, other, "abc", http.StatusOK).TkuID)
		put(t, other, "abd", http.StatusUnprocessableEntity)
		put(t, npwp, "abc", http.StatusUnprocessableEntity)
	})
	t.Run("a cleared TKU is saved and a bad new TKU is not", func(t *testing.T) {
		assert.Nil(t, put(t, other, "", http.StatusOK).TkuID)
		put(t, other, "abc", http.StatusUnprocessableEntity)
	})
	t.Run("unknown client", func(t *testing.T) {
		res := doJSON(t, srv, http.MethodPut, "/clients/99999999", map[string]any{
			"name": "PT Hilang", "countryCode": "IDN", "npwp": npwp, "tkuId": "abc", "isActive": true,
		})
		defer res.Body.Close()
		assert.Equal(t, http.StatusNotFound, res.StatusCode)
	})
}
