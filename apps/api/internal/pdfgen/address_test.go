package pdfgen

import (
	"strings"
	"testing"
)

// Addresses read as a tidy line.
func TestNormalizeAddress(t *testing.T) {
	cases := []struct{ name, in, want string }{
		{"line breaks and stray spaces",
			"GEDUNG TCC LT 11 JL KH MAS MANSYUR KAV 126 ,  \n RT 009,  RW 003, KARET TENGSIN,  \n DKI JAKARTA 10220",
			"GEDUNG TCC LT 11 JL KH MAS MANSYUR KAV 126, RT 009, RW 003, KARET TENGSIN, DKI JAKARTA 10220"},
		{"a glued postal code", "CIRACAS JAKARTA TIMUR,13740", "CIRACAS JAKARTA TIMUR, 13740"},
		{"house number lists stay", "Blok G No. 2,6,8, Jl. Hayam wuruk No.2-5", "Blok G No. 2,6,8, Jl. Hayam wuruk No.2-5"},
		{"decimal commas stay", "Ukuran 2,5 mm, berat 1,5 kg, tebal 0,8mm x 1,2m", "Ukuran 2,5 mm, berat 1,5 kg, tebal 0,8mm x 1,2m"},
		{"a digit ends the line", "Blok C 5\n13740 Jakarta", "Blok C 5, 13740 Jakarta"},
		{"doubled and trailing commas", " , Jl. A,, Jakarta ,\r\n", "Jl. A, Jakarta"},
		{"blank", "  \n ", ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := NormalizeAddress(c.in); got != c.want {
				t.Errorf("NormalizeAddress() = %q, want %q", got, c.want)
			}
		})
	}
}

// Addresses break between parts.
func TestLatexAddress(t *testing.T) {
	got := LatexAddress("Gedung Wisma 46 Lt. 12,  Jl. Jend. Sudirman Kav. 1,\nJakarta Pusat 10220", 34)
	want := "Gedung~Wisma~46~Lt.~12, Jl.~Jend.~Sudirman~Kav.~1, Jakarta~Pusat~10220"
	if got != want {
		t.Errorf("LatexAddress() = %q, want %q", got, want)
	}
	long := LatexAddress("Kawasan Industri Pergudangan Terpadu Blok Sentral Nomor Duapuluh Satu", 34)
	if !strings.Contains(long, " ") {
		t.Errorf("a part longer than a line must still break: %q", long)
	}
	if !strings.Contains(LatexAddress("Jl. Raya No. 7", 4), "Jl.~Raya") {
		t.Error("an abbreviation stays with the next word even in a long part")
	}
	if got := LatexAddress("Jl. 50% & #1", 34); got != `Jl.~50\%~\&~\#1` {
		t.Errorf("special characters must be escaped: %q", got)
	}
}

// A long delivery place wraps.
func TestLatexExports_LongDeliveryPlaceWraps(t *testing.T) {
	data := quotationFixture(sampleItems(2))
	data["DeliveryPlace"] = LatexAddress(partyAddress+", Gudang Belakang Blok C Nomor 12", PartyKeep)
	log := compileLog(t, "quotation/Quotation.tex.tmpl", data)
	if !producedOutput(log) {
		t.Skip("lualatex produced no output")
	}
	if over, under, warn := badBoxes(log); over != 0 || under != 0 || warn != 0 {
		t.Errorf("overfull=%d underfull=%d warnings=%d, want all 0", over, under, warn)
	}
}
