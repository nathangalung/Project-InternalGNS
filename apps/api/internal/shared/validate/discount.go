package validate

import (
	"encoding/json"
	"regexp"
	"strconv"
	"strings"
)

// MaxDiscountSteps caps a discount list.
const MaxDiscountSteps = 10

// DiscountKind is pct or nominal.
type DiscountKind string

// Step kinds.
const (
	DiscountPct     DiscountKind = "pct"
	DiscountNominal DiscountKind = "nominal"
)

// DiscountStep is a product discount.
type DiscountStep struct {
	Kind  DiscountKind `json:"kind"`
	Value string       `json:"value"`
	// Read only, never written.
	Amount string `json:"amount,omitempty"`
}

// UnmarshalJSON takes numbers or strings.
func (s *DiscountStep) UnmarshalJSON(b []byte) error {
	var raw struct {
		Kind          string
		Value, Amount json.RawMessage
	}
	if err := json.Unmarshal(b, &raw); err != nil {
		return err
	}
	*s = DiscountStep{Kind: DiscountKind(raw.Kind), Value: numText(raw.Value), Amount: numText(raw.Amount)}
	return nil
}

// numText reads number or string.
func numText(m json.RawMessage) string {
	var s string
	if len(m) == 0 || json.Unmarshal(m, &s) == nil {
		return s
	}
	return string(m)
}

// At most 2 decimals, fits NUMERIC(15,2).
var stepValue = regexp.MustCompile(`^[0-9]{1,13}(\.[0-9]{1,2})?$`)

// Same words as the database.
const (
	MsgDiscountSteps   = "Diskon berisi 1 sampai 10 langkah."
	MsgDiscountKind    = "Jenis diskon harus persen atau nominal."
	MsgDiscountPct     = "Diskon persen harus lebih dari 0 sampai 100 dengan paling banyak 2 desimal."
	MsgDiscountNominal = "Diskon nominal harus lebih dari 0 dengan paling banyak 2 desimal."
	MsgDiscountPctOnly = "Diskon harus berupa angka antara 0 dan 100."
)

// Discount resolves the header discount.
// A single pct step: percent mode.
func Discount(pct string, steps []DiscountStep) (string, []DiscountStep, map[string]string) {
	if steps == nil {
		trimmed := strings.TrimSpace(pct)
		v, err := strconv.ParseFloat(trimmed, 64)
		// At most 2 decimals, like steps.
		if err != nil || !stepValue.MatchString(trimmed) || !(v >= 0 && v <= 100) {
			return pct, nil, map[string]string{"discountPct": MsgDiscountPctOnly}
		}
		return pct, nil, nil
	}
	if len(steps) == 0 || len(steps) > MaxDiscountSteps {
		return pct, steps, map[string]string{"discountSteps": MsgDiscountSteps}
	}
	f := Fields{}
	out := make([]DiscountStep, len(steps))
	for i, s := range steps {
		key := "discountSteps[" + strconv.Itoa(i) + "]."
		value := strings.TrimSpace(s.Value)
		v, err := strconv.ParseFloat(value, 64)
		ok := err == nil && stepValue.MatchString(value) && v > 0
		switch {
		case s.Kind == DiscountPct && !(ok && v <= 100):
			f.Add(key+"value", MsgDiscountPct)
		case s.Kind == DiscountNominal && !ok:
			f.Add(key+"value", MsgDiscountNominal)
		case s.Kind != DiscountPct && s.Kind != DiscountNominal:
			f.Add(key+"kind", MsgDiscountKind)
		}
		out[i] = DiscountStep{Kind: s.Kind, Value: value}
	}
	if fields := f.Result(); fields != nil {
		return pct, steps, fields
	}
	if len(out) == 1 && out[0].Kind == DiscountPct {
		return out[0].Value, nil, nil
	}
	return "0", out, nil
}
