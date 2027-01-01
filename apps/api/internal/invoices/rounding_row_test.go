package invoices

import "testing"

func TestRoundingRow(t *testing.T) {
	for in, want := range map[string]string{"0.00": "", "-0.50": "-Rp0,50"} {
		if got := roundingRow(in); got != want {
			t.Errorf("roundingRow(%q) = %q, want %q", in, got, want)
		}
	}
}
