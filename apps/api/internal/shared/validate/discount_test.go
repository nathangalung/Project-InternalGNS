package validate

import (
	"encoding/json"
	"os"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// stepCase: a shared row.
type stepCase struct {
	Name    string
	Gross   string
	Steps   []DiscountStep
	Amounts []string
	Total   string
	Refused string
}

// loadStepCases reads the shared table.
func loadStepCases(t *testing.T) []stepCase {
	t.Helper()
	raw, err := os.ReadFile("testdata/discount_steps.json")
	require.NoError(t, err)
	var doc struct{ Cases []stepCase }
	require.NoError(t, json.Unmarshal(raw, &doc))
	require.NotEmpty(t, doc.Cases)
	return doc.Cases
}

func TestDiscount_SharedTable(t *testing.T) {
	for _, c := range loadStepCases(t) {
		t.Run(c.Name, func(t *testing.T) {
			pct, steps, fields := Discount("0", c.Steps)
			// Database judges above gross.
			if c.Refused == "" || c.Refused == "discountSteps" && len(c.Steps) > 0 && len(c.Steps) <= MaxDiscountSteps {
				assert.Nil(t, fields)
				assert.Equal(t, "0", pct)
				assert.Len(t, steps, len(c.Steps))
				return
			}
			assert.Contains(t, fields, c.Refused)
		})
	}
}

func TestDiscount_Modes(t *testing.T) {
	cases := []struct {
		name      string
		pct       string
		steps     []DiscountStep
		wantPct   string
		wantSteps []DiscountStep
		field     string
	}{
		{"absent keeps percent", "7.5", nil, "7.5", nil, ""},
		{"percent out of range", "101", nil, "101", nil, "discountPct"},
		{"percent over 2 decimals", "5.555", nil, "5.555", nil, "discountPct"},
		{"percent exponent", "1e1", nil, "1e1", nil, "discountPct"},
		{"percent NaN", "NaN", nil, "NaN", nil, "discountPct"},
		{"a single pct step is percent", "0", []DiscountStep{{Kind: "pct", Value: " 2.5 "}}, "2.5", nil, ""},
		{"a single nominal step stays", "9", []DiscountStep{{Kind: "nominal", Value: "1000"}}, "0",
			[]DiscountStep{{Kind: "nominal", Value: "1000"}}, ""},
		{"amount is dropped", "0", []DiscountStep{{Kind: "pct", Value: "5", Amount: "1"}, {Kind: "pct", Value: "5"}}, "0",
			[]DiscountStep{{Kind: "pct", Value: "5"}, {Kind: "pct", Value: "5"}}, ""},
		{"junk value", "0", []DiscountStep{{Kind: "pct", Value: "abc"}, {Kind: "pct", Value: "5"}}, "", nil,
			"discountSteps[0].value"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			pct, steps, fields := Discount(c.pct, c.steps)
			if c.field != "" {
				assert.Contains(t, fields, c.field)
				return
			}
			assert.Nil(t, fields)
			assert.Equal(t, c.wantPct, pct)
			assert.Equal(t, c.wantSteps, steps)
		})
	}
}

func TestDiscountStep_Unmarshal(t *testing.T) {
	var steps []DiscountStep
	require.NoError(t, json.Unmarshal([]byte(
		`[{"kind":"pct","value":5},{"kind":"nominal","value":"1000.50","amount":"1000.50"},{"kind":"pct","value":null}]`), &steps))
	assert.Equal(t, []DiscountStep{
		{Kind: "pct", Value: "5"},
		{Kind: "nominal", Value: "1000.50", Amount: "1000.50"},
		{Kind: "pct"},
	}, steps)
	require.Error(t, json.Unmarshal([]byte(`[1]`), &steps))
}
