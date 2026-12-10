package quotations_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"net/http"
	"os"
	"strconv"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/pdfgen"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/live"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// requireStepsRefused expects discountSteps 422.
func requireStepsRefused(t *testing.T, err error) {
	t.Helper()
	var pgErr *pgconn.PgError
	require.True(t, errors.As(err, &pgErr), "want a database refusal, got %v", err)
	assert.Equal(t, "P0014", pgErr.Code)
	assert.Equal(t, "discountSteps", pgErr.ColumnName)
}

// fn_discount_shares spreads to the sen.
func TestFnDiscountShares(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	cases := []struct {
		name, nominal, gross, want string
	}{
		{"remainder by fraction, tie to first", "5", "{1,1,1,3}", "{0.84,0.83,0.83,2.50}"},
		{"largest fractions take the sen", "100", "{30,30.01,40}", "{30.00,30.01,39.99}"},
		{"equal lines, one sen left", "100", "{100,100,100}", "{33.34,33.33,33.33}"},
		{"equal halves, tie to first", "100.01", "{5000,5000}", "{50.01,50.00}"},
		{"fraction tie to larger gross", "0.04", "{0.01,0.03,0.04}", "{0.00,0.02,0.02}"},
		{"three equal, remainder one", "0.04", "{1,1,1}", "{0.02,0.01,0.01}"},
		{"three equal, remainder two", "0.05", "{1,1,1}", "{0.02,0.02,0.01}"},
		{"zero gross lines take nothing", "10", "{0,20,0}", "{0.00,10.00,0.00}"},
		{"no discount", "0", "{10,20}", "{0.00,0.00}"},
		{"nothing to spread", "0", "{0,0}", "{0,0}"},
		{"whole gross", "35000", "{30000,5000}", "{30000.00,5000.00}"},
		{"whole gross, fractional lines", "100", "{33.33,33.33,33.34}", "{33.33,33.33,33.34}"},
		{"one sen below gross", "99.99", "{33.33,33.33,33.34}", "{33.33,33.33,33.33}"},
		{"one sen below, small lines", "0.05", "{0.01,0.01,0.01,0.03}", "{0.01,0.01,0.01,0.02}"},
		{"no lines", "0", "{}", "{}"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			var got string
			require.NoError(t, tx.QueryRow(ctx,
				`SELECT fn_discount_shares($1::numeric, $2::numeric[])::text`, c.nominal, c.gross).Scan(&got))
			assert.Equal(t, c.want, got)
		})
	}
	for _, bad := range []struct{ nominal, gross string }{{"30.01", "{10,20}"}, {"1", "{0}"}, {"-1", "{10}"}} {
		_, err := tx.Exec(ctx, `SAVEPOINT s`)
		require.NoError(t, err)
		_, err = tx.Exec(ctx, `SELECT fn_discount_shares($1::numeric, $2::numeric[])`, bad.nominal, bad.gross)
		requireStepsRefused(t, err)
		_, err = tx.Exec(ctx, `ROLLBACK TO SAVEPOINT s`)
		require.NoError(t, err)
	}
}

// Random tables: net never negative.
func TestFnDiscountShares_NeverAboveGross(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	rng := rand.New(rand.NewPCG(134, 1))
	for c := range 300 {
		gross := make([]int64, 1+rng.IntN(8))
		var total int64
		for i := range gross {
			// Mix tiny, zero, large sen.
			switch rng.IntN(4) {
			case 0:
				gross[i] = rng.Int64N(5)
			case 1:
				gross[i] = rng.Int64N(1000)
			default:
				gross[i] = rng.Int64N(100_000_000)
			}
			total += gross[i]
		}
		nominal := int64(0)
		if total > 0 {
			nominal = total - rng.Int64N(min(total, 3)+1)
			if rng.IntN(2) == 0 {
				nominal = rng.Int64N(total + 1)
			}
		}
		parts := make([]string, len(gross))
		for i, g := range gross {
			parts[i] = senText(g)
		}
		var got []string
		require.NoError(t, tx.QueryRow(ctx, `SELECT fn_discount_shares($1::numeric, $2::numeric[])::text[]`,
			senText(nominal), "{"+strings.Join(parts, ",")+"}").Scan(&got))
		require.Len(t, got, len(gross), "case %d", c)
		var sum int64
		for i, s := range got {
			sen := textSen(t, s)
			assert.GreaterOrEqual(t, sen, int64(0), "case %d line %d", c, i)
			assert.LessOrEqual(t, sen, gross[i], "case %d line %d: net below zero", c, i)
			sum += sen
		}
		assert.Equal(t, nominal, sum, "case %d sum", c)
	}
}

func senText(sen int64) string { return fmt.Sprintf("%d.%02d", sen/100, sen%100) }

func textSen(t *testing.T, s string) int64 {
	t.Helper()
	whole, frac, _ := strings.Cut(s, ".")
	w, err := strconv.ParseInt(whole, 10, 64)
	require.NoError(t, err)
	f, err := strconv.ParseInt((frac + "00")[:2], 10, 64)
	require.NoError(t, err)
	return w*100 + f
}

// Shared with validate and Vitest.
func TestFnDiscountStepsApply_SharedTable(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	raw, err := os.ReadFile("../shared/validate/testdata/discount_steps.json")
	require.NoError(t, err)
	var doc struct {
		Cases []struct {
			Name, Gross, Total, Refused string
			Steps                       []validate.DiscountStep
			Amounts                     []string
		}
	}
	require.NoError(t, json.Unmarshal(raw, &doc))
	for _, c := range doc.Cases {
		t.Run(c.Name, func(t *testing.T) {
			steps, err := json.Marshal(c.Steps)
			require.NoError(t, err)
			_, err = tx.Exec(ctx, `SAVEPOINT s`)
			require.NoError(t, err)
			var got []validate.DiscountStep
			err = tx.QueryRow(ctx, `SELECT fn_discount_steps_apply($1::jsonb, $2::numeric)`, string(steps), c.Gross).Scan(&got)
			if c.Refused != "" {
				var pgErr *pgconn.PgError
				require.True(t, errors.As(err, &pgErr), "want a refusal, got %v", err)
				assert.Equal(t, "P0014", pgErr.Code)
				assert.Equal(t, c.Refused, pgErr.ColumnName)
				_, err = tx.Exec(ctx, `ROLLBACK TO SAVEPOINT s`)
				require.NoError(t, err)
				return
			}
			require.NoError(t, err)
			var amounts []string
			total := "0"
			for _, s := range got {
				amounts = append(amounts, s.Amount)
				total = pdfgen.BigAdd(total, s.Amount)
			}
			assert.Equal(t, c.Amounts, amounts)
			assert.Equal(t, c.Total, total)
		})
	}
}

// stepLines: fractional, tie, unoffered.
func stepLines() []quotations.CreateItem {
	off := false
	return []quotations.CreateItem{
		{RequestedName: "TALI TAMBAT", Qty: "1.5", UnitID: seedUnitID, SellingPrice: "3333.33"},
		{RequestedName: "SEGEL KARET", Qty: "2", UnitID: seedUnitID, SellingPrice: "2500"},
		{RequestedName: "BAUT M12", Qty: "1", UnitID: seedUnitID, SellingPrice: "9999", IsAvailable: &off},
	}
}

// tenThenNominal is 10% then 100.01.
func tenThenNominal() []validate.DiscountStep {
	return []validate.DiscountStep{{Kind: "pct", Value: "10"}, {Kind: "nominal", Value: "100.01"}}
}

type stepsView struct {
	pct                                  string
	steps                                []validate.DiscountStep
	shares, nets                         []string
	totalDisc, dpp, ppn, subtotal, grand string
}

func readSteps(t *testing.T, ctx context.Context, repo *quotations.Repo, id int64) stepsView {
	t.Helper()
	d, err := repo.GetDetail(ctx, id)
	require.NoError(t, err)
	v := stepsView{pct: d.DiscountPct, steps: d.DiscountSteps, totalDisc: d.TotalDiscount,
		dpp: d.DppNilaiLain, ppn: d.PpnAmount, subtotal: d.Subtotal, grand: d.GrandTotal}
	for _, it := range d.Items {
		if it.ItemType == "product" {
			v.shares = append(v.shares, it.DiscountAmount)
			v.nets = append(v.nets, it.Subtotal)
		}
	}
	return v
}

// stepLines header, 10% then 100.01.
var stepsWant = stepsView{
	pct: "0.00",
	steps: []validate.DiscountStep{
		{Kind: "pct", Value: "10.00", Amount: "1000.00"},
		{Kind: "nominal", Value: "100.01", Amount: "100.01"},
	},
	shares:    []string{"550.01", "550.00", "0.00"},
	nets:      []string{"4449.99", "4450.00", "0.00"},
	totalDisc: "1100.01", dpp: "99825.00", ppn: "11979.00",
	subtotal: "108899.99", grand: "120878.99",
}

// Every quotation writer spreads them.
func TestDiscountSteps_QuotationWriters(t *testing.T) {
	ctx, repo, tx := newRepo(t)
	cost := "100000"
	id, err := repo.Create(ctx, quotations.CreateRequest{
		CompanyClientID: seedCompanyID, DiscountPct: "15", DiscountSteps: tenThenNominal(),
		ShippingCost: &cost, Items: stepLines(),
	}, seedUserID)
	require.NoError(t, err)
	assert.Equal(t, stepsWant, readSteps(t, ctx, repo, id), "create stores percent 0")

	_, err = repo.Lock(ctx, id, "header", seedUserID)
	require.NoError(t, err)
	header := func(pct string, steps []validate.DiscountStep) error {
		return repo.UpdateHeader(ctx, id, quotations.HeaderRequest{
			DiscountPct: pct, DiscountSteps: steps, ShippingCost: &cost,
		}, seedUserID)
	}
	require.NoError(t, header("10", nil))
	pct := readSteps(t, ctx, repo, id)
	assert.Equal(t, "10.00", pct.pct)
	assert.Nil(t, pct.steps)
	assert.Equal(t, []string{"500.00", "500.00", "0.00"}, pct.shares, "percent mode clears shares")
	assert.Equal(t, "1000.00", pct.totalDisc)

	require.NoError(t, header("0", tenThenNominal()))
	assert.Equal(t, stepsWant, readSteps(t, ctx, repo, id))

	// Above gross is refused.
	_, err = tx.Exec(ctx, `SAVEPOINT s`)
	require.NoError(t, err)
	requireStepsRefused(t, header("0", []validate.DiscountStep{
		{Kind: "pct", Value: "50"}, {Kind: "nominal", Value: "5000.01"},
	}))
	_, err = tx.Exec(ctx, `ROLLBACK TO SAVEPOINT s`)
	require.NoError(t, err)

	// Repricing re-spreads the steps.
	d, err := repo.GetDetail(ctx, id)
	require.NoError(t, err)
	second := d.Items[1].ID
	_, err = repo.Lock(ctx, id, "line:"+itoa(second), seedUserID)
	require.NoError(t, err)
	require.NoError(t, repo.UpdateLine(ctx, id, second, quotations.CreateItem{
		RequestedName: "SEGEL KARET", Qty: "2", UnitID: seedUnitID, SellingPrice: "5000",
	}, seedUserID))
	got := readSteps(t, ctx, repo, id)
	assert.Equal(t, []string{"1500.00", "100.01"}, []string{got.steps[0].Amount, got.steps[1].Amount})
	assert.Equal(t, []string{"533.34", "1066.67", "0.00"}, got.shares)
	assert.Equal(t, "1600.01", got.totalDisc)

	// Repriced below steps: refused.
	_, err = tx.Exec(ctx, `SAVEPOINT s`)
	require.NoError(t, err)
	require.NoError(t, header("0", []validate.DiscountStep{{Kind: "nominal", Value: "14000"}}))
	err = repo.UpdateLine(ctx, id, second, quotations.CreateItem{
		RequestedName: "SEGEL KARET", Qty: "1", UnitID: seedUnitID, SellingPrice: "5000",
	}, seedUserID)
	requireStepsRefused(t, err)
	_, err = tx.Exec(ctx, `ROLLBACK TO SAVEPOINT s`)
	require.NoError(t, err)

	// Deleted line shifts its share.
	require.NoError(t, repo.Unlock(ctx, id, "line:"+itoa(second), seedUserID))
	require.NoError(t, repo.DeleteLine(ctx, id, d.Items[0].ID, seedUserID))
	got = readSteps(t, ctx, repo, id)
	assert.Equal(t, []string{"1100.01", "0.00"}, got.shares)

	// Full save sets mode too.
	require.NoError(t, repo.Unlock(ctx, id, "header", seedUserID))
	_, err = repo.Update(ctx, id, quotations.UpdateRequest{
		DiscountPct: "0", DiscountSteps: tenThenNominal(), ShippingCost: &cost, Items: stepLines(),
	}, seedUserID, version(t, ctx, repo, id))
	require.NoError(t, err)
	assert.Equal(t, stepsWant, readSteps(t, ctx, repo, id))
	_, err = repo.Update(ctx, id, quotations.UpdateRequest{
		DiscountPct: "10", ShippingCost: &cost, Items: stepLines(),
	}, seedUserID, version(t, ctx, repo, id))
	require.NoError(t, err)
	assert.Nil(t, readSteps(t, ctx, repo, id).steps, "absent means percent")
}

// One pct step reads unchanged.
func TestDiscountSteps_SinglePctIsLegacy(t *testing.T) {
	srv := liveServer(t, live.NewHub())
	create := func(req quotations.CreateRequest) map[string]any {
		res := doJSON(t, srv, http.MethodPost, "/quotations/", req)
		require.Equal(t, http.StatusCreated, res.StatusCode)
		var created quotations.CreatedResponse
		require.NoError(t, json.NewDecoder(res.Body).Decode(&created))
		res.Body.Close()
		head := getMap(t, srv, "/quotations/"+itoa(created.ID), roles.Superadmin)
		for _, k := range []string{"id", "quotationNo", "createdAt", "updatedAt", "rowVersion", "items", "history"} {
			delete(head, k)
		}
		return head
	}
	legacy := sampleCreate()
	legacy.DiscountPct = "12.5"
	legacy.Items = []quotations.CreateItem{offered()}
	step := legacy
	step.DiscountPct = "0"
	step.DiscountSteps = []validate.DiscountStep{{Kind: "pct", Value: "12.5"}}
	want := create(legacy)
	assert.Equal(t, "12.50", want["discountPct"])
	assert.NotContains(t, want, "discountSteps")
	assert.Equal(t, want, create(step))
}

// Revise copies steps and spread.
func TestDiscountSteps_ReviseAndProtect(t *testing.T) {
	ctx, repo, tx := newRepo(t)
	cost := "100000"
	lines := testutil.OfferLines(t, ctx, tx, stepLines()[:2])
	id, err := repo.Create(ctx, quotations.CreateRequest{
		ValidityDays: testutil.Validity(), CompanyClientID: seedCompanyID, DiscountPct: "0",
		DiscountSteps: tenThenNominal(), ShippingCost: &cost, Items: lines,
	}, seedUserID)
	require.NoError(t, err)
	want := readSteps(t, ctx, repo, id)
	assert.Equal(t, []string{"550.01", "550.00"}, want.shares)
	require.NoError(t, repo.ChangeStatus(ctx, id, "sent", nil, seedUserID))

	// Sent quotation keeps its discount.
	_, err = tx.Exec(ctx, `SAVEPOINT s`)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `UPDATE quotations SET discount_steps = '[{"kind":"nominal","value":1}]' WHERE id = $1`, id)
	var pgErr *pgconn.PgError
	require.True(t, errors.As(err, &pgErr))
	assert.Equal(t, "P0013", pgErr.Code)
	_, err = tx.Exec(ctx, `ROLLBACK TO SAVEPOINT s`)
	require.NoError(t, err)

	revID, err := repo.Revise(ctx, id, nil, seedUserID)
	require.NoError(t, err)
	assert.Equal(t, want, readSteps(t, ctx, repo, revID))
}

// itoa formats a line id.
func itoa(id int64) string { return strconv.FormatInt(id, 10) }

// Input neither sees nor sets.
func TestHandler_DiscountStepsByRole(t *testing.T) {
	srv := liveServer(t, live.NewHub())
	req := sampleCreate()
	req.DiscountPct = "0"
	req.DiscountSteps = []validate.DiscountStep{{Kind: "nominal", Value: "1000"}, {Kind: "pct", Value: "10"}}
	req.Items = []quotations.CreateItem{offered()}
	res := doJSON(t, srv, http.MethodPost, "/quotations/", req)
	require.Equal(t, http.StatusCreated, res.StatusCode)
	var created quotations.CreatedResponse
	require.NoError(t, json.NewDecoder(res.Body).Decode(&created))
	res.Body.Close()
	path := "/quotations/" + itoa(created.ID)

	wantSteps := []any{
		map[string]any{"kind": "nominal", "value": "1000.00", "amount": "1000.00"},
		map[string]any{"kind": "pct", "value": "10.00", "amount": "299900.00"},
	}
	assert.Equal(t, wantSteps, getMap(t, srv, path, roles.Superadmin)["discountSteps"])
	assert.NotContains(t, getMap(t, srv, path, roles.OperationalInput), "discountSteps")

	// Header save keeps stored steps.
	input := asRole(roles.OperationalInput)
	res = doJSONWithHeaders(t, srv, http.MethodPost, path+"/locks", quotations.LockRequest{Part: "header"}, input)
	require.Less(t, res.StatusCode, 300)
	res.Body.Close()
	res = doJSONWithHeaders(t, srv, http.MethodPut, path+"/header",
		quotations.HeaderRequest{DiscountPct: "50"}, input)
	res.Body.Close()
	require.Less(t, res.StatusCode, 300)
	head := getMap(t, srv, path, roles.Superadmin)
	assert.Equal(t, wantSteps, head["discountSteps"])
	assert.Equal(t, "300900.00", head["totalDiscount"])
	res = doJSONWithHeaders(t, srv, http.MethodDelete, path+"/locks/header", nil, input)
	res.Body.Close()

	// Its create stores no discount.
	res = doJSONWithHeaders(t, srv, http.MethodPost, "/quotations/", req, input)
	require.Equal(t, http.StatusCreated, res.StatusCode)
	var mine quotations.CreatedResponse
	require.NoError(t, json.NewDecoder(res.Body).Decode(&mine))
	res.Body.Close()
	assert.NotContains(t, getMap(t, srv, "/quotations/"+itoa(mine.ID), roles.Superadmin), "discountSteps")

	// Bad steps are field errors.
	res = doJSONWithHeaders(t, srv, http.MethodPost, path+"/locks", quotations.LockRequest{Part: "header"}, nil)
	res.Body.Close()
	for _, bad := range []struct {
		steps []validate.DiscountStep
		field string
	}{
		{[]validate.DiscountStep{{Kind: "nominal", Value: "-1"}}, "discountSteps[0].value"},
		{[]validate.DiscountStep{{Kind: "pct", Value: "5"}, {Kind: "pct", Value: "abc"}}, "discountSteps[1].value"},
		{[]validate.DiscountStep{{Kind: "nominal", Value: "3000000.01"}}, "discountSteps"},
	} {
		res = doJSON(t, srv, http.MethodPut, path+"/header",
			quotations.HeaderRequest{DiscountPct: "0", DiscountSteps: bad.steps})
		defer res.Body.Close()
		p := problemOf(t, res)
		assert.Equal(t, http.StatusUnprocessableEntity, p.Status, bad.field)
		assert.NotEmpty(t, p.Fields[bad.field], bad.field)
	}
	// Empty list refused too.
	res = doJSON(t, srv, http.MethodPut, path+"/header", map[string]any{"discountPct": "0", "discountSteps": []any{}})
	defer res.Body.Close()
	p := problemOf(t, res)
	assert.Equal(t, validate.MsgDiscountSteps, p.Fields["discountSteps"])
}
