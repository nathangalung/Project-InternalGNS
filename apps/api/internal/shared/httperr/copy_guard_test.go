package httperr

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

// indonesian spots copy a user reads.
var indonesian = regexp.MustCompile(`(?i)\b(yang|dan|tidak|atau|sudah|belum|harus|dengan|untuk|baris|berkas|ubah|paling|status saat ini)\b`)

// numberWord matches a count in words.
var numberWord = regexp.MustCompile(`(?i)\b(zero(s|es|ed)?|ones?|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(thir|four|fif|six|seven|eigh|nine)teen|(twen|thir|for|fif|six|seven|eigh|nine)ty|(hundred|thousand|million|billion)s?|nol|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|belas|puluh|(se)?ratus|(se)?ribu|(se)?juta|miliar)\b`)

// countFirst finds sentences opening with counts.
var countFirst = regexp.MustCompile(`(^|[.!?] )(%d|\d+) \p{L}`)

// walkSource parses every non-test Go file.
func walkSource(t *testing.T, visit func(*token.FileSet, *ast.File)) {
	t.Helper()
	fset := token.NewFileSet()
	err := filepath.WalkDir(filepath.Join("..", "..", ".."), func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return err
		}
		f, err := parser.ParseFile(fset, path, nil, parser.ParseComments)
		if err != nil {
			return err
		}
		visit(fset, f)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

// eachLiteral visits every string literal.
func eachLiteral(f *ast.File, visit func(token.Pos, string)) {
	ast.Inspect(f, func(n ast.Node) bool {
		if lit, ok := n.(*ast.BasicLit); ok && lit.Kind == token.STRING {
			if s, err := strconv.Unquote(lit.Value); err == nil {
				visit(lit.Pos(), s)
			}
		}
		return true
	})
}

// No dash anywhere, no Indonesian semicolon.
func TestCopy_NoSemicolonOrDash(t *testing.T) {
	walkSource(t, func(fset *token.FileSet, f *ast.File) {
		eachLiteral(f, func(pos token.Pos, s string) {
			if strings.ContainsAny(s, "—–") || (strings.Contains(s, ";") && indonesian.MatchString(s)) {
				t.Errorf("%s: %q", fset.Position(pos), s)
			}
		})
	})
}

// Counts are digits, never first.
func TestCopy_NumbersAsDigits(t *testing.T) {
	walkSource(t, func(fset *token.FileSet, f *ast.File) {
		eachLiteral(f, func(pos token.Pos, s string) {
			if numberWord.MatchString(s) || (countFirst.MatchString(s) && indonesian.MatchString(s)) {
				t.Errorf("%s: %q", fset.Position(pos), s)
			}
		})
		for _, g := range f.Comments {
			if numberWord.MatchString(g.Text()) {
				t.Errorf("%s: %q", fset.Position(g.Pos()), g.Text())
			}
		}
	})
}
