package clients_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/clients"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Padding and case never stored.
func TestHandler_BoundaryText(t *testing.T) {
	cleaner := testutil.NewCleaner(t)
	srv := newSrv(t)

	createClient := func(t *testing.T, body map[string]any) clients.Client {
		t.Helper()
		body["name"] = fmt.Sprintf("PT Batas %d", time.Now().UnixNano())
		res := doJSON(t, srv, http.MethodPost, "/clients/", body)
		defer res.Body.Close()
		require.Equal(t, http.StatusCreated, res.StatusCode)
		var c clients.Client
		require.NoError(t, json.NewDecoder(res.Body).Decode(&c))
		cleaner.Client(c.ID)
		return c
	}

	t.Run("blank npwp stores none", func(t *testing.T) {
		c := createClient(t, map[string]any{"countryCode": "IDN", "npwp": " \t "})
		assert.Nil(t, c.NPWP)
		res := doJSON(t, srv, http.MethodPut, "/clients/"+itoa(c.ID),
			map[string]any{"name": c.Name, "npwp": "\n", "isActive": true})
		defer res.Body.Close()
		require.Equal(t, http.StatusOK, res.StatusCode)
		require.NoError(t, json.NewDecoder(res.Body).Decode(&c))
		assert.Nil(t, c.NPWP)
	})

	t.Run("foreign tax id trimmed", func(t *testing.T) {
		c := createClient(t, map[string]any{"countryCode": "SGP", "npwp": " T08LL1234A "})
		require.NotNil(t, c.NPWP)
		assert.Equal(t, "T08LL1234A", *c.NPWP)
	})

	t.Run("lower case country stored upper", func(t *testing.T) {
		c := createClient(t, map[string]any{"countryCode": " idn ", "npwp": "0123-4567-8901-2345"})
		assert.Equal(t, "IDN", c.CountryCode)
		require.NotNil(t, c.NPWP)
		assert.Equal(t, "0123456789012345", *c.NPWP)
	})

	t.Run("contact phone and country trimmed", func(t *testing.T) {
		id := newClient(t)
		res := doJSON(t, srv, http.MethodPost, "/clients/"+itoa(id)+"/contacts",
			map[string]any{"name": "Kontak", "phone": "\t081211112222 ", "countryCode": "sgp"})
		defer res.Body.Close()
		require.Equal(t, http.StatusCreated, res.StatusCode)
		var c clients.Contact
		require.NoError(t, json.NewDecoder(res.Body).Decode(&c))
		require.NotNil(t, c.Phone)
		assert.Equal(t, "081211112222", *c.Phone)
		assert.Equal(t, "SGP", c.CountryCode)

		up := doJSON(t, srv, http.MethodPatch, contactPath(id, c.ID),
			map[string]any{"name": "Kontak", "phone": " 0812 3333 4444\n", "countryCode": "idn"})
		defer up.Body.Close()
		require.Equal(t, http.StatusOK, up.StatusCode)
		require.NoError(t, json.NewDecoder(up.Body).Decode(&c))
		assert.Equal(t, "0812 3333 4444", *c.Phone)
		assert.Equal(t, "IDN", c.CountryCode)
	})
}
