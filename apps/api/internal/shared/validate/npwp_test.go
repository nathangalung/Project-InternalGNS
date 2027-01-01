package validate_test

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

// NPWP digits Coretax accepts.
func TestNPWP(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want string
		ok   bool
	}{
		{"plain 16 digits", "0123456789012345", "0123456789012345", true},
		{"printed separators", "01.234.567.89.012.345", "0123456789012345", true},
		{"spaces", " 0123456789012345 ", "0123456789012345", true},
		{"legacy 15 digits", "01.234.567.8-901.000", "012345678901000", false},
		{"too long", "01234567890123456", "01234567890123456", false},
		{"letters", "PASSPORT123", "", false},
		{"empty", "", "", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := validate.NPWP(tc.in)
			assert.Equal(t, tc.want, got)
			assert.Equal(t, tc.ok, ok)
		})
	}
}

// Blank country reads as Indonesia.
func TestIndonesian(t *testing.T) {
	assert.True(t, validate.Indonesian(""))
	assert.True(t, validate.Indonesian("idn"))
	assert.False(t, validate.Indonesian("SGP"))
}

// Indonesian NPWP needs 16 digits, foreign free.
func TestClientNPWP(t *testing.T) {
	msg := "NPWP harus 16 digit angka."
	s := func(v string) *string { return &v }
	cases := []struct {
		name    string
		country string
		npwp    *string
		want    string
	}{
		{"none", "IDN", nil, ""},
		{"blank", "IDN", s("  "), ""},
		{"valid", "IDN", s("01.234.567.89.012.345"), ""},
		{"blank country is Indonesia", "", s("12345"), msg},
		{"legacy 15 digits", "IDN", s("012345678901000"), msg},
		{"foreign tax id", "SGP", s("T08LL1234A"), ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, validate.ClientNPWP(tc.country, tc.npwp))
		})
	}
}

// Indonesian NPWP is stored as digits.
func TestStoredNPWP(t *testing.T) {
	s := func(v string) *string { return &v }
	assert.Nil(t, validate.StoredNPWP("IDN", nil))
	assert.Equal(t, "0123456789012345", *validate.StoredNPWP("IDN", s("01.234.567.89.012.345")))
	assert.Equal(t, "T08LL1234A", *validate.StoredNPWP("SGP", s("T08LL1234A")))
	assert.Equal(t, "  ", *validate.StoredNPWP("IDN", s("  ")), "blank is left to the repo")
}

// A TKU extends the NPWP.
func TestClientTKU(t *testing.T) {
	msg := "Nomor TKU harus 22 digit angka dan diawali NPWP klien."
	s := func(v string) *string { return &v }
	npwp := s("01.234.567.89.012.345")
	cases := []struct {
		name    string
		country string
		npwp    *string
		tku     *string
		want    string
	}{
		{"none", "IDN", npwp, nil, ""},
		{"blank", "IDN", npwp, s("  "), ""},
		{"valid", "IDN", npwp, s("0123456789012345000000"), ""},
		{"separators", "", npwp, s("0123.4567.8901.2345-000001"), ""},
		{"another NPWP", "IDN", npwp, s("9999999999999999000000"), msg},
		{"only the NPWP", "IDN", npwp, s("0123456789012345"), msg},
		{"words after it", "IDN", npwp, s("0123456789012345000000 pusat"), msg},
		{"a dash", "", npwp, s("-"), msg},
		{"no NPWP, length only", "IDN", nil, s("0123456789012345000000"), ""},
		{"no NPWP, short", "IDN", nil, s("0123"), msg},
		{"foreign", "SGP", s("T08LL1234A"), s("abc"), ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, validate.ClientTKU(tc.country, tc.npwp, tc.tku))
		})
	}
}

// Only whole TKUs lose separators.
func TestStoredTKU(t *testing.T) {
	s := func(v string) *string { return &v }
	assert.Nil(t, validate.StoredTKU("IDN", nil))
	assert.Equal(t, "0123456789012345000001", *validate.StoredTKU("IDN", s("0123.4567.8901.2345-000001")))
	assert.Equal(t, "0123.45", *validate.StoredTKU("IDN", s("0123.45")))
	assert.Equal(t, "0123.4567.8901.2345-000001", *validate.StoredTKU("SGP", s("0123.4567.8901.2345-000001")))
}
