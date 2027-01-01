package functions

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// englishTell flags untranslated raise text.
var englishTell = regexp.MustCompile(`(?i)\b(not found|must|cannot|mismatch|does not|read-only|has an?|belong)\b`)

// raises lists RAISE EXCEPTION statements.
func raises(body string) []string {
	var out []string
	for {
		i := strings.Index(body, "RAISE EXCEPTION")
		if i < 0 {
			return out
		}
		body = body[i:]
		inQuote, end := false, len(body)
		for j, r := range body {
			if r == '\'' {
				inQuote = !inQuote
			}
			if r == ';' && !inQuote {
				end = j + 1
				break
			}
		}
		out = append(out, body[:end])
		body = body[end:]
	}
}

// Raises are typed and Indonesian.
func TestRaises_TypedAndIndonesian(t *testing.T) {
	files, err := filepath.Glob("*.sql")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range files {
		body, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for _, stmt := range raises(string(body)) {
			if !strings.Contains(stmt, "USING ERRCODE") {
				t.Errorf("%s: untyped raise: %s", f, stmt)
			}
			if m := englishTell.FindString(stmt); m != "" {
				t.Errorf("%s: English raise text (%q): %s", f, m, stmt)
			}
		}
	}
}

// The scanner skips quoted semicolons.
func TestRaisesScanner(t *testing.T) {
	got := raises(`x; RAISE EXCEPTION 'a; b %', v USING ERRCODE = 'P0014'; y; RAISE EXCEPTION 'c'`)
	want := []string{
		`RAISE EXCEPTION 'a; b %', v USING ERRCODE = 'P0014';`,
		`RAISE EXCEPTION 'c'`,
	}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("raises() = %q, want %q", got, want)
	}
}

// sqlComment drops line comments before matching.
var sqlComment = regexp.MustCompile(`--[^\n]*`)

// sqlLiteral matches a single-line quoted string.
var sqlLiteral = regexp.MustCompile(`'(?:[^'\n]|'')*'`)

// Function text reads as sentences.
func TestLiterals_NoSemicolonOrDash(t *testing.T) {
	files, err := filepath.Glob("*.sql")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range files {
		body, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for _, lit := range sqlLiteral.FindAllString(sqlComment.ReplaceAllString(string(body), ""), -1) {
			if strings.ContainsAny(lit, ";—–") {
				t.Errorf("%s: %s", f, lit)
			}
		}
	}
}

// numberWord matches a count in words.
var numberWord = regexp.MustCompile(`(?i)\b(one|two|three|four|five|six|seven|eight|nine|ten|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh)\b`)

// countFirst matches a raise opening with a count.
var countFirst = regexp.MustCompile(`RAISE EXCEPTION '(\d|% )`)

// Counts are digits, never first.
func TestFunctions_NumbersAsDigits(t *testing.T) {
	files, err := filepath.Glob("*.sql")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range files {
		body, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for _, hit := range append(numberWord.FindAllString(string(body), -1), countFirst.FindAllString(string(body), -1)...) {
			t.Errorf("%s: %s", f, hit)
		}
	}
}
