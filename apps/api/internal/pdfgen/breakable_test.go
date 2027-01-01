package pdfgen

import (
	"strings"
	"testing"
)

// Long tokens get break points.
func TestLatexBreakable(t *testing.T) {
	const br = `\allowbreak{}`
	long := strings.Repeat("A", breakRun+1)
	cases := []struct {
		name, in, want string
	}{
		{"empty", "", ""},
		{"short words", "Fire hose & coupling", `Fire hose \& coupling`},
		{"token at the limit", strings.Repeat("B", breakRun), strings.Repeat("B", breakRun)},
		{"token over the limit", long, strings.Join(strings.Split(long, ""), br)},
		{"escapes stay whole", "A_B%" + strings.Repeat("C", breakRun),
			`A` + br + `\_` + br + `B` + br + `\%` + br + strings.Join(strings.Split(strings.Repeat("C", breakRun), ""), br)},
		{"spacing kept", "x  " + long + " y", "x  " + strings.Join(strings.Split(long, ""), br) + " y"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := LatexBreakable(c.in); got != c.want {
				t.Errorf("LatexBreakable(%q) = %q, want %q", c.in, got, c.want)
			}
		})
	}
}

// Other spacing would stop lualatex.
func TestLatexBreakable_SpaceForControlCharacters(t *testing.T) {
	for _, c := range "\a\b\t\v\f\r\x1f\x7f\u0085\u2028\u2029" {
		if got := LatexBreakable("6205" + string(c) + "ZZ"); got != "6205 ZZ" {
			t.Errorf("LatexBreakable with %U = %q, want a space", c, got)
		}
	}
	if got := LatexBreakable("6205\n\nZZ"); got != "6205\n\nZZ" {
		t.Errorf("line breaks must stay: %q", got)
	}
}

// Long tokens wrap.
func TestLatexExports_LongTokenWraps(t *testing.T) {
	long := "SUPERLONGUNBROKENPARTNUMBERWITHOUTANYSPACESXYZ1234567890ABCDEFGH"
	// The No Offer row stays clean too.
	items := sampleItems(2)
	items[0]["Request"] = LatexBreakable(long)
	items[0]["Offer"] = LatexBreakable(long + " (" + long + ")")
	log := compileLog(t, "quotation/Quotation.tex.tmpl", quotationFixture(items))
	if !producedOutput(log) {
		t.Skip("lualatex produced no output")
	}
	if over, under, warn := badBoxes(log); over != 0 || under != 0 || warn != 0 {
		t.Errorf("overfull=%d underfull=%d warnings=%d, want all 0", over, under, warn)
	}
}

// Product cells lead with IMPA.
func TestProductLabel(t *testing.T) {
	code, blank := "790269", ""
	long := strings.Repeat("A", breakRun+1)
	cases := []struct {
		name, in string
		code     *string
		want     string
	}{
		{"code leads", "Lampu LED 12W", &code, `790269~- Lampu LED 12W`},
		{"no code", "Lampu LED 12W", nil, `Lampu LED 12W`},
		{"blank code", "Lampu LED 12W", &blank, `Lampu LED 12W`},
		{"name escaped", "Tali_Tambang", &code, `790269~- Tali\_Tambang`},
		{"long name breaks", long, &code, `790269~- ` + LatexBreakable(long)},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := ProductLabel(c.in, c.code); got != c.want {
				t.Errorf("ProductLabel(%q) = %q, want %q", c.in, got, c.want)
			}
		})
	}
}
