package pdfgen

import (
	"net/http/httptest"
	"testing"
)

func TestStrDeref(t *testing.T) {
	if got := StrDeref(nil); got != "" {
		t.Errorf("nil: got %q", got)
	}
	s := "abc"
	if got := StrDeref(&s); got != "abc" {
		t.Errorf("got %q", got)
	}
}

func TestSanitizeFilename(t *testing.T) {
	cases := []struct{ in, want string }{
		{"INV-001", "INV-001"},
		{"foo/bar", "foo_bar"},
		{"a b c", "a_b_c"},
		{"", "document"},
		{"!@#", "___"},
		{"abc_123.pdf", "abc_123.pdf"},
		{"DN-2024-001", "DN-2024-001"},
		{"azAZ09", "azAZ09"},
	}
	for _, c := range cases {
		if got := SanitizeFilename(c.in); got != c.want {
			t.Errorf("SanitizeFilename(%q)=%q want %q", c.in, got, c.want)
		}
	}
}

func TestBlankAs0(t *testing.T) {
	if blankAs0("") != "0" {
		t.Error("empty -> 0")
	}
	if blankAs0("12") != "12" {
		t.Error("nonempty passthrough")
	}
}

func TestBigMul(t *testing.T) {
	cases := []struct{ a, b, want string }{
		{"2", "3", "6.00"},
		{"", "5", "0.00"},
		{"2", "", "0.00"},
		{"bad", "1", "0.00"},
		{"1", "bad", "0.00"},
		{"2.5", "4", "10.00"},
		// Half away from 0, like Postgres.
		{"2.5", "1234.57", "3086.43"},
		{"0.5", "0.01", "0.01"},
		{"2.5", "0.01", "0.03"},
		{"-2.5", "0.01", "-0.03"},
	}
	for _, c := range cases {
		if got := BigMul(c.a, c.b); got != c.want {
			t.Errorf("BigMul(%q,%q)=%q want %q", c.a, c.b, got, c.want)
		}
	}
}

func TestBigAdd(t *testing.T) {
	cases := []struct{ a, b, want string }{
		{"1000.50", "2000.75", "3001.25"},
		{"", "10", "10.00"},
		{"-5", "2.5", "-2.50"},
		{"bad", "5", "5.00"},
	}
	for _, c := range cases {
		if got := BigAdd(c.a, c.b); got != c.want {
			t.Errorf("BigAdd(%q,%q)=%q want %q", c.a, c.b, got, c.want)
		}
	}
}

func TestWritePDFResponse(t *testing.T) {
	w := httptest.NewRecorder()
	body := []byte("%PDF-payload%")
	if err := WritePDFResponse(w, "INV-001 / draft", body); err != nil {
		t.Fatalf("WritePDFResponse: %v", err)
	}
	if got := w.Header().Get("Content-Type"); got != "application/pdf" {
		t.Errorf("Content-Type=%q", got)
	}
	const wantCD = `attachment; filename="INV-001___draft.pdf"`
	if got := w.Header().Get("Content-Disposition"); got != wantCD {
		t.Errorf("Content-Disposition=%q want %q", got, wantCD)
	}
	if got := w.Body.String(); got != string(body) {
		t.Errorf("body=%q want %q", got, string(body))
	}
}
