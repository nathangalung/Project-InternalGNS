package quotations_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// POST /quotations body shape.
type createBody struct {
	CompanyClientID int64                   `json:"companyClientId"`
	DiscountPct     string                  `json:"discountPct"`
	Status          *string                 `json:"status,omitempty"`
	Items           []quotations.CreateItem `json:"items"`
}

func singleLine(qty string) []quotations.CreateItem {
	return []quotations.CreateItem{{
		RequestedName: "PUNCHING TOOL SET",
		Qty:           qty,
		UnitID:        seedUnitID,
		SellingPrice:  "1500000",
	}}
}

func countQuotations(t *testing.T) int64 {
	t.Helper()
	var n int64
	err := testutil.Pool(t).QueryRow(t.Context(), "SELECT COUNT(*) FROM quotations").Scan(&n)
	require.NoError(t, err)
	return n
}

// POST accepts only draft status.
func TestHandler_Create_RejectsNonDraftStatus(t *testing.T) {
	srv, _ := resetServer(t)

	cases := []struct {
		name   string
		status *string
		want   int
	}{
		{"accepted", new("accepted"), http.StatusUnprocessableEntity},
		{"sent", new("sent"), http.StatusUnprocessableEntity},
		{"garbage", new("bukan-status"), http.StatusUnprocessableEntity},
		{"draft", new("draft"), http.StatusCreated},
		{"empty", new(""), http.StatusCreated},
		{"absent", nil, http.StatusCreated},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			before := countQuotations(t)
			res := doJSON(t, srv, http.MethodPost, "/quotations/", createBody{
				CompanyClientID: seedCompanyID,
				DiscountPct:     "0",
				Status:          tc.status,
				Items:           singleLine("1"),
			})
			defer res.Body.Close()
			assert.Equal(t, tc.want, res.StatusCode)

			after := countQuotations(t)
			if tc.want == http.StatusCreated {
				assert.Equal(t, before+1, after, "created quotation must be stored")
				var body struct {
					ID int64 `json:"id"`
				}
				require.NoError(t, json.NewDecoder(res.Body).Decode(&body))
				d := readDetail(t, srv, body.ID)
				assert.Equal(t, quotations.StatusDraft, d.Status)
				return
			}
			assert.Equal(t, before, after, "rejected create must insert no row")
		})
	}
}

// Nonpositive quantity lines are refused.
func TestHandler_Create_RejectsQty0Line(t *testing.T) {
	srv, _ := resetServer(t)

	cases := []struct {
		name string
		qty  string
		want int
	}{
		{"qty 0", "0", http.StatusUnprocessableEntity},
		{"qty 0 with decimals", "0.00", http.StatusUnprocessableEntity},
		{"negative", "-1", http.StatusUnprocessableEntity},
		{"blank", "", http.StatusUnprocessableEntity},
		{"positive", "1", http.StatusCreated},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			before := countQuotations(t)
			res := doJSON(t, srv, http.MethodPost, "/quotations/", createBody{
				CompanyClientID: seedCompanyID,
				DiscountPct:     "0",
				Items:           singleLine(tc.qty),
			})
			defer res.Body.Close()
			assert.Equal(t, tc.want, res.StatusCode)
			if tc.want != http.StatusCreated {
				assert.Equal(t, before, countQuotations(t), "rejected create must insert no row")
			}
		})
	}
}

// Database refuses quantity 0 too.
func TestQuotationItems_QtyCheckConstraint(t *testing.T) {
	srv, ctx := resetServer(t)
	res := doJSON(t, srv, http.MethodPost, "/quotations/", createBody{
		CompanyClientID: seedCompanyID,
		DiscountPct:     "0",
		Items:           singleLine("1"),
	})
	defer res.Body.Close()
	require.Equal(t, http.StatusCreated, res.StatusCode)
	var body struct {
		ID int64 `json:"id"`
	}
	require.NoError(t, json.NewDecoder(res.Body).Decode(&body))

	_, err := testutil.Pool(t).Exec(ctx,
		"UPDATE quotation_items SET qty = 0 WHERE quotation_id = $1 AND item_type = 'product'", body.ID)
	require.Error(t, err, "qty 0 must violate a check constraint")
	assert.Contains(t, err.Error(), "qty")
}

func readDetail(t *testing.T, srv *httptest.Server, id int64) quotations.QuotationDetail {
	t.Helper()
	res := doJSON(t, srv, http.MethodGet, "/quotations/"+strconv.FormatInt(id, 10), nil)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	var d quotations.QuotationDetail
	require.NoError(t, json.NewDecoder(res.Body).Decode(&d))
	return d
}

// Counted in characters, not bytes.
func TestHandler_Create_InternalNoteLimit(t *testing.T) {
	srv, _ := resetServer(t)
	for n, want := range map[int]int{500: http.StatusCreated, 501: http.StatusUnprocessableEntity} {
		items := singleLine("1")
		items[0].InternalNote = new(strings.Repeat("é", n))
		res := doJSON(t, srv, http.MethodPost, "/quotations/",
			createBody{CompanyClientID: seedCompanyID, DiscountPct: "0", Items: items})
		assert.Equal(t, want, res.StatusCode, "%d characters", n)
		_ = res.Body.Close()
	}
}
