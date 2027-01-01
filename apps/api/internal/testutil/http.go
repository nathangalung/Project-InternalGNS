package testutil

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
)

// DoJSON sends body as JSON.
func DoJSON(t testing.TB, srv *httptest.Server, method, path string, body any, headers map[string]string) *http.Response {
	t.Helper()
	var rdr io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		require.NoError(t, err)
		rdr = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, srv.URL+path, rdr)
	require.NoError(t, err)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := srv.Client().Do(req)
	require.NoError(t, err)
	return res
}

// ProblemOf decodes a problem body.
func ProblemOf(t testing.TB, res *http.Response) httperr.Error {
	t.Helper()
	var p httperr.Error
	require.NoError(t, json.NewDecoder(res.Body).Decode(&p))
	return p
}

// AssertInternalProblem checks a generic 500.
func AssertInternalProblem(t testing.TB, res *http.Response) {
	t.Helper()
	assert.Equal(t, http.StatusInternalServerError, res.StatusCode)
	assert.Equal(t, "application/problem+json", res.Header.Get("Content-Type"))
	assert.Equal(t, "Server sedang bermasalah. Coba lagi sebentar lagi.", ProblemOf(t, res).Detail)
}
